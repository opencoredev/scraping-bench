import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { v21 } from "@/lib/v21";

const root = new URL("../../", import.meta.url);
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, root), "utf8"));

test("the site's v2.1 data is the campaign summary, unchanged", () => {
  assert.deepEqual(read(`results/${v21.campaignId}/summary.json`), read("site/src/data/v21-live.json"));
});

test("every unit is accounted for: graded plus not run equals the expected cohort", () => {
  const perTask = v21.tracks.flatMap((t) => t.perTask);
  assert.equal(perTask.length, v21.coverage.expectedUnits);
  assert.equal(perTask.filter((u) => u.verdict === "not run").length, v21.coverage.missingUnits);
  assert.equal(new Set(perTask.map((u) => `${u.taskId}|${u.provider}|${u.lane}|${u.evaluation}`)).size, perTask.length, "no duplicate units");
});

test("ranked cells are complete, their counts match their units, and only complete cells are ranked", () => {
  for (const track of v21.tracks) {
    for (const view of track.views) {
      for (const r of view.ranked) {
        const units = track.perTask.filter((u) => u.provider === r.provider && u.lane === view.lane && u.evaluation === view.evaluation);
        assert.equal(units.length, r.n, `${track.kind} ${r.provider}`);
        assert.equal(units.filter((u) => u.success).length, r.pass, `${track.kind} ${r.provider}`);
        assert.ok(units.every((u) => u.verdict !== "not run"));
        assert.ok(r.ci[0] <= r.rate && r.rate <= r.ci[1]);
      }
      const leader = view.ranked[0];
      for (const r of view.ranked) assert.equal(r.tiedWithLeader, leader !== undefined && r.ci[1] >= leader.ci[0]);
    }
  }
});

test("providers that were not run are named with a reason and never ranked", () => {
  const notRun = v21.providers.filter((p) => p.status === "not-run");
  assert.ok(notRun.every((p) => p.status === "not-run" && p.reason.length > 20));
  for (const p of notRun) for (const t of v21.tracks) assert.ok(t.views.every((v) => !v.ranked.some((r) => r.provider === p.id)));
});
