/**
 * lmRanker.ts — LLM-as-ranker for skill search without embeddings
 *
 * When the RAG pipeline (LanceDB + embedding model) isn't available,
 * this module uses whatever chat model is accessible via vscode.lm to
 * rank installed skills against a user's query. This covers every user
 * who has GitHub Copilot, Copilot BYOK models, or any other extension
 * that publishes models to vscode.lm — even if they haven't installed
 * the RAG native runtime.
 *
 * How it works:
 *   1. Read all installed skills from the manifest (name + description)
 *   2. Send the query + skill list to the chat model
 *   3. Ask the model to return the top-N most relevant skill names
 *   4. Map back to FindResultRow format for the UI
 *
 * This is slower than vector search (~1-3s per query vs ~50ms) but
 * produces high-quality results because the LLM understands semantic
 * meaning, not just keyword overlap.
 *
 * Used by:
 *   - FindWebview when RAG index is unavailable
 *   - Marketplace search for re-ranking catalog results (future)
 */

import * as vscode from 'vscode';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '@agent-skills/core';
import type { LibraryPaths } from '@agent-skills/core';
import type { FindResultRow } from './webviews/shared/messages.js';

const VENDOR_PRIORITY = [
  'copilot', 'anthropic', 'openai', 'gemini', 'ollama',
  'azure', 'xai', 'openrouter',
] as const;

/**
 * Check if any chat model is available for LLM-based ranking.
 */
export async function isLmRankerAvailable(): Promise<boolean> {
  try {
    const models = await vscode.lm.selectChatModels();
    return models.length > 0;
  } catch {
    return false;
  }
}

/**
 * Select the best available chat model.
 */
async function selectModel(): Promise<vscode.LanguageModelChat | null> {
  for (const vendor of VENDOR_PRIORITY) {
    try {
      const models = await vscode.lm.selectChatModels({ vendor });
      if (models.length > 0) return models[0];
    } catch { /* next */ }
  }
  try {
    const all = await vscode.lm.selectChatModels();
    if (all.length > 0) return all[0];
  } catch { /* none */ }
  return null;
}

interface SkillSummary {
  name: string;
  description: string;
  category: string;
  installPath: string;
}

/**
 * Rank installed skills against a natural-language query using vscode.lm.
 * Returns the top matches as FindResultRow[] for the Find webview.
 */
export async function rankSkillsWithLm(
  paths: LibraryPaths,
  query: string,
  limit: number = 10,
): Promise<FindResultRow[]> {
  const model = await selectModel();
  if (!model) {
    throw new Error('No AI model available. Install GitHub Copilot or set up an embedding provider.');
  }

  // Gather all installed skills
  const manifest = readManifest(paths.manifest);
  const skills: SkillSummary[] = manifest.skills.map((s) => ({
    name: s.name,
    description: s.description,
    category: s.category,
    installPath: s.install_path,
  }));

  if (skills.length === 0) {
    return [];
  }

  // Build the skill list for the prompt (truncate to avoid token limits)
  const skillListText = skills
    .map((s, i) => `${i + 1}. ${s.name}: ${s.description.slice(0, 150)}`)
    .join('\n');

  const prompt = `You are a skill matching assistant. Given a user's query and a numbered list of installed AI agent skills, return ONLY the numbers of the ${Math.min(limit, skills.length)} most relevant skills, comma-separated, most relevant first. No explanations.

Query: "${query}"

Skills:
${skillListText}

Most relevant skill numbers:`;

  const messages = [
    vscode.LanguageModelChatMessage.User(prompt),
  ];

  try {
    const response = await model.sendRequest(
      messages,
      { maxTokens: 100 },
      new vscode.CancellationTokenSource().token,
    );

    let resultText = '';
    for await (const chunk of response.text) {
      resultText += chunk;
    }

    // Parse the comma-separated numbers
    const indices = resultText
      .split(/[,\s]+/)
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !isNaN(n) && n >= 1 && n <= skills.length);

    // Deduplicate while preserving order
    const seen = new Set<number>();
    const uniqueIndices: number[] = [];
    for (const idx of indices) {
      if (!seen.has(idx)) {
        seen.add(idx);
        uniqueIndices.push(idx);
      }
    }

    // Map back to FindResultRow
    return uniqueIndices.slice(0, limit).map((idx, rank) => {
      const skill = skills[idx - 1];
      return {
        type: 'skill' as const,
        name: skill.name,
        category: skill.category,
        subcategory: '',
        installPath: skill.installPath,
        score: 1 - rank * 0.05, // Synthetic score: first result = 1.0, each subsequent drops 0.05
        matchedChunk: skill.description,
      };
    });
  } catch (err) {
    throw new Error(`LLM ranking failed: ${(err as Error).message}`);
  }
}

/**
 * Rank catalog entries against a query for marketplace search re-ranking.
 * Takes pre-filtered results and asks the LLM to reorder by relevance.
 */
export async function rerankResultsWithLm(
  results: Array<{ name: string; description: string }>,
  query: string,
  limit: number = 10,
): Promise<number[]> {
  const model = await selectModel();
  if (!model) return results.map((_, i) => i); // No reranking, keep original order

  const listText = results
    .slice(0, 30) // Cap at 30 to avoid token limits
    .map((r, i) => `${i + 1}. ${r.name}: ${r.description.slice(0, 100)}`)
    .join('\n');

  const prompt = `Rank these AI agent skills by relevance to the query. Return ONLY the numbers, comma-separated, most relevant first.

Query: "${query}"

Skills:
${listText}

Ranking:`;

  try {
    const response = await model.sendRequest(
      [vscode.LanguageModelChatMessage.User(prompt)],
      { maxTokens: 100 },
      new vscode.CancellationTokenSource().token,
    );

    let text = '';
    for await (const chunk of response.text) {
      text += chunk;
    }

    return text
      .split(/[,\s]+/)
      .map((s) => parseInt(s.trim(), 10) - 1)
      .filter((n) => !isNaN(n) && n >= 0 && n < results.length)
      .slice(0, limit);
  } catch {
    return results.map((_, i) => i);
  }
}
