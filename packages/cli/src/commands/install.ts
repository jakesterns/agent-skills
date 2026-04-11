import type { InstallSource, LibraryPaths, ProgressEvent } from '@agent-skills/core';
import {
  createMetaOrchestrator,
  EnvSecretBackend,
  parseGithubUrl,
  parseInstallTarget,
  runInstallPipeline,
} from '@agent-skills/core';
import pc from 'picocolors';
import { bool, flag, parseArgs } from '../args.js';
import { getRagIndex } from '../ragHelper.js';

export async function runInstall(paths: LibraryPaths, argv: string[]): Promise<number> {
  const args = parseArgs(argv);

  const githubUrl = flag(args, 'github');
  const pluginId = flag(args, 'plugin');
  const positionalTarget = args.positionals[0];
  const category = flag(args, 'category');
  const subcategory = flag(args, 'subcategory');
  const noAutoSubcategory = bool(args, 'no-auto-subcategory');
  const providersStr = flag(args, 'providers');
  const ref = flag(args, 'ref');
  const force = bool(args, 'force');
  const skipLink = bool(args, 'skip-link');
  const createCategory = bool(args, 'create-category');
  const noSkillfile = bool(args, 'no-skillfile');

  if (!category) {
    console.error(pc.red('Error: --category is required'));
    return 1;
  }

  if (!githubUrl && !pluginId && !positionalTarget) {
    console.error(pc.red('Error: provide --github <url>, --plugin <name@market>, or a positional identifier'));
    return 1;
  }

  // Build the install source
  let source: InstallSource;
  if (githubUrl) {
    const parsed = parseGithubUrl(githubUrl);
    source = {
      type: 'github-url',
      repoUrl: parsed.repo,
      skillPath: parsed.path,
      ref: ref ?? parsed.ref,
    };
  } else if (pluginId) {
    source = {
      type: 'plugin',
      pluginId,
      ref,
    };
  } else {
    // Positional — let parseInstallTarget classify it
    source = parseInstallTarget(positionalTarget!);
    if (source.type === 'plugin' || source.type === 'search-result') {
      source.ref = ref ?? source.ref;
    }
  }

  // Construct orchestrator only if we need it (plugin/search-result sources)
  const needsOrchestrator = source.type === 'plugin' || source.type === 'search-result';
  const orchestrator = needsOrchestrator
    ? createMetaOrchestrator(new EnvSecretBackend(), paths)
    : undefined;

  // Phase 7: build the RAG index lazily so the install pipeline can call
  // ragIndex.indexSkill() after a successful install. Failures here are
  // non-fatal — they just mean the new skill won't be searchable until
  // the next `find --reindex`.
  let ragIndex;
  try {
    ragIndex = await getRagIndex(paths);
  } catch (err) {
    console.warn(pc.yellow(`[warn] RAG index unavailable, skipping indexing: ${(err as Error).message}`));
  }

  const result = await runInstallPipeline(paths, {
    source,
    options: {
      category,
      subcategory,
      noAutoSubcategory,
      providers: providersStr ? providersStr.split(',').map((s) => s.trim()) : undefined,
      ref,
      force,
      skipLink,
      createCategory,
      noSkillfile,
    },
    githubToken: process.env.GITHUB_TOKEN,
    orchestrator,
    ragIndex,
    onProgress: (event: ProgressEvent) => {
      console.log(pc.dim(`[${event.percent}%]`), event.message);
    },
  });

  if (ragIndex) {
    await ragIndex.close().catch(() => undefined);
  }

  if (!result.success) {
    console.error('');
    console.error(pc.red(`Installation failed: ${result.error ?? 'unknown error'}`));
    if (result.scanReport && result.scanReport.findings.length > 0) {
      console.error('');
      console.error(pc.bold('Scan findings:'));
      for (const finding of result.scanReport.findings) {
        const sev = finding.severity === 'FAIL' ? pc.red('FAIL') : pc.yellow('WARN');
        console.error(`  ${sev} [${finding.category}] ${finding.description}`);
        console.error(`         File: ${finding.file}`);
      }
    }
    if (result.provenanceReport && result.provenanceReport.warnings.length > 0) {
      console.error('');
      console.error(pc.bold('Provenance warnings:'));
      for (const warning of result.provenanceReport.warnings) {
        console.error(`  ${pc.yellow('WARN')} ${warning}`);
      }
    }
    return 1;
  }

  console.log('');
  console.log(pc.green(pc.bold(`✓ Installation complete: ${result.skillName}`)));
  console.log(pc.dim(`  Installed at: ${result.installPath}`));
  if (result.categorizationResult && result.categorizationResult.subcategory) {
    console.log(
      pc.dim(
        `  Auto-categorized as: ${result.categorizationResult.subcategory} (score ${result.categorizationResult.topScore})`,
      ),
    );
  }
  console.log('');
  return 0;
}
