// A scripted local model for v3 tests. It answers only the route ModelClient posts to (other processes on a shared
// host probe localhost ports), can fail the first attempts of every turn with 503 to use up the transport
// retries, and reports usage that never undercuts the client's own estimate.
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { z } from "zod";
import { isModelRequest } from "./model-route.ts";

const requestSchema = z.object({
  messages: z.array(z.object({ role: z.string(), content: z.string().nullable() }).passthrough()),
  tools: z.array(z.unknown()).optional(),
  tool_choice: z.string().optional(),
  max_tokens: z.number(),
});
export type ScriptedRequest = z.infer<typeof requestSchema>;

export type ScriptedReply =
  | { readonly kind: "tool"; readonly name: string; readonly args: unknown; readonly id?: string; readonly content?: string; readonly extra?: number }
  | { readonly kind: "answer"; readonly content: string };

export type ScriptedModel = {
  readonly baseUrl: string;
  /** Successful completions served, one per turn. */
  readonly turns: () => number;
  /** Requests answered with 503. */
  readonly failures: () => number;
  readonly requests: readonly ScriptedRequest[];
  close(): Promise<void>;
};

export async function scriptedModel({ reply, failAttemptsPerTurn = 0, promptTokens }: { reply: (turn: number, request: ScriptedRequest) => ScriptedReply; failAttemptsPerTurn?: number; /** Reported prompt tokens per call, overriding the byte count. */ promptTokens?: number }): Promise<ScriptedModel> {
  let turns = 0;
  let failures = 0;
  const seen = new Map<string, number>();
  const requests: ScriptedRequest[] = [];
  const server: Server = createServer(async (req, res) => {
    if (!isModelRequest(req, res)) return;
    try {
      let body = "";
      for await (const part of req) body += part;
      const request = requestSchema.parse(JSON.parse(body));
      // A retry resends identical bytes, so the body hash identifies the turn's attempts.
      const hash = createHash("sha256").update(body).digest("hex");
      const attempt = (seen.get(hash) ?? 0) + 1;
      seen.set(hash, attempt);
      if (attempt <= failAttemptsPerTurn) {
        failures++;
        res.writeHead(503).end("{}");
        return;
      }
      requests.push(request);
      turns++;
      const r = reply(turns, request);
      const call = (i: number) => ({ id: `${r.kind === "tool" && r.id ? r.id : `call_${turns}`}${i ? `_${i}` : ""}`, type: "function", function: { name: r.kind === "tool" ? r.name : "", arguments: r.kind === "tool" ? JSON.stringify(r.args) : "" } });
      const message = r.kind === "answer" ? { role: "assistant", content: r.content } : { role: "assistant", content: r.content ?? null, tool_calls: Array.from({ length: 1 + (r.extra ?? 0) }, (_, i) => call(i)) };
      // Usage at the bound: one token per request byte and every permitted output token.
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: promptTokens ?? Buffer.byteLength(body), completion_tokens: request.max_tokens } }));
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No address");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    turns: () => turns,
    failures: () => failures,
    requests,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
