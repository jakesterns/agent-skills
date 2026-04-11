import type { LibraryPaths, StatusRow } from '@agent-skills/core';
import { renderStatus } from '@agent-skills/core';
import pc from 'picocolors';

export async function runStatus(paths: LibraryPaths, _argv: string[]): Promise<number> {
  const report = renderStatus(paths);

  console.log('');
  console.log(pc.bold(pc.cyan('================= Skillfile Status =================')));
  console.log('');

  const skillRows = report.rows.filter((r) => r.type === 'skill');
  const refRows = report.rows.filter((r) => r.type === 'reference');

  if (skillRows.length > 0) {
    console.log(pc.bold('SKILLS'));
    for (const row of skillRows) printRow(row);
    console.log('');
  }

  if (refRows.length > 0) {
    console.log(pc.bold('REFERENCES'));
    for (const row of refRows) printRow(row);
    console.log('');
  }

  if (report.rows.length === 0) {
    console.log(pc.yellow('  Skillfile is empty or missing.'));
    console.log('');
    return 0;
  }

  const { total, ok, pending, failed, drift } = report.totals;
  console.log(
    pc.green(
      `Totals: ${total} entries | ${ok} installed | ${pending} pending | ${failed} failed | ${drift} drift`,
    ),
  );

  if (pending > 0) {
    console.log(pc.dim("Run 'agent-skills install ...' to install pending entries."));
  }
  if (failed > 0) {
    console.log(pc.dim("Failed entries require manual investigation."));
  }
  console.log('');

  return 0;
}

function printRow(row: StatusRow): void {
  const marker = formatMarker(row.status);
  const cat = `${row.category}/${row.subcategory}`;
  const tail =
    row.errorMessage && (row.status === 'FAIL' || row.status === 'DRIFT')
      ? `last error: ${row.errorMessage}`
      : row.installPath;
  console.log(`  ${marker}  ${row.name.padEnd(25)} ${cat.padEnd(25)} ${tail}`);
}

function formatMarker(status: StatusRow['status']): string {
  switch (status) {
    case 'OK':
      return pc.green('[OK]   ');
    case 'PEND':
      return pc.yellow('[PEND] ');
    case 'FAIL':
      return pc.red('[FAIL] ');
    case 'DRIFT':
      return pc.yellow('[DRIFT]');
    case 'SKIP':
      return pc.dim('[SKIP] ');
  }
}
