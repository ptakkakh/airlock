// "Hour 1" stop/go test for the CoinGecko core (SPEC §6). Writes every raw response to evidence/h1/ at the repo root.
//
// Read-only by default (steps 1, 2, 9–13 + watching for a given signature). The steps that MOVE REAL FUNDS on
// mainnet (3, 7, 8) run only with H1_SEND=1 and H1_PAYER_KEYPAIR=<path to wallet A>. Never run them by accident.
//
// env: COINGECKO_API_KEY (required), DATA_RPC_URL (mainnet RPC), H1_A=<old wallet A> (default: payer pubkey),
//      H1_B / H1_C (fresh pubkeys; generated if absent), H1_WATCH_SIG=<sig> (watch an existing A→B transfer),
//      H1_OLD=<comma-separated old addresses for history depth>, H1_WATCH_MIN=15
// run:  pnpm --filter @airlock/worker h1

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { ata, ixCreateAtaIdempotent, ixTransferChecked, median } from "@airlock/shared";
import { COINGECKO_API_KEY, COINGECKO_BASE_URL, DATA_RPC_URL, MAINNET_USDC } from "../env.js";

if (!COINGECKO_API_KEY) {
  console.error("h1_test: COINGECKO_API_KEY is not set. The hour-1 test needs a CoinGecko Analyst (or higher) key — put it in the repo-root .env and rerun.");
  process.exit(2);
}

const OUT = resolve(process.cwd(), "../../evidence/h1");
mkdirSync(OUT, { recursive: true });
const conn = new Connection(DATA_RPC_URL, "confirmed");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86_400;
const report: Record<string, unknown> = { started_at: new Date().toISOString(), base: COINGECKO_BASE_URL };

function save(name: string, data: unknown) {
  writeFileSync(resolve(OUT, `${name}.json`), JSON.stringify(data, null, 2));
}

async function cg(path: string, params: Record<string, string | number> = {}) {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const t0 = Date.now();
  const r = await fetch(`${COINGECKO_BASE_URL}${path}${qs ? `?${qs}` : ""}`, { headers: { "x-cg-pro-api-key": COINGECKO_API_KEY, accept: "application/json" } });
  const text = await r.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: r.status, ms: Date.now() - t0, path, params, body };
}
const rows = (r: { body: any }) => ((r.body?.data ?? []) as any[]).map((d) => d.attributes ?? d);

function loadKp(p: string) { return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8")))); }

async function main() {
  const send = process.env.H1_SEND === "1";
  const payer = process.env.H1_PAYER_KEYPAIR && existsSync(process.env.H1_PAYER_KEYPAIR) ? loadKp(process.env.H1_PAYER_KEYPAIR) : null;
  const A = process.env.H1_A || payer?.publicKey.toBase58();
  const B = process.env.H1_B || Keypair.generate().publicKey.toBase58();
  const C = process.env.H1_C || Keypair.generate().publicKey.toBase58();
  Object.assign(report, { A, B, C, send });
  console.log(`h1: A=${A ?? "(none)"} B=${B} C=${C} · sending=${send ? "YES (mainnet funds)" : "no (read-only)"}`);

  // 1
  const keyBefore = await cg("/key"); save("01_key_before", keyBefore); report.key_before = keyBefore.body;
  // 2
  const emptyB = await cg(`/onchain/networks/solana/wallets/${B}/transfers`); save("02_transfers_empty_B", emptyB); report.empty_B_status = emptyB.status;

  let s1: string | null = process.env.H1_WATCH_SIG || null;
  let t0: number | null = null;
  if (send) {
    if (!payer) throw new Error("H1_SEND=1 requires H1_PAYER_KEYPAIR");
    const b = new PublicKey(B);
    // 3: 0.01 SOL then 1 USDC
    await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: b, lamports: 0.01 * LAMPORTS_PER_SOL })), [payer]);
    s1 = await sendAndConfirmTransaction(conn, new Transaction().add(
      ixCreateAtaIdempotent(payer.publicKey, b, MAINNET_USDC),
      ixTransferChecked({ source: ata(payer.publicKey, MAINNET_USDC), mint: MAINNET_USDC, dest: ata(b, MAINNET_USDC), owner: payer.publicKey, amount: 1_000_000n, decimals: 6 }),
    ), [payer]);
    report.S1 = s1;
  }
  if (s1) {
    const tx = await conn.getParsedTransaction(s1, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    t0 = tx?.blockTime ?? now();
    save("06_getTransaction_S1", tx); // 6: owners in pre/postTokenBalances
    // 4 + 5: watch B and ATA(B) every 15 s
    const bAta = ata(new PublicKey(B), MAINNET_USDC).toBase58();
    const seen: Record<string, number | null> = { owner: null, ata: null };
    const until = Date.now() + Number(process.env.H1_WATCH_MIN ?? 15) * 60_000;
    const polls: unknown[] = [];
    while (Date.now() < until && (seen.owner === null || seen.ata === null)) {
      for (const [k, addr] of [["owner", B], ["ata", bAta]] as const) {
        if (seen[k] !== null) continue;
        const r = await cg(`/onchain/networks/solana/wallets/${addr}/transfers`, { direction: "in", per_page: 50 });
        polls.push({ at: now(), k, status: r.status, n: rows(r).length });
        const row = rows(r).find((x) => x.tx_hash === s1);
        if (row) { seen[k] = now() - t0; save(`05_row_S1_${k}`, row); }
      }
      if (seen.owner === null || seen.ata === null) await sleep(15_000);
    }
    save("04_watch", { polls, seen, t0 });
    report.t_seen_owner = seen.owner; report.t_seen_ata = seen.ata;
  }
  if (send && payer) {
    // 7: B → C would need B's key — B is generated here, so sweep is done only if H1_B_KEYPAIR is given
    if (process.env.H1_B_KEYPAIR) {
      const bk = loadKp(process.env.H1_B_KEYPAIR);
      const c = new PublicKey(C);
      const s2 = await sendAndConfirmTransaction(conn, new Transaction().add(
        ixCreateAtaIdempotent(bk.publicKey, c, MAINNET_USDC),
        ixTransferChecked({ source: ata(bk.publicKey, MAINNET_USDC), mint: MAINNET_USDC, dest: ata(c, MAINNET_USDC), owner: bk.publicKey, amount: 1_000_000n, decimals: 6 }),
      ), [bk]);
      report.S2 = s2;
    }
    // 8: 3 × 0.1 USDC A → B, 1 min apart, measure latency
    const lat: number[] = [];
    for (let i = 0; i < 3; i++) {
      const sig = await sendAndConfirmTransaction(conn, new Transaction().add(
        ixTransferChecked({ source: ata(payer.publicKey, MAINNET_USDC), mint: MAINNET_USDC, dest: ata(new PublicKey(B), MAINNET_USDC), owner: payer.publicKey, amount: 100_000n, decimals: 6 }),
      ), [payer]);
      const t = now();
      for (let k = 0; k < 40; k++) {
        const r = await cg(`/onchain/networks/solana/wallets/${B}/transfers`, { direction: "in", per_page: 50 });
        if (rows(r).some((x) => x.tx_hash === sig)) { lat.push(now() - t); break; }
        await sleep(15_000);
      }
      await sleep(60_000);
    }
    report.latency_secs = lat; report.latency_median = median(lat);
  }
  // 9
  const balB = await cg(`/onchain/wallets/${B}/balances`, { networks: "solana", per_page: 100 }); save("09_balances_B", balB);
  // 10
  if (A) { const tr = await cg(`/onchain/networks/solana/wallets/${A}/trades`, { from: now() - 30 * DAY, to: now(), per_page: 100 }); save("10_trades_A", tr); report.trades_status = tr.status; }
  // 12: history depth
  // CoinGecko rejects ranges longer than 30 days, so every probe window is exactly 30 days
  const months: [string, string][] = ["2026-11-01", "2026-09-01", "2026-06-01", "2026-01-01", "2025-06-01", "2025-01-01", "2024-06-01"].map((f) => [f, new Date(Date.parse(f) + 30 * 86400_000).toISOString().slice(0, 10)]);
  const depth: Record<string, Record<string, number | string>> = {};
  for (const addr of [A, ...(process.env.H1_OLD ?? "").split(",")].filter(Boolean) as string[]) {
    depth[addr] = {};
    for (const [f, t] of months) {
      const r = await cg(`/onchain/networks/solana/wallets/${addr}/transfers`, { from: Date.parse(f) / 1000, to: Date.parse(t) / 1000, per_page: 1 });
      depth[addr]![f] = r.status === 200 ? rows(r).length : `HTTP ${r.status}`;
    }
  }
  save("12_history_depth", depth); report.history_depth = depth;
  // 13: rpc age of A
  if (A) {
    let oldest: number | null = null, calls = 0, before: string | undefined;
    for (let p = 0; p < 5; p++) {
      const sigs = await conn.getSignaturesForAddress(new PublicKey(A), { limit: 1000, before }); calls++;
      for (const s of sigs) if (s.blockTime && (oldest === null || s.blockTime < oldest)) oldest = s.blockTime;
      if (sigs.length < 1000) break;
      before = sigs[sigs.length - 1]!.signature;
    }
    report.rpc_age_A = { oldest: oldest ? new Date(oldest * 1000).toISOString() : null, calls };
  }
  // 11
  const keyAfter = await cg("/key"); save("11_key_after", keyAfter); report.key_after = keyAfter.body;
  report.finished_at = new Date().toISOString();
  save("report", report);
  console.log(`h1: done → ${OUT}/report.json`);
  console.log(JSON.stringify({ empty_B_status: report.empty_B_status, t_seen_owner: report.t_seen_owner, t_seen_ata: report.t_seen_ata, trades_status: report.trades_status }, null, 2));
}

main().catch((e) => { console.error("h1_test failed:", e); save("error", { error: String(e?.stack ?? e) }); process.exit(1); });
