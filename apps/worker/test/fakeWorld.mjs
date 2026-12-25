// An in-memory Solana cluster (the Airlock program included), CoinGecko and a mainnet data RPC behind a fake
// global fetch. The worker code under test is the real one; only the network is replaced, and it can be broken on demand.
import { createHash } from "node:crypto";
import bs58 from "bs58";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";

export const PROGRAM = "toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3";
export const SOL = "So11111111111111111111111111111111111111112";
export const pk = () => Keypair.generate().publicKey.toBase58();
const disc = (ns, name) => createHash("sha256").update(`${ns}:${name}`).digest().subarray(0, 8);
const key = (s) => Buffer.from(bs58.decode(s));
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };

/** `laneNonce` undefined = a vault of the first program, which has no protected addresses */
const vaultData = ({ owner, agent, laneNonce }) => Buffer.concat([disc("account", "Vault"), key(owner), key(agent), Buffer.alloc(32), i64(60), i64(1200), i64(1), Buffer.from([255]), laneNonce === undefined ? Buffer.alloc(0) : i64(laneNonce)]);
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === "string" && s.length < 20 ? Buffer.from(s) : typeof s === "string" ? key(s) : s)), new PublicKey(PROGRAM))[0].toBase58();
const pendingData = (p) => Buffer.concat([
  disc("account", "Pending"), key(p.vault), key(p.owner), key(p.recipient), key(p.mint), i64(p.amount), i64(p.nonce), i64(p.createdTs), i64(p.floorTs), i64(p.maxTs), i64(p.releaseTs),
  Buffer.from([0, p.kind]), Buffer.alloc(32), Buffer.alloc(2), Buffer.from([255]), ...(p.fromLane ? [Buffer.from([1]), key(p.rentTo)] : []),
]);
const released = (p, cranker) => Buffer.concat([disc("event", "Released"), key(p.id), key(p.recipient), i64(p.amount), key(cranker)]);
const refunded = (p, by) => Buffer.concat([disc("event", "Refunded"), key(p.id), Buffer.from([by]), Buffer.alloc(32), i64(p.amount)]);

export function createWorld(agentKey) {
  const w = {
    vaults: new Map(), pendings: new Map(), txs: new Map(), history: new Map(), // address -> signatures, newest first
    /** what lies on ordinary addresses: lamports, and token accounts */
    lamports: new Map(), tokens: new Map(),
    /** address -> raw account data (token mints) */
    raw: new Map(),
    /** (method) => true makes that Solana RPC method fail like a dead node */
    broken: () => false,
    /** pendings whose release the program refuses */
    refuse: new Set(),
    requests: [], sent: [], pings: [],
    cgStatus: 200, cgRows: new Map(), cgCalls: [],

    vault(agent = agentKey, o = {}) { const owner = o.owner ?? pk(), id = pda("vault", owner); w.vaults.set(id, { owner, agent, laneNonce: o.lanes ? 2n ** 48n : undefined }); return { id, owner }; },
    transfer(v, o = {}) {
      const t = Math.floor(Date.now() / 1000);
      const p = { id: pk(), vault: v.id, owner: v.owner, recipient: pk(), mint: SOL, amount: 1_000_000_000, nonce: 0, createdTs: t, floorTs: t + 60, maxTs: t + 1200, releaseTs: t + 1200, kind: 0, ...o };
      w.pendings.set(p.id, p);
      return p;
    },
    record(p, event) {
      const sig = bs58.encode(createHash("sha512").update(`${p.id}${Math.random()}`).digest());
      w.txs.set(sig, [`Program data: ${event.toString("base64")}`]);
      w.history.set(p.id, [sig, ...(w.history.get(p.id) ?? [])]);
      return sig;
    },
    /** someone closed the transfer outside the worker; by: 0 owner, 1 guard, 2 agent, "release" */
    close(p, by) { w.pendings.delete(p.id); return w.record(p, by === "release" ? released(p, pk()) : refunded(p, by)); },
  };

  /** The indexed methods of a Helius RPC, over the same rows as the fake CoinGecko (addresses there are wallets already). */
  w.helius = {
    getTransfersByAddress([addr, o]) {
      const unknown = Object.keys(o).filter((k) => !["direction", "limit", "sortOrder", "commitment", "filters", "paginationToken", "mint", "solMode"].includes(k));
      if (unknown.length) throw new Error(`Helius refuses ${unknown}`);
      const { gte = 0, lte = 1e12 } = o.filters?.blockTime ?? {}, from = Number(o.paginationToken ?? 0);
      const rows = (w.cgRows.get(addr) ?? []).map((r) => ({ signature: r.tx_hash, blockTime: Math.floor(Date.parse(r.block_timestamp) / 1000), type: r.type ?? "transfer", fromUserAccount: r.from_address, toUserAccount: r.to_address, mint: r.mint ?? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: r.amount_raw, decimals: r.decimals, uiAmount: r.amount }))
        .filter((r) => r.blockTime >= gte && r.blockTime <= lte && (o.direction === "any" || (o.direction === "in") === (r.toUserAccount === addr)))
        .sort((a, b) => (o.sortOrder === "asc" ? a.blockTime - b.blockTime : b.blockTime - a.blockTime));
      return { data: rows.slice(from, from + o.limit), paginationToken: from + o.limit < rows.length ? String(from + o.limit) : null };
    },
    searchAssets: ({ ownerAddress }) => ({ nativeBalance: { lamports: 1, total_price: w.usd?.get(ownerAddress) ?? 1 }, items: [], total: 0 }),
    getAssetBatch: ({ ids }) => ids.map((id) => ({ id, token_info: w.prices?.[id] ? { price_info: { price_per_token: w.prices[id] } } : {} })),
  };

  const account = (data) => ({ lamports: 1, owner: PROGRAM, data: [data.toString("base64"), "base64"], executable: false, rentEpoch: 0, space: data.length });
  const refusal = { code: -32002, message: "Transaction simulation failed: Error processing Instruction 0: custom program error: 0x11", data: { logs: [], err: "x" } };

  function send(raw) {
    const tx = Transaction.from(Buffer.from(raw, "base64"));
    const sig = bs58.encode(tx.signature);
    for (const ix of tx.instructions) {
      if (ix.programId.toBase58() === "11111111111111111111111111111111" && ix.data.readUInt32LE(0) === 2) w.sent.push({ kind: "sol", to: ix.keys[1].pubkey.toBase58(), lamports: Number(ix.data.readBigUInt64LE(4)) });
      if (ix.programId.toBase58() === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" && ix.data[0] === 7) w.sent.push({ kind: "mint" });
      if (ix.programId.toBase58() !== PROGRAM) continue;
      const d = ix.data.subarray(0, 8), at = (i) => ix.keys[i].pubkey.toBase58();
      if (d.equals(disc("global", "open_lane"))) {
        const [payer, vault, mint, recipient, lane, account, id] = [0, 1, 2, 3, 4, 5, 6].map(at), v = w.vaults.get(vault), kind = ix.data[8];
        const got = (mint === SOL ? w.lamports.get(lane) ?? 0 : 0) + (w.tokens.get(account) ?? 0);
        // what the real program checks: the address belongs to this recipient, the number is the next one, there is money
        if (!v || lane !== pda("lane", vault, recipient, Buffer.from([kind])) || id !== pda("pending", vault, i64(v.laneNonce)) || !got || w.refuse.has(lane)) return { error: refusal };
        const p = w.transfer({ id: vault, owner: v.owner }, { id, recipient, mint, amount: got, nonce: v.laneNonce, kind, fromLane: true, rentTo: payer });
        v.laneNonce += 1n; if (mint === SOL) w.lamports.delete(lane); w.tokens.delete(account);
        w.history.set(p.id, [sig]); w.txs.set(sig, []);
        w.sent.push({ kind: "open", pending: id, amount: got });
        continue;
      }
      const p = w.pendings.get(ix.keys[2].pubkey.toBase58());
      if (d.equals(disc("global", "release"))) {
        if (!p || w.refuse.has(p.id)) return { error: refusal };
        w.pendings.delete(p.id);
        w.history.set(p.id, [sig]);
        w.txs.set(sig, [`Program data: ${released(p, ix.keys[0].pubkey.toBase58()).toString("base64")}`]);
        w.sent.push({ kind: "release", pending: p.id, rentTo: at(3) });
      } else if (d.equals(disc("global", "refund"))) {
        if (!p) return { error: refusal };
        w.pendings.delete(p.id);
        w.history.set(p.id, [sig]);
        w.txs.set(sig, [`Program data: ${refunded(p, 2).toString("base64")}`]);
        w.sent.push({ kind: "refund", pending: p.id, to: at(6), rentTo: at(3) });
      } else {
        p.releaseTs = Number(ix.data.readBigInt64LE(8));
        w.sent.push({ kind: "window", pending: p.id });
      }
    }
    return { result: sig };
  }

  function solana({ method, params }) {
    const ctx = (value) => ({ result: { context: { slot: 1 }, value } });
    switch (method) {
      case "getAccountInfo": {
        const v = w.vaults.get(params[0]), p = w.pendings.get(params[0]);
        return ctx(v ? account(vaultData(v)) : p ? account(pendingData(p)) : w.raw.has(params[0]) ? account(w.raw.get(params[0])) : null);
      }
      case "getMultipleAccounts": return ctx(params[0].map((a) => {
        if (w.tokens.has(a)) { const d = Buffer.alloc(165); d.writeBigUInt64LE(BigInt(w.tokens.get(a)), 64); return { ...account(d), owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }; }
        return w.lamports.has(a) ? { ...account(Buffer.alloc(0)), lamports: w.lamports.get(a), owner: "11111111111111111111111111111111" } : null;
      }));
      case "getProgramAccounts": return { result: [...w.pendings.values()].map((p) => ({ pubkey: p.id, account: account(pendingData(p)) })) };
      case "getSignaturesForAddress": return { result: (w.history.get(params[0]) ?? []).map((signature) => ({ signature, slot: 1, err: null, memo: null, blockTime: 1 })) };
      case "getTransaction": return { result: { slot: 1, blockTime: 1, meta: { err: null, fee: 5000, innerInstructions: [], preBalances: [], postBalances: [], logMessages: w.txs.get(params[0]) }, transaction: { signatures: [params[0]], message: { accountKeys: [], header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 0 }, instructions: [], recentBlockhash: SOL } } } };
      case "getLatestBlockhash": return ctx({ blockhash: pk(), lastValidBlockHeight: 100 });
      case "getBalance": return ctx(w.lamports.get(params[0]) ?? 0);
      case "requestAirdrop": return { error: { code: 429, message: "airdrop limit" } };
      case "getSlot": return { result: 1 };
      case "getBlockTime": return { result: Math.floor(Date.now() / 1000) };
      case "sendTransaction": return send(params[0]);
      case "getSignatureStatuses": return ctx(params[0].map(() => ({ slot: 1, confirmations: 1, err: null, confirmationStatus: "confirmed" })));
      default: throw new Error(`fake Solana: ${method} is not implemented`);
    }
  }

  function coingecko(url) {
    const addr = /wallets\/([^/]+)\//.exec(url.pathname)?.[1];
    const what = url.pathname.split("/").pop();
    w.cgCalls.push(`${what}:${addr}`);
    if (w.cgStatus !== 200) return new Response("no", { status: w.cgStatus });
    if (what === "balances") return Response.json({ data: { attributes: { total_value_usd: 1, networks: [{ last_updated_at: new Date().toISOString() }] } } });
    const q = url.searchParams, from = Number(q.get("from") ?? 0), to = Number(q.get("to") ?? 1e12);
    const rows = (w.cgRows.get(addr) ?? []).filter((r) => { const t = Date.parse(r.block_timestamp) / 1000; return t >= from && t <= to && (!q.get("direction") || r.direction === q.get("direction")); });
    return Response.json({ data: rows });
  }

  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url ?? input);
    if (url.host === "monitor.test") { w.pings.push(url.pathname); return new Response("OK"); }
    if (url.host === "cg.test") return coingecko(url);
    const req = JSON.parse(init.body);
    if (url.host === "data.test" && w.helius[req.method]) {
      w.requests.push(req.method);
      return w.heliusDown ? Response.json({ jsonrpc: "2.0", id: req.id, error: { code: -32603, message: "down" } }) : Response.json({ jsonrpc: "2.0", id: req.id, result: w.helius[req.method](req.params) });
    }
    if (url.host === "data.test") { // mainnet: no signatures, every address is a plain wallet
      const result = req.method === "getSignaturesForAddress" ? []
        : { context: { slot: 1 }, value: req.params[0].map(() => ({ lamports: 1, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0, space: 0 })) };
      return Response.json({ jsonrpc: "2.0", id: req.id, result });
    }
    if (url.host !== "chain.test") throw new Error(`unexpected request to ${url.host}`);
    w.requests.push(req.method);
    if (w.broken(req.method, req.params)) throw new TypeError("fetch failed");
    return Response.json({ jsonrpc: "2.0", id: req.id, ...solana(req) });
  };
  return w;
}

/** Recipient paid by 6 fresh wallets in the last hours, everything swept to one hub within minutes. */
export function muleRows(w, recipient, now) {
  const hub = pk(), iso = (t) => new Date(t * 1000).toISOString();
  const row = (o) => ({ token_address: "U", symbol: "USDC", decimals: 6, amount: "10", amount_raw: "10000000", ...o });
  const r = [], h = [];
  for (let i = 0; i < 6; i++) {
    const t = now - 3600 * (i + 1);
    r.push(row({ tx_hash: `in${i}`, direction: "in", block_timestamp: iso(t), from_address: pk(), to_address: recipient }));
    r.push(row({ tx_hash: `out${i}`, direction: "out", block_timestamp: iso(t + 180), from_address: recipient, to_address: hub }));
  }
  for (let i = 0; i < 30; i++) h.push(row({ tx_hash: `h${i}`, direction: "in", amount: "20", amount_raw: "20000000", block_timestamp: iso(now - 3000 * i), from_address: pk(), to_address: hub }));
  w.cgRows.set(recipient, r); w.cgRows.set(hub, h);
}
