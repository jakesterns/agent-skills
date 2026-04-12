/**
 * create.ts — Scaffold a new skill from a template
 *
 * Usage:
 *   agent-skills create --name my-skill --category code-quality
 *   agent-skills create --name my-skill --category devops --template deployment
 *   agent-skills create --name my-skill --category testing --template test-generator
 *   agent-skills create --list-templates
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryPaths } from '@agent-skills/core';
import {
  scaffoldFromTemplate,
  validateScaffold,
  listTemplates,
  installSkill,
  readManifest,
} from '@agent-skills/core';

export async function runCreate(paths: LibraryPaths, args: string[]): Promise<number> {
  // List templates mode
  if (args.includes('--list-templates')) {
    console.log('\x1b[1mAvailable templates:\x1b[22m\n');
    for (const t of listTemplates()) {
      console.log(`  \x1b[36m${t.name.padEnd(20)}\x1b[39m ${t.description}`);
      if (t.category) console.log(`  ${''.padEnd(20)} \x1b[2mDefault category: ${t.category}\x1b[22m`);
    }
    return 0;
  }

  // Parse args
  const nameArg = args.find((a) => a.startsWith('--name='))?.split('=')[1]
    ?? args.find((_, i) => i > 0 && !args[i - 1]?.startsWith('--'))
    ?? args[0];
  const category = args.find((a) => a.startsWith('--category='))?.split('=')[1];
  const template = args.find((a) => a.startsWith('--template='))?.split('=')[1] ?? 'generic';
  const description = args.find((a) => a.startsWith('--description='))?.split('=')[1]
    ?? `A custom ${template} skill`;
  const author = args.find((a) => a.startsWith('--author='))?.split('=')[1];
  const noInstall = args.includes('--no-install');

  if (!nameArg) {
    console.error('Error: --name is required');
    console.error('Usage: agent-skills create --name=my-skill --category=code-quality [--template=code-review]');
    return 1;
  }

  if (!category) {
    console.error('Error: --category is required');
    console.error('Available categories:');
    try {
      const manifest = readManifest(paths.manifest);
      for (const c of manifest.categories) {
        console.error(`  ${c.name.padEnd(20)} ${c.display_name}`);
      }
    } catch { /* no manifest */ }
    return 1;
  }

  // Generate skill.md
  const content = scaffoldFromTemplate({
    name: nameArg,
    description,
    category,
    template,
    author,
  });

  // Validate
  const validation = await validateScaffold(content);
  if (!validation.valid) {
    console.error('\x1b[31mGenerated skill has validation errors:\x1b[39m');
    for (const err of validation.errors) console.error(`  ✗ ${err}`);
    return 1;
  }

  if (validation.warnings.length > 0) {
    for (const warn of validation.warnings) {
      console.log(`  \x1b[33m⚠ ${warn}\x1b[39m`);
    }
  }

  // Write to staging dir and install
  const name = nameArg.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
  const stagingDir = join(paths.stagingDir, 'create', name);
  mkdirSync(stagingDir, { recursive: true });
  writeFileSync(join(stagingDir, 'skill.md'), content, 'utf8');

  if (noInstall) {
    // Just write to the target directory without registering
    const targetDir = join(paths.skillsDir, category, name);
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(join(targetDir, 'skill.md'), content, 'utf8');
    console.log(`\n\x1b[32m✓ Skill scaffolded at: ${join('skills', category, name, 'skill.md')}\x1b[39m`);
    console.log('\x1b[2mNot installed (--no-install). Edit the file, then run:\x1b[22m');
    console.log(`\x1b[2m  agent-skills install --github . --category=${category}\x1b[22m`);
    return 0;
  }

  // Install via the standard path
  try {
    const result = await installSkill(paths, {
      stagedDir: stagingDir,
      category,
      createCategory: true,
    });
    console.log(`\n\x1b[32m✓ Skill created and installed: ${result.skillName}\x1b[39m`);
    console.log(`  Installed at: ${result.installPath}`);
    console.log(`  Edit: ${join(paths.root, result.installPath, 'skill.md')}`);
  } catch (err) {
    console.error(`\x1b[31m✗ Install failed: ${(err as Error).message}\x1b[39m`);
    // Still save the file so the user doesn't lose their work
    const targetDir = join(paths.skillsDir, category, name);
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(join(targetDir, 'skill.md'), content, 'utf8');
    console.log(`\x1b[2mSkill saved at: ${join('skills', category, name, 'skill.md')}\x1b[22m`);
    return 1;
  }

  return 0;
}
