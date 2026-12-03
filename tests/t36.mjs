// On a policy connection, "send it directly" (no swap needed) still follows the owner's rules:
// over the approval limit it gives no instructions, and it counts toward the daily limit.
// A request_id reused for a different invoice is refused instead of replaying the other invoice's payment.
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
globalThis.fetch = async (u) => (String(u).endsWith("/v0/tokens") ? new Response(JSON.stringify(TOK)) : new Response("{}", { status: 500 }));
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t36-secret" };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (path, body) => { const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const get = async (path) => { const r = await w.fetch(new Request(B + path), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const direct = (amount) => ({ request: `send ${amount} USDC to ${evm} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });

// approval threshold
{
  const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5 });
  const big = await post(`/api/p/${pol.data.policy_id}/payany`, direct(10));
  ck("direct payment over the approval limit: approval_required, no send instruction", big.status === 200 && big.data.approval_required === true && /Don't send it/.test(big.data.message), JSON.stringify(big.data));
  const small = await post(`/api/p/${pol.data.policy_id}/payany`, direct(3));
  ck("direct payment under the limit: allowed and counted", small.status === 200 && small.data.no_swap_needed && small.data.policy && small.data.policy.spent_today_usd === 3, JSON.stringify(small.data));
  const st = await get(`/api/policy?policy_id=${pol.data.policy_id}`);
  ck("policy_status shows the $3 spent", st.data.spent_today_usd === 3, JSON.stringify(st.data));
}

// daily limit
{
  const pol = await post("/api/limits", { max_per_payment_usd: 10, max_per_day_usd: 10 });
  const a = await post(`/api/p/${pol.data.policy_id}/payany`, direct(6));
  const b = await post(`/api/p/${pol.data.policy_id}/payany`, direct(6));
  ck("second direct $6 payment on a $10/day limit is refused", a.status === 200 && b.status === 400 && /daily limit/.test(b.data.error), JSON.stringify(b.data));
}

// fund_x402 "you already hold it" path follows the same rules
{
  const x402 = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "2000000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: evm }] };
  const strict = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 1 });
  const s = await post(`/api/p/${strict.data.policy_id}/x402`, { payment_required: x402, pay_with_token: "USDC", pay_with_chain: "base" });
  ck("x402 direct payment over the approval limit: approval_required", s.status === 200 && s.data.no_swap_needed && s.data.approval_required === true && /Don't send it/.test(s.data.message), JSON.stringify(s.data).slice(0, 300));
  const loose = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100 });
  const l = await post(`/api/p/${loose.data.policy_id}/x402`, { payment_required: x402, pay_with_token: "USDC", pay_with_chain: "base" });
  ck("x402 direct payment under the limits: allowed and counted", l.status === 200 && l.data.no_swap_needed && l.data.policy && l.data.policy.spent_today_usd === 2, JSON.stringify(l.data).slice(0, 300));
}

// request_id reused across invoices
{
  const l1 = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=5&test=1`);
  const l2 = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=5&test=1`);
  const p = { pay_with_token: "SOL", pay_with_chain: "sol", refund_address: sol, request_id: "same-id" };
  const r1 = await post("/api/payany", { ...p, request: l1.data.payment_link });
  const r2 = await post("/api/payany", { ...p, request: l2.data.payment_link });
  ck("same request_id for a different invoice is refused, not replayed", r1.status === 200 && r2.status === 400 && /already used for a different payment/.test(r2.data.error), JSON.stringify(r2.data));
}

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
