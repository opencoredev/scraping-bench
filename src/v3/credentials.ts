// The public-results credential check (plan: Live keys): no configured credential's value may appear anywhere under
// the public results directory. Configured credentials are the values redact() hides (environment variables whose
// names contain KEY, TOKEN, SECRET or PASSWORD) plus every value in the provider env file, when one is given.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

const CREDENTIAL_NAME = /KEY|TOKEN|SECRET|PASSWORD/;

/** Reads `NAME=value` lines without loading them into the environment. */
export function envFileValues(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    const m = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/.exec(line);
    const raw = m?.[1]?.trim() ?? "";
    const value = /^(["'])(.*)\1$/.exec(raw)?.[2] ?? raw;
    return value.length > 3 ? [value] : [];
  });
}

export function configuredCredentials({ env, envFile }: { env: NodeJS.ProcessEnv; envFile?: string }): string[] {
  const fromEnv = Object.entries(env).flatMap(([name, value]) => (CREDENTIAL_NAME.test(name) && value && value.length > 3 ? [value] : []));
  return [...new Set([...fromEnv, ...(envFile ? envFileValues(envFile) : [])])];
}

/** Every file under `dir` (except any `raw-private` directory) that contains a credential, by relative path. */
export async function findLeaks({ dir, credentials }: { dir: string; credentials: readonly string[] }): Promise<{ readonly file: string; readonly credentialIndex: number }[]> {
  const leaks: { file: string; credentialIndex: number }[] = [];
  if (credentials.length === 0) return leaks;
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((d) => d.isFile());
  for (const f of files) {
    const path = join(f.parentPath, f.name);
    const rel = relative(dir, path);
    if (rel.split("/").includes("raw-private")) continue;
    const body = await readFile(path, "utf8");
    credentials.forEach((c, i) => {
      // Also catch the JSON-escaped spelling, as redact() does.
      if (body.includes(c) || body.includes(JSON.stringify(c).slice(1, -1))) leaks.push({ file: rel, credentialIndex: i });
    });
  }
  return leaks;
}
