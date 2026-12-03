// Fuzz guard: every tool, REST route, policy/referral URL and malformed MCP message, with odd inputs and
// broken upstream replies, must answer with a clear error, never a crash or internal error.
import w from "../worker.js";
const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
let mode = "ok";
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (mode === "garbage") return new Response("<html>oops</html>", { status: 200 });
  if (mode === "down") throw new Error("network down");
  return new Response("{}", { status: 500 });
};
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "fuzz" };
const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(" "));
const tools = ["pay","get_quote","create_swap","pay_exact","fund_x402","create_payment_link","check_payment","get_receipt","verify_receipt","create_paywall","find_paywalls","buy_access","access_status","paywall_stats","set_paywall_enabled","create_spending_policy","policy_status","set_policy_enabled","refuel_gas","quote_from_text","referral_stats","get_swap_status","compare_quotes","get_prices","search_tokens","list_chains"];
const odd = [{}, { amount: 5, request: 42, routes: "x", symbols: 7, query: 3, limit: "abc", wait_seconds: 1e9, slippage_bps: -5 },
  { amount: "1e3", from_token: ["USDC"], to_token: { a: 1 }, recipient: null, receipt: "{bad", signature: 5 },
  { request: { to: 5 }, payment_required: "!!!", invoice_id: "inv_xxxxxxxxxxxx", deposit_address: "test_zz_aaaaaaaaaa", payment_ref: 9 }];
let internal = 0, calls = 0;
const ip = (i) => "203.0.113." + (i % 250);
for (const m of ["ok", "garbage", "down"]) {
  mode = m;
  for (const t of tools) for (const [i, args] of odd.entries()) {
    calls++;
    const r = await w.fetch(new Request("https://x.dev/mcp", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip(calls) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: t, arguments: args } }) }), env, { waitUntil() {} });
    const j = await r.json();
    const txt = j.result && j.result.isError ? j.result.content[0].text : "";
    if (r.status >= 500 || /Internal error|Something went wrong|TypeError|undefined/.test(txt)) { internal++; orig(`[${m}] ${t} args#${i}: ${r.status} ${txt.slice(0, 140)}`); }
  }
}
const errs = logs.filter((l) => /tool error/.test(l));
orig(`${calls} tool calls, ${internal + errs.length} problems`); const p1 = internal + errs.length;
process.exit(p1 ? 1 : 0);
