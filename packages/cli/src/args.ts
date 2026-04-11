/**
 * Tiny argument parser. Handles `--key=value`, `--key value`, and bare positionals.
 * Boolean flags (no value) get the value `"true"`.
 */

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string>;
  /** Original argv slice for debugging */
  raw: string[];
}

export function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx > 0) {
        const key = arg.substring(2, eqIdx);
        const value = arg.substring(eqIdx + 1);
        flags[key] = value;
      } else {
        const key = arg.substring(2);
        // Look ahead — if the next arg isn't a flag, treat it as the value
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = 'true';
        }
      }
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags, raw: [...argv] };
}

export function flag(args: ParsedArgs, name: string): string | undefined {
  return args.flags[name];
}

export function bool(args: ParsedArgs, name: string): boolean {
  return args.flags[name] === 'true';
}
