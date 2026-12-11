import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { faqs } from "@/lib/faq";
import { DRIFT, MISSES, RAW_VS_AGENT, RENDERING, SCOPE, STRUCTURE, TUNED_V21 } from "@/lib/scope";

const root = new URL("../../", import.meta.url);
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, root), "utf8"));

type Field = { name: string; got?: string | null; accept?: string[]; value?: string };
type Row = { provider: string; taskId: string; retrieval: boolean; agent: { success: boolean; fields: Field[] } };
type Task = { id: string; expected: Field[] };
type Drift = { tasks: { taskId: string; agentPass: boolean; retrievalPass: boolean; drifted: boolean; frozen?: Field[]; live?: Field[] }[] };

const rows = readFileSync(new URL("results/measure-v2-string/rows.jsonl", root), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l): Row => JSON.parse(l))
  .filter((r) => r.provider === "string");
const tasks = read("results/wb-v2-corrected/tasks/scrape.json") as Task[];

test("every quoted String miss matches its stored row and frozen key", () => {
  for (const m of MISSES) {
    const row = rows.find((r) => r.taskId === m.taskId);
    assert.ok(row, `${m.taskId} has a stored String row`);
    assert.equal(row.agent.success, false, `${m.taskId} failed`);
    assert.equal(row.retrieval, m.raw, `${m.taskId} raw check`);
    assert.equal(row.agent.fields.find((f) => f.name === m.field)?.got ?? null, m.got, `${m.taskId} model answer`);
    const key = tasks.find((t) => t.id === m.taskId)?.expected.find((f) => f.name === m.field);
    assert.deepEqual(key?.accept, [m.expected], `${m.taskId} frozen key`);
  }
});

test("the drift example matches drift.json", () => {
  const entry = (read("results/measure-v2-string/drift.json") as Drift).tasks.find((t) => t.taskId === DRIFT.taskId);
  assert.ok(entry?.drifted);
  assert.equal(entry.agentPass, false);
  assert.equal(entry.retrievalPass, true, "the raw check passed on the frozen key");
  assert.equal(entry.frozen?.[0]?.value, DRIFT.frozen);
  assert.equal(entry.live?.[0]?.value, DRIFT.got);
});

test("scope copy quotes no scores", () => {
  // These paragraphs explain the scope; scores come only from results.json. "4 of the 300" is a task count.
  for (const text of [...Object.values(SCOPE), RAW_VS_AGENT, STRUCTURE, RENDERING, TUNED_V21, DRIFT.text]) {
    assert.doesNotMatch(text, /\d\s*%|\d+\s*\/\s*\d+/, text);
  }
});

test("the FAQ carries the v2 scope questions", () => {
  const questions = faqs.map((f) => f.question);
  for (const q of ["What does v2 test, and what doesn't it?", "Why can the answer be in a provider's response while the task still fails?", "Were providers tested with browser rendering or tuned settings?"]) {
    assert.ok(questions.includes(q), q);
  }
  assert.ok(faqs.some((f) => f.answer.includes("Development - Contributing - Typer")));
});
