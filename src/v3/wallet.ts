// The v3 wallets: one persistent ledger per provider, shared by every v3 campaign and the pilot, because campaigns
// share the providers' real wallets (plan: Budget). `results/v3-wallets/<provider>.jsonl` holds every reservation
// and settlement in USD at the provider's matrix bound. A reservation takes an exclusive lock across read, check and
// append, and a settlement takes the same lock, so two campaigns can never both spend the same remaining allowance.
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { V3ProviderId } from "./matrix.ts";

export const WALLET_DIR = "v3-wallets";
/** How long a caller waits for another process's lock before failing. A lock is held for one read and one append. */
const LOCK_TIMEOUT_MS = 30_000;
const LOCK_POLL_MS = 5;

export const walletPaths = (root: string, provider: V3ProviderId) => {
  const dir = join(root, WALLET_DIR);
  return { dir, ledger: join(dir, `${provider}.jsonl`), lock: join(dir, `${provider}.jsonl.lock`) };
};

const walletEvent = z.discriminatedUnion("kind", [
  // linked: this reservation's call always appends a settlement naming it (reserveId), even a zero one.
  z.object({ kind: z.literal("reserve"), id: z.string(), runId: z.string(), provider: z.string(), usd: z.number().nonnegative(), at: z.string(), linked: z.literal(true).optional() }),
  z.object({ kind: z.literal("settle"), id: z.string(), runId: z.string(), provider: z.string(), deltaUsd: z.number(), at: z.string(), reserveId: z.string().optional(), unsent: z.literal(true).optional() }),
]);
type WalletEvent = z.infer<typeof walletEvent>;

export type WalletTotals = {
  /** Spend the balance snapshot doesn't reflect yet: whole calls reserved at or after `since` (every call when null). */
  readonly spentUsd: number;
  readonly reservations: number;
  /** Each run's total over every call, whenever made: what its run cap holds. */
  readonly byRun: Readonly<Record<string, number>>;
  /** Each run's share of `spentUsd`. */
  readonly byRunSince: Readonly<Record<string, number>>;
};

/**
 * Sums a provider's wallet ledger. Only committed (newline-terminated) records count, as in Storage.lines. With
 * `since` (when the balances were measured), a call counts after the snapshot when its reservation was made at or
 * after it, its settlements included whenever they landed, so no call straddles the line. The snapshot has to be
 * quiescent: a linked reservation made before it and settled after it or not at all, or a settlement after it that
 * names no reservation, could sit on either side of the measured balance, so the ledger is refused.
 */
export async function readWallet({ root, provider, since = null }: { root: string; provider: V3ProviderId; since?: string | null }): Promise<WalletTotals> {
  let body: string;
  try {
    body = await readFile(walletPaths(root, provider).ledger, "utf8");
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return { spentUsd: 0, reservations: 0, byRun: {}, byRunSince: {} };
    throw e;
  }
  const events = body.slice(0, body.lastIndexOf("\n") + 1).split("\n").filter(Boolean).map((line) => walletEvent.parse(JSON.parse(line)));
  const cut = since === null ? null : Date.parse(since);
  const after = (at: string) => cut === null || Date.parse(at) >= cut;
  const reserves = new Map(events.flatMap((e) => (e.kind === "reserve" ? [[e.id, e] as const] : [])));
  const settledIds = new Set(events.flatMap((e) => (e.kind === "settle" && e.reserveId !== undefined ? [e.reserveId] : [])));
  const byRun: Record<string, number> = {};
  const byRunSince: Record<string, number> = {};
  let spentUsd = 0;
  let reservations = 0;
  for (const e of events) {
    let counts: boolean;
    if (e.kind === "reserve") {
      reservations++;
      counts = after(e.at);
      if (!counts && e.linked && !settledIds.has(e.id)) throw new Error(`wallet ${provider}: reservation ${e.id} made before the ${since} snapshot is unsettled, so the snapshot isn't quiescent`);
    } else if (e.reserveId !== undefined) {
      const r = reserves.get(e.reserveId);
      if (!r) throw new Error(`wallet ${provider}: settlement ${e.id} names unknown reservation ${e.reserveId}`);
      counts = after(r.at);
      if (!counts && after(e.at)) throw new Error(`wallet ${provider}: a call reserved before the ${since} snapshot settled after it, so the snapshot isn't quiescent`);
    } else {
      counts = after(e.at);
      if (cut !== null && counts) throw new Error(`wallet ${provider}: settlement ${e.id} after the ${since} snapshot names no reservation, so it can't be placed against the snapshot`);
    }
    const usd = e.kind === "reserve" ? e.usd : e.deltaUsd;
    byRun[e.runId] = (byRun[e.runId] ?? 0) + usd;
    if (counts) {
      spentUsd += usd;
      byRunSince[e.runId] = (byRunSince[e.runId] ?? 0) + usd;
    }
  }
  return { spentUsd, reservations, byRun, byRunSince };
}

const lockOwner = z.object({ pid: z.number(), nonce: z.string() });

/** A lock file's owner; null while the file is missing or still being written. */
async function readOwner(path: string): Promise<ReturnType<typeof lockOwner.safeParse> | null> {
  try {
    return lockOwner.safeParse(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return null;
  }
}

/**
 * Runs `work` holding the provider's wallet lock: a file created with O_EXCL. A waiting caller polls until the lock is
 * free or the timeout passes. A lock left behind by a crashed process is never broken automatically: two callers can
 * both see a dead owner, and any rename-and-check scheme lets one of them remove the other's fresh lock. The run fails
 * closed instead and names the file, which the operator removes after checking that no v3 process is running. Release
 * removes the lock only while it still holds this caller's nonce.
 */
export async function withWalletLock<T>({ root, provider, timeoutMs = LOCK_TIMEOUT_MS }: { root: string; provider: V3ProviderId; timeoutMs?: number }, work: () => Promise<T>): Promise<T> {
  const paths = walletPaths(root, provider);
  await mkdir(paths.dir, { recursive: true });
  const nonce = randomUUID();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const file = await open(paths.lock, "wx");
      try {
        await file.writeFile(JSON.stringify({ pid: process.pid, nonce }));
      } finally {
        await file.close();
      }
      break;
    } catch (e) {
      if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
    }
    if (Date.now() > deadline) throw new Error(`wallet lock for ${provider} not released within ${timeoutMs} ms; if no v3 process is running it was left by a crash: check, then remove ${paths.lock}`);
    await sleep(LOCK_POLL_MS);
  }
  try {
    return await work();
  } finally {
    const owner = await readOwner(paths.lock);
    if (owner?.success && owner.data.nonce === nonce) await unlink(paths.lock);
  }
}

async function append(path: string, event: WalletEvent): Promise<void> {
  const file = await open(path, "a", 0o644);
  try {
    await file.write(`${JSON.stringify(event)}\n`);
    await file.sync();
  } finally {
    await file.close();
  }
}

export type WalletLimits = {
  /** The wallet's usable USD above its 5% floor (worksheet usable calls × the matrix bound); null when not exposed. */
  readonly usableUsd: number | null;
  /** The phase's reservation: what this run's calls may use in total. */
  readonly runCapUsd: number;
  /** When the worksheet's balances were measured; earlier wallet spend is already in them. Null: count all spend. */
  readonly since?: string | null;
};

const fits = ({ totals, runId, usd, limits }: { totals: WalletTotals; runId: string; usd: number; limits: WalletLimits }) =>
  (totals.byRun[runId] ?? 0) + usd <= limits.runCapUsd + 1e-9 && (limits.usableUsd === null || totals.spentUsd + usd <= limits.usableUsd + 1e-9);

/**
 * Reserves `usd` for one call of `runId` if it fits both the run's cap and the wallet: read, check and append under the
 * provider's lock. Returns false, and writes nothing, when it doesn't fit.
 */
export function reserveWallet({ root, provider, runId, usd, limits, id }: { root: string; provider: V3ProviderId; runId: string; usd: number; limits: WalletLimits; id?: string }): Promise<boolean> {
  return withWalletLock({ root, provider }, async () => {
    const totals = await readWallet({ root, provider, since: limits.since ?? null });
    if (!fits({ totals, runId, usd, limits })) return false;
    await append(walletPaths(root, provider).ledger, { kind: "reserve", id: id ?? randomUUID(), runId, provider, usd, at: new Date().toISOString(), ...(id === undefined ? {} : { linked: true as const }) });
    return true;
  });
}

/** Replaces part of a reservation with what the call cost: a signed delta, appended under the same lock. */
export function settleWallet({ root, provider, runId, deltaUsd, reserveId, unsent = false }: { root: string; provider: V3ProviderId; runId: string; deltaUsd: number; reserveId?: string; /** The reserved request was never sent. */ unsent?: boolean }): Promise<void> {
  return withWalletLock({ root, provider }, () => append(walletPaths(root, provider).ledger, { kind: "settle", id: randomUUID(), runId, provider, deltaUsd, at: new Date().toISOString(), ...(reserveId === undefined ? {} : { reserveId }), ...(unsent ? { unsent: true as const } : {}) }));
}

/** Whether `usd` more would fit right now, without reserving it. */
export async function walletCanFund({ root, provider, runId, usd, limits }: { root: string; provider: V3ProviderId; runId: string; usd: number; limits: WalletLimits }): Promise<boolean> {
  return fits({ totals: await readWallet({ root, provider, since: limits.since ?? null }), runId, usd, limits });
}
