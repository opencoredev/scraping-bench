import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { isModelRequest } from "./model-route.ts";

// SCB-15 D6: a foreign `GET /` with tracing headers hit the pipeline test's mock model port on ms-a2.
test("mock model servers 404 stray probes without counting them", async () => {
  let calls = 0;
  const server = createServer((req, res) => { if (!isModelRequest(req, res)) return; calls++; req.resume(); res.end("{}"); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No address");
  try {
    const base = `http://127.0.0.1:${address.port}`;
    assert.equal((await fetch(`${base}/`, { headers: { traceparent: "00-1-2-01" } })).status, 404);
    assert.equal((await fetch(`${base}/v1/chat/completions`)).status, 404, "GET on the model route is not a model call");
    assert.equal(calls, 0);
    assert.equal((await fetch(`${base}/v1/chat/completions`, { method: "POST", body: "{}" })).status, 200);
    assert.equal(calls, 1);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
