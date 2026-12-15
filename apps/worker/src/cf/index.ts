// Cloudflare entry. One Durable Object ("tower") owns all state (SQL storage), serves the HTTP API, runs the
// agent step machine (alarms) and the crank (cron every minute). The Worker itself only forwards.
// Not compiled by tsc (see tsconfig.json); wrangler bundles it. Needs the nodejs_compat flag.

// @ts-nocheck — Cloudflare runtime types are not installed; this file is a thin shell.
import { DurableObject } from "cloudflare:workers";
import { installFetch } from "../runtime.js";

export class Tower extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      // secrets and vars become process.env, which the shared worker code reads when it is first imported
      for (const [k, v] of Object.entries(env)) if (typeof v === "string") process.env[k] = v;
      process.env.EVIDENCE_DIR = ""; // no files: evidence is served from the database
      installFetch();
      this.core = await import("./core.js");
      this.core.init(ctx);
    });
  }
  fetch(request) { return this.core.handle(request); }
  alarm() { return this.core.alarm(); }
  tick() { return this.core.tick(); }
}

const tower = (env) => env.TOWER.get(env.TOWER.idFromName("tower"));

export default {
  fetch(request, env) { return tower(env).fetch(request); },
  scheduled(_event, env, ctx) { ctx.waitUntil(tower(env).tick()); },
};
