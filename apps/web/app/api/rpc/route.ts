// Same-origin JSON-RPC proxy: the browser talks to /api/rpc, the server forwards to the private RPC
// (key stays on the server). Only the methods the app uses pass, so the key can't be used for anything else.
const TARGET = process.env.RPC_PROXY_TARGET;
const ALLOWED = new Set([
  "getAccountInfo", "getMultipleAccounts", "getBalance", "getTokenAccountBalance", "getTokenAccountsByOwner",
  "getProgramAccounts", "getSignaturesForAddress", "getTransaction", "getSignatureStatuses", "getLatestBlockhash",
  "isBlockhashValid", "getBlockHeight", "getSlot", "getEpochInfo", "getFeeForMessage", "getMinimumBalanceForRentExemption",
  "getRecentPrioritizationFees", "getGenesisHash", "getVersion", "simulateTransaction", "sendTransaction",
]);

type Call = { method?: unknown };

export async function POST(req: Request) {
  if (!TARGET) return Response.json({ error: "RPC proxy not configured" }, { status: 503 });
  const text = await req.text();
  if (text.length > 1_000_000) return Response.json({ error: "Request too large" }, { status: 413 });
  let body: Call | Call[];
  try { body = JSON.parse(text); } catch { return Response.json({ error: "Bad JSON" }, { status: 400 }); }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 50 || calls.some((c) => typeof c.method !== "string" || !ALLOWED.has(c.method))) {
    return Response.json({ error: "Method not allowed" }, { status: 403 });
  }
  const upstream = await fetch(TARGET, { method: "POST", headers: { "content-type": "application/json" }, body: text });
  return new Response(upstream.body, { status: upstream.status, headers: { "content-type": "application/json" } });
}
