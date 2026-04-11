/**
 * status.ts — Show Skillfile status report in the output channel
 *
 * Phase 4c renders the report as plain text in the "Agent Skills" output
 * channel. Phase 4d will replace this with a webview table.
 */

import { renderStatus } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import { getOrCreateOutputChannel } from './outputChannel.js';

export async function commandStatus(state: ExtensionState): Promise<void> {
  const report = renderStatus(state.paths);
  const channel = getOrCreateOutputChannel();

  channel.clear();
  channel.appendLine('================= Skillfile Status =================');
  channel.appendLine('');

  const skillRows = report.rows.filter((r) => r.type === 'skill');
  const refRows = report.rows.filter((r) => r.type === 'reference');

  if (skillRows.length > 0) {
    channel.appendLine('SKILLS');
    for (const row of skillRows) {
      const marker = `[${row.status}]`.padEnd(8);
      const cat = `${row.category}/${row.subcategory}`.padEnd(25);
      const tail =
        row.errorMessage && (row.status === 'FAIL' || row.status === 'DRIFT')
          ? `last error: ${row.errorMessage}`
          : row.installPath;
      channel.appendLine(`  ${marker}  ${row.name.padEnd(25)} ${cat} ${tail}`);
    }
    channel.appendLine('');
  }

  if (refRows.length > 0) {
    channel.appendLine('REFERENCES');
    for (const row of refRows) {
      const marker = `[${row.status}]`.padEnd(8);
      const top = `${row.category}/${row.subcategory}`.padEnd(25);
      channel.appendLine(`  ${marker}  ${row.name.padEnd(25)} ${top} ${row.installPath}`);
    }
    channel.appendLine('');
  }

  if (report.rows.length === 0) {
    channel.appendLine('Skillfile is empty or missing.');
  } else {
    const { total, ok, pending, failed, drift } = report.totals;
    channel.appendLine(
      `Totals: ${total} entries | ${ok} installed | ${pending} pending | ${failed} failed | ${drift} drift`,
    );
  }

  channel.show();
}
