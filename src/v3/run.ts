// A minimal v3 run with fixed keys: every task on every provider, one attempt each, written only under the run's own
// directories (results/<wb-v3-runId>/ and results/raw-private/<wb-v3-runId>/). It backs the phase 2a isolation tests;
// campaign runs use the task windows in campaign.ts and window.ts, which keep runV3Attempt and these directories.
import { createHash } from "node:crypto";
import { readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { acquireLock, Storage } from "../run/storage.ts";
import type { Gate } from "../run/limits.ts";
import { V3_SYSTEM_PROMPT, V3_TOOLS } from "./agent.ts";
import { providerLabel, runV3Attempt, type ProviderApiLedger, type V3Provider, type V3Row } from "./attempt.ts";
import { V3_LIMITS, V3_MODEL_ALLOWANCE_USD, V3_PROFILE, v3Directories, type V3RunId } from "./profile.ts";
import { assertKeyMatches, parseV3Task, type LiveKey, type V3Task } from "./task.ts";

export type V3RunPlan = {
  readonly runId: V3RunId;
  readonly root: string;
  readonly client: string;
  readonly tasks: readonly { readonly task: V3Task; readonly key: LiveKey }[];
  readonly providers: readonly { readonly provider: V3Provider; readonly ledger: ProviderApiLedger }[];
  readonly model: { readonly baseUrl?: string; readonly token?: string; readonly gate?: Gate };
};

export async function runV3({ runId, root, client, tasks, providers, model }: V3RunPlan): Promise<{ directory: string; rows: readonly V3Row[] }> {
  // Every task and key is validated before anything is written or spent, so a bad task late in the list can't fail
  // the run after earlier tasks have already called providers.
  for (const { task, key } of tasks) {
    parseV3Task(task);
    assertKeyMatches(task, key);
  }
  const storage = new Storage(root, runId);
  const dirs = v3Directories(root, runId);
  if (storage.directory !== dirs.public || storage.privateDirectory !== dirs.private) throw new Error("v3 storage directories drifted");
  await storage.init();
  // Resume and task windows are phase 2b's; until then a run directory is written once.
  if ((await readdir(storage.directory)).length) throw new Error(`v3 run ${runId} already has output; use a new run ID`);
  const lockPath = join(storage.directory, ".lock");
  const lock = await acquireLock(lockPath);
  try {
    const manifest = {
      profile: V3_PROFILE,
      runId,
      client,
      limits: V3_LIMITS,
      modelAllowanceUsd: V3_MODEL_ALLOWANCE_USD,
      systemPrompt: V3_SYSTEM_PROMPT,
      toolsSha256: createHash("sha256").update(JSON.stringify(V3_TOOLS)).digest("hex"),
      tasks: tasks.map(({ task }) => task),
      providers: providers.map(({ provider }) => (provider.kind === "real" ? { id: provider.id, apiVersion: provider.adapter.apiVersion, row: provider.row, matrixSha256: provider.matrixSha256 } : { id: providerLabel(provider), apiVersion: provider.adapter.apiVersion })),
    };
    await writeFile(join(storage.directory, "manifest.json"), JSON.stringify({ hash: createHash("sha256").update(JSON.stringify(manifest)).digest("hex"), ...manifest }, null, 2) + "\n");
    const rows: V3Row[] = [];
    for (const { task, key } of tasks)
      for (const { provider, ledger } of providers) {
        const row = await runV3Attempt({ task, key, provider, storage, ledger, client, model });
        await storage.jsonl("results.jsonl", row);
        rows.push(row);
      }
    const summary = providers.map(({ provider }) => {
      const mine = rows.filter((r) => r.provider === providerLabel(provider));
      return { provider: providerLabel(provider), attempts: mine.length, successes: mine.filter((r) => r.success).length, apiUsd: mine.reduce((s, r) => s + r.apiUsd, 0), modelUsd: mine.reduce((s, r) => s + r.modelUsd, 0), rejectedUrls: mine.reduce((s, r) => s + r.v3.rejectedUrls.length, 0) };
    });
    await writeFile(join(storage.directory, "summary.json"), JSON.stringify({ profile: V3_PROFILE, runId, providers: summary }, null, 2) + "\n");
    return { directory: storage.directory, rows };
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}
