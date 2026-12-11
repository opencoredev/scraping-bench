import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Mock model servers answer only the route ModelClient posts to. Other processes on a shared host probe
 * localhost ports; their requests get a 404 and are neither parsed nor counted as model calls.
 */
export function isModelRequest(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method === "POST" && req.url === "/v1/chat/completions") return true;
  req.resume();
  res.writeHead(404).end();
  return false;
}
