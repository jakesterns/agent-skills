/**
 * store.ts — LanceDB wrapper
 *
 * Owns the persistent vector store at `<libraryRoot>/index/`. The schema
 * is one wide table called `skill_chunks` that holds both skill and
 * reference chunks distinguished by the `type` column. The table has a
 * single embedding column whose dimensionality is fixed at table-creation
 * time — switching embedding models requires dropping and rebuilding the
 * table because LanceDB enforces vector dimensionality at the schema level.
 *
 * The wrapper exposes five operations the rest of the engine needs:
 *   - open(dim)             Open or create the table with the given dim
 *   - addRecords(records)   Insert chunk records (overwrites by id)
 *   - removeBy({ name })    Delete every chunk for a given skill/reference
 *   - search(vector, opts)  Vector similarity search
 *   - count()               Total chunk count (used by the bootstrap check)
 *
 * The actual LanceDB connection is opened lazily on first use. Lance has
 * a non-trivial cold start because it loads its native binary, and we
 * don't want to pay that cost for code paths that never touch retrieval
 * (e.g. `agent-skills list`).
 */

import type { ChunkRecord, SearchResult, SearchOptions } from './types.js';

// ============================================================
// Public types
// ============================================================

export interface VectorStore {
  /** Total number of chunks currently in the store */
  count(): Promise<number>;

  /** Insert or replace records, keyed on `id` */
  addRecords(records: ChunkRecord[]): Promise<void>;

  /** Delete every chunk matching a name (and optional category) */
  removeBy(filter: RemoveFilter): Promise<number>;

  /** Vector similarity search */
  search(
    queryVector: Float32Array | number[],
    options?: SearchOptions,
  ): Promise<SearchResult[]>;

  /** Drop the entire table — used when the embedding model changes */
  dropAll(): Promise<void>;

  /** Close the underlying connection */
  close(): Promise<void>;
}

export interface RemoveFilter {
  name: string;
  type: 'skill' | 'reference';
  /** Required for references when the same name exists under multiple topics */
  category?: string;
}

export interface OpenStoreOptions {
  /** Absolute path to the LanceDB directory (e.g. ~/.agent-skills/index/) */
  indexDir: string;
  /** Vector dimensionality — fixed at table creation, error if mismatched */
  dim: number;
  /** Embedding model id; recorded so we can detect drift */
  modelId: string;
}

// ============================================================
// LanceDB-backed implementation
// ============================================================

const TABLE_NAME = 'skill_chunks';

/**
 * Open (or create) the LanceDB table at the given directory. The first
 * call creates the table with the supplied dimensionality; subsequent
 * calls reuse the existing table and validate that the dim matches.
 *
 * If the dim doesn't match (because the user switched embedding tiers),
 * the caller should call `dropAll()` and then re-open with the new dim.
 *
 * Implementation note: we deliberately type LanceDB as `any` at the
 * boundary because the library's published types are sprawling and
 * highly generic; pinning them would force this file to know about
 * Apache Arrow types that aren't relevant to our use case.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyLance = any;

export async function openStore(options: OpenStoreOptions): Promise<VectorStore> {
  // Dynamic import keeps the heavy native binary out of code paths that
  // don't actually touch retrieval.
  const lancedb = (await import('@lancedb/lancedb')) as AnyLance;

  const db = await lancedb.connect(options.indexDir);
  const tableNames = await db.tableNames();

  let table: AnyLance;
  if (tableNames.includes(TABLE_NAME)) {
    table = await db.openTable(TABLE_NAME);
    const schemaDim = await detectDim(table);
    if (schemaDim !== null && schemaDim !== options.dim) {
      throw new Error(
        `Vector store dimensionality mismatch: existing table has dim=${schemaDim}, ` +
          `requested dim=${options.dim}. Drop the index and rebuild after switching ` +
          `embedding models.`,
      );
    }
  } else {
    // LanceDB infers schema from the first batch of records, so we seed
    // it with a single sentinel row of the right dim. The sentinel is
    // immediately deleted before we return.
    const sentinel = makeSentinel(options.dim, options.modelId);
    table = await db.createTable(TABLE_NAME, [sentinel]);
    await table.delete(`id = '${sentinel.id}'`);
  }

  return new LanceDbStore(table, options.indexDir, lancedb);
}

class LanceDbStore implements VectorStore {
  constructor(
    private table: AnyLance,
    private readonly indexDir: string,
    private readonly lancedb: AnyLance,
  ) {}

  async count(): Promise<number> {
    return Number(await this.table.countRows());
  }

  async addRecords(records: ChunkRecord[]): Promise<void> {
    if (records.length === 0) return;

    const rows = records.map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      category: r.category,
      subcategory: r.subcategory,
      install_path: r.installPath,
      chunk_index: r.chunkIndex,
      chunk_text: r.chunkText,
      vector: r.vector instanceof Float32Array ? Array.from(r.vector) : r.vector,
      embedded_at: r.embeddedAt,
      embedding_model: r.embeddingModel,
    }));

    // mergeInsert acts as upsert: matches existing rows by `id` and
    // replaces them, otherwise inserts. Required because re-indexing
    // a skill should overwrite its old chunks instead of duplicating.
    if (typeof this.table.mergeInsert === 'function') {
      await this.table
        .mergeInsert('id')
        .whenMatchedUpdateAll()
        .whenNotMatchedInsertAll()
        .execute(rows);
    } else {
      // Older LanceDB versions: delete-then-insert
      const ids = rows.map((r) => `'${escape(r.id)}'`).join(',');
      try {
        await this.table.delete(`id IN (${ids})`);
      } catch {
        /* table may be empty */
      }
      await this.table.add(rows);
    }
  }

  async removeBy(filter: RemoveFilter): Promise<number> {
    const safeName = escape(filter.name);
    const safeType = escape(filter.type);
    const parts = [`type = '${safeType}'`, `name = '${safeName}'`];
    if (filter.category) {
      parts.push(`category = '${escape(filter.category)}'`);
    }
    const predicate = parts.join(' AND ');

    const before = await this.count();
    await this.table.delete(predicate);
    const after = await this.count();
    return before - after;
  }

  async search(
    queryVector: Float32Array | number[],
    options: SearchOptions = {},
  ): Promise<SearchResult[]> {
    const limit = options.limit ?? 10;
    const minScore = options.minScore ?? 0;

    const vector =
      queryVector instanceof Float32Array ? Array.from(queryVector) : queryVector;

    let query = this.table.search(vector).limit(limit * 2); // overfetch for filtering

    if (options.type && options.type !== 'any') {
      query = query.where(`type = '${escape(options.type)}'`);
    }
    if (options.category) {
      query = query.where(`category = '${escape(options.category)}'`);
    }

    const rows = (await query.toArray()) as LanceRowResult[];

    return rows
      .map((row) => {
        // LanceDB returns L2 distance as `_distance`. For normalized
        // vectors, distance² = 2 - 2*cos(θ), so cos(θ) = 1 - distance²/2.
        // Result is in [0, 1] where 1 is most similar.
        const distance = row._distance ?? 0;
        const score = Math.max(0, Math.min(1, 1 - (distance * distance) / 2));
        return {
          type: row.type as 'skill' | 'reference',
          name: row.name,
          category: row.category,
          subcategory: row.subcategory ?? '',
          installPath: row.install_path,
          score,
          matchedChunk: row.chunk_text,
        } satisfies SearchResult;
      })
      .filter((r) => r.score >= minScore)
      .slice(0, limit);
  }

  async dropAll(): Promise<void> {
    const db = await this.lancedb.connect(this.indexDir);
    const names = await db.tableNames();
    if (names.includes(TABLE_NAME)) {
      await db.dropTable(TABLE_NAME);
    }
  }

  async close(): Promise<void> {
    // LanceDB connections don't expose an explicit close in the JS binding;
    // GC handles it. Method exists for symmetry with the interface.
  }
}

// ============================================================
// Helpers
// ============================================================

function escape(s: string): string {
  return s.replace(/'/g, "''");
}

async function detectDim(table: AnyLance): Promise<number | null> {
  try {
    // LanceDB has both `query()` and `search()` paths; `query()` is the
    // non-vector full-table query that supports limit/filter chains.
    const rows = (await table.query().limit(1).toArray()) as LanceRowResult[];
    if (rows.length === 0) return null;
    const v = rows[0]?.vector;
    if (Array.isArray(v)) return v.length;
    if (v instanceof Float32Array) return v.length;
    return null;
  } catch {
    return null;
  }
}

interface ChunkRecordRow {
  id: string;
  type: 'skill' | 'reference';
  name: string;
  category: string;
  subcategory: string;
  install_path: string;
  chunk_index: number;
  chunk_text: string;
  vector: number[];
  embedded_at: string;
  embedding_model: string;
}

function makeSentinel(dim: number, modelId: string): ChunkRecordRow {
  return {
    id: '__sentinel__',
    type: 'skill',
    name: '__sentinel__',
    category: '__sentinel__',
    subcategory: '',
    install_path: '',
    chunk_index: 0,
    chunk_text: '',
    vector: new Array<number>(dim).fill(0),
    embedded_at: new Date().toISOString(),
    embedding_model: modelId,
  };
}

interface LanceRowResult {
  id: string;
  type: string;
  name: string;
  category: string;
  subcategory?: string;
  install_path: string;
  chunk_index: number;
  chunk_text: string;
  vector: number[] | Float32Array;
  embedded_at: string;
  embedding_model: string;
  _distance?: number;
}
