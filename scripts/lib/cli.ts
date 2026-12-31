/**
 * Argument parsing and the exit wrapper shared by every script. No imports, so a script that must
 * run without the database or a full server env (such as `storage-cors.ts`) can use it.
 */

/** `--name value` pairs; a flag with no value reads as "true". */
export function parseArgs(argv: string[]): { flags: Record<string, string>; positional: string[] } {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[arg.slice(2)] = next;
        i++;
      } else {
        flags[arg.slice(2)] = "true";
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

/** `ep-cool-name-a1b2c3d4` from a Neon host, without the `-pooler` suffix; null if unparseable. */
export function endpointOf(url: string): string | null {
  try {
    const label = new URL(url).hostname.split(".")[0];
    return label ? label.replace(/-pooler$/, "") : null;
  } catch {
    return null;
  }
}

/** Runs `main` and exits with its code; an error prints its message only, never a stack or values. */
export function run(name: string, main: () => Promise<number>): void {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`${name} failed:`, error instanceof Error ? error.message : "unknown error");
      process.exit(1);
    },
  );
}
