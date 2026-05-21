import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const version = process.env.npm_package_version;
if (!version) {
  console.error('npm_package_version is not set. Run this script through npm.');
  process.exit(1);
}

const outFile = `agent-skills-vscode-${version}.vsix`;
const candidates = [
  join('node_modules', '@vscode', 'vsce', 'vsce'),
  join('..', 'node_modules', '@vscode', 'vsce', 'vsce'),
];
const vsceScript = candidates.find((candidate) => existsSync(candidate));

if (!vsceScript) {
  console.error('Could not find @vscode/vsce. Run npm install first.');
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  [vsceScript, 'package', '--no-dependencies', '--out', outFile],
  { stdio: 'inherit', shell: false },
);

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
