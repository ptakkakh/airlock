// Internal HTTP server for the worker: POST /notify (x-internal-secret), GET /health.

import { createServer, type IncomingMessage, type Server } from "node:http";
import { checkSecret, type Notify } from "./format.js";
import { handleNotify, type ServerDeps } from "./notify.js";

export { handleNotify };
export type { Send, ServerDeps } from "./notify.js";

const readBody = (req: IncomingMessage, limit = 64 * 1024) =>
  new Promise<string>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

export function startServer(port: number, d: ServerDeps): Server {
  const srv = createServer(async (req, res) => {
    const json = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && path === "/health") return json(200, { ok: true, ...d.status() });
      if (req.method === "POST" && path === "/notify") {
        if (!checkSecret(req.headers["x-internal-secret"], d.secret)) return json(403, { ok: false, error: "forbidden" });
        let n: Notify;
        try { n = JSON.parse(await readBody(req)) as Notify; } catch { return json(400, { ok: false, error: "bad json" }); }
        return json(200, await handleNotify(n, d));
      }
      json(404, { ok: false, error: "not found" });
    } catch (e) {
      console.error("[bot http]", (e as Error).message);
      json(500, { ok: false, error: "internal" });
    }
  });
  srv.listen(port);
  return srv;
}
