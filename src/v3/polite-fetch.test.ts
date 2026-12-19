import assert from "node:assert/strict";
import { test } from "node:test";
import { politeFetch } from "./sources.ts";

for (const outcome of ["close", "abort"]) {
  test(`politeFetch queues only the same host until body ${outcome}`, { timeout: 3000 }, async (t) => {
    const stream = new TransformStream<Uint8Array, Uint8Array>();
    const writer = stream.writable.getWriter();
    const first = "https://a.invalid/first";
    const second = "https://a.invalid/second";
    const other = "https://b.invalid/other";
    const started: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string) => {
      started.push(url);
      return new Response(url === first ? stream.readable : url);
    });

    const pending = politeFetch(first, { gapMs: 0 });
    // A write completes only once the response body is being consumed.
    await writer.write(new TextEncoder().encode("partial"));
    const queued = politeFetch(second, { gapMs: 0 });
    const independent = await politeFetch(other, { gapMs: 0 });
    assert.equal(independent.body, other);
    assert.deepEqual(started, [first, other]);

    if (outcome === "abort") {
      const failure = new Error("body failed");
      const rejected = assert.rejects(pending, (error) => error === failure);
      await writer.abort(failure);
      await rejected;
    } else {
      await writer.close();
      assert.equal((await pending).body, "partial");
    }
    assert.equal((await queued).body, second);
    assert.deepEqual(started, [first, other, second]);
  });
}
