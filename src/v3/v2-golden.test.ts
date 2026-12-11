import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { taskSchema } from "../core/schema.ts";
import { captureV2 } from "./v2-golden.ts";

const GOLDEN = new URL("./fixtures/v2-scrape-golden.json", import.meta.url);
const tasks = z.array(taskSchema).parse(JSON.parse(await readFile(new URL("../../tasks/harness/fake.json", import.meta.url), "utf8")));
const scrapeTask = tasks.find((t) => t.id === "fake-scrape");

test("v2 scrape requests, limits and a fake v2 scrape run are byte-identical to the pre-v3 golden", async () => {
  assert.ok(scrapeTask);
  const current = JSON.stringify(await captureV2(scrapeTask), null, 2) + "\n";
  // Written once, from commit 9afcc08 (before any v3 harness change), with WEB_BENCH_WRITE_V2_GOLDEN=1.
  if (process.env.WEB_BENCH_WRITE_V2_GOLDEN === "1") await writeFile(GOLDEN, current);
  assert.equal(current, await readFile(GOLDEN, "utf8"));
});
