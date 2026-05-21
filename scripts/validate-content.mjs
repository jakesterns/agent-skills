import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { readdirSync } from 'node:fs';

const root = process.cwd();
const errors = [];

function readJson(file) {
  return JSON.parse(readFileSync(join(root, file), 'utf8'));
}

function walk(dir, predicate, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, predicate, out);
    } else if (predicate(full)) {
      out.push(relative(root, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

function error(message) {
  errors.push(message);
}

const manifest = readJson('skills.json');
const manifestPaths = new Set();

for (const skill of manifest.skills ?? []) {
  manifestPaths.add(skill.path);
  const file = join(root, skill.path);
  if (!existsSync(file)) {
    error(`Manifest skill is missing on disk: ${skill.path}`);
    continue;
  }

  const text = readFileSync(file, 'utf8');
  if (!text.startsWith('---')) {
    error(`Skill is missing frontmatter: ${skill.path}`);
  }

  const frontmatterName = text.match(/^name:\s*(.+)$/m)?.[1]?.trim();
  const dirName = basename(dirname(file));
  if (frontmatterName !== skill.name) {
    error(`Frontmatter name mismatch in ${skill.path}: ${frontmatterName} != ${skill.name}`);
  }
  if (skill.name !== dirName) {
    error(`Skill directory mismatch in ${skill.path}: ${dirName} != ${skill.name}`);
  }
}

for (const diskPath of walk(join(root, 'skills'), (file) => basename(file) === 'skill.md')) {
  if (!manifestPaths.has(diskPath)) {
    error(`Disk skill missing from manifest: ${diskPath}`);
  }
}

for (const ref of manifest.references ?? []) {
  const file = join(root, ref.install_path, 'README.md');
  if (!existsSync(file)) {
    error(`Reference is missing README.md: ${ref.install_path}`);
    continue;
  }
  const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (ref.source?.sha256 && ref.source.sha256 !== sha) {
    error(`Reference sha mismatch for ${ref.name}`);
  }
}

const marketplace = readJson('.claude-plugin/marketplace.json');
if ((marketplace.plugins ?? []).length !== (manifest.skills ?? []).length) {
  error(`Plugin marketplace count mismatch: ${marketplace.plugins?.length ?? 0} != ${manifest.skills?.length ?? 0}`);
}

for (const skill of manifest.skills ?? []) {
  const pluginJson = join(root, 'plugins', skill.name, '.claude-plugin', 'plugin.json');
  const pluginSkill = join(root, 'plugins', skill.name, 'skills', skill.name, 'SKILL.md');
  if (!existsSync(pluginJson)) {
    error(`Plugin metadata missing for ${skill.name}`);
  }
  if (!existsSync(pluginSkill)) {
    error(`Plugin SKILL.md missing for ${skill.name}`);
  }
}

const catalog = readJson('extension/data/catalog.json');
const firstParty = (catalog.entries ?? []).filter((entry) => entry.vendorName === 'Agent Skills');
if (firstParty.length !== (manifest.skills ?? []).length) {
  error(`First-party catalog count mismatch: ${firstParty.length} != ${manifest.skills?.length ?? 0}`);
}
if (catalog.entryCount !== (catalog.entries ?? []).length) {
  error(`Catalog entryCount mismatch: ${catalog.entryCount} != ${catalog.entries?.length ?? 0}`);
}

if (errors.length > 0) {
  console.error('Content validation failed:');
  for (const item of errors) console.error(`- ${item}`);
  process.exit(1);
}

console.log(`Content validation passed: ${manifest.skills.length} skills, ${manifest.references.length} references, ${marketplace.plugins.length} plugins, ${catalog.entryCount} catalog entries.`);
