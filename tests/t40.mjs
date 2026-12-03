// Fuzz guard: REST routes (plain, policy and referral URLs), malformed MCP messages and odd page URLs must never crash.
import w from "../worker.js";
const TOK = [{ assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 }];
globalThis.fetch = async (u) => (String(u).endsWith("/v0/tokens") ? new Response(JSON.stringify(TOK)) : new Response("{}", { status: 500 }));
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "fuzz" };
const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(" "));
let n = 0, bad = 0;
const hit = async (path, init = {}) => { n++; const r = await w.fetch(new Request("https://x.dev" + path, { ...init, headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113." + (n % 250) } }), env, { waitUntil() {} }); if (r.status >= 500) { bad++; orig(`${r.status} ${init.method || "GET"} ${path} ${(await r.text()).slice(0, 120)}`); } return r; };
const pol = await (await hit("/api/limits", { method: "POST", body: JSON.stringify({ max_per_payment_usd: 20, max_per_day_usd: 50, approve_above_usd: 5 }) })).json();
const routes = ["tokens","chains","quote","swap","pay","status","prices","compare","text","referrals","link","invoice","receipt","verify","limits","policy","policy_enabled","paywall","paywalls","buy","access","paywall_stats","paywall_enabled","gas","x402","payany","nope"];
const bodies = ["", "{", "null", "[]", "123", JSON.stringify({ amount: "abc", request: "send 5 USDC to 0x1111111111111111111111111111111111111111 on base", pay_with_token: "SOL", pay_with_chain: "sol", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", test: "true" })];
for (const base of ["/api/", `/api/p/${pol.policy_id}/`, "/api/r/someone.near/"]) for (const r of routes) {
  await hit(base + r + "?amount=-1&test=maybe&wait_seconds=x");
  for (const b of bodies) await hit(base + r, { method: "POST", body: b });
}
for (const msg of [null, 1, "x", {}, { jsonrpc: "2.0" }, { jsonrpc: "2.0", id: 1, method: "tools/call" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: null },
  { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "pay", arguments: [1, 2] } }, { jsonrpc: "2.0", id: 1, method: "initialize", params: 5 }, [null, 1]])
  await hit("/mcp", { method: "POST", body: JSON.stringify(msg) });
for (const p of ["/w/x.y", "/w/" + "a".repeat(30) + "." + "0".repeat(32), "/g/pw_aaaaaaaaaaaa/x", "/pay?to=%00", "/api/exposure?address=0x", "/stats?days=-5", "/mcp/p/pol_aaaaaaaaaaaaaa", "/mcp/r/%ZZ"]) await hit(p);
const errs = logs.filter((l) => /error/.test(l));
orig(`${n} requests, ${bad} server errors, ${errs.length} logged internal errors`);
process.exit(bad || errs.length ? 1 : 0);
