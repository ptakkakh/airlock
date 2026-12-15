// The resumable-run machinery used on Cloudflare (runtime.ts): a job that needs more outgoing requests than one
// invocation may make is suspended, then replayed from a journal in the next invocation without repeating requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const R = await import("../dist/runtime.js");
R.installFetch();

function memoryStore() {
  const rows = new Map();
  return {
    rows,
    load: (run) => rows.get(run) ?? [],
    append: (run, seq, e) => { rows.set(run, [...(rows.get(run) ?? []), e]); },
  };
}

async function withServer(fn) {
  const hits = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      hits.push(`${req.method} ${req.url}`);
      let id; try { id = JSON.parse(body).id; } catch { /* not rpc */ }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: `${req.url}#${hits.length}` }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try { return await fn(`http://127.0.0.1:${srv.address().port}`, hits); } finally { srv.close(); }
}

test("a run that needs more requests than one invocation allows finishes over several passes, each request once", async () => {
  await withServer(async (base, hits) => {
    const store = memoryStore();
    let rpcId = 100; // like web3.js: ids differ between passes
    const job = async () => {
      const out = [];
      for (let i = 0; i < 11; i++) {
        const r = await fetch(`${base}/step/${i}`, { method: "POST", body: JSON.stringify({ id: ++rpcId, m: "x" }) });
        const j = await r.json();
        assert.equal(j.id, rpcId, "replayed answers carry the id of the current request");
        out.push(j.result.split("#")[0]);
      }
      // repeated identical request: two different answers, in order
      const a = await (await fetch(`${base}/poll`)).json();
      const b = await (await fetch(`${base}/poll`)).json();
      return [...out, a.result, b.result];
    };
    let passes = 0, res;
    for (; passes < 20; passes++) {
      rpcId = 100 + passes * 7;
      res = await R.runJournaled({ run: "r1", t0: 1_800_000_000, store, limit: 4 }, job);
      if (res.done) break;
      const live = hits.length;
      assert.ok(live <= (passes + 1) * 4, "at most 4 live requests per pass");
    }
    assert.ok(res.done);
    assert.ok(passes >= 3, `needed several passes (${passes + 1})`);
    assert.equal(hits.length, 13, "13 distinct requests, none repeated");
    assert.deepEqual(res.value.slice(0, 11), Array.from({ length: 11 }, (_, i) => `/step/${i}`));
    assert.notEqual(res.value[11], res.value[12], "same request twice keeps both answers");
  });
});

test("outside a run fetch is untouched; a counted invocation throws past its limit", async () => {
  await withServer(async (base, hits) => {
    await fetch(`${base}/a`);
    await assert.rejects(R.runCounted(2, async () => { await fetch(`${base}/1`); await fetch(`${base}/2`); await fetch(`${base}/3`); }), /budget exhausted/);
    assert.equal(hits.length, 3);
    assert.equal(R.remaining(), Infinity);
  });
});

test("the clock is frozen inside a run and real outside", async () => {
  const r = await R.runJournaled({ run: "r2", t0: 123, store: memoryStore(), limit: 5 }, async () => R.runNow());
  assert.equal(r.value, 123);
  assert.ok(R.runNow() > 1_700_000_000);
});

test("an error thrown by the job rejects; a network error is journaled and replayed", async () => {
  const store = memoryStore();
  const job = async () => { try { await fetch("http://127.0.0.1:9/x"); return "no"; } catch { return "failed"; } };
  assert.equal((await R.runJournaled({ run: "r3", t0: 1, store, limit: 5 }, job)).value, "failed");
  assert.equal(store.rows.get("r3").length, 1);
  assert.equal((await R.runJournaled({ run: "r3", t0: 1, store, limit: 0 }, job)).value, "failed", "replayed from the journal with a zero request budget");
  await assert.rejects(R.runJournaled({ run: "r4", t0: 1, store: memoryStore(), limit: 5 }, async () => { throw new Error("boom"); }), /boom/);
});
