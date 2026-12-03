// $1,000 cap leaves room for fees on the amount paid in; token-limit wording explains both sides.
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
let inUsd = "1003", outUsd = "1000";
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.endsWith("/v0/quote")) return new Response(JSON.stringify({ quote: { depositAddress: "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
    amountIn: "5015000000", amountInFormatted: "5.015", amountInUsd: inUsd, amountOutFormatted: "1000", amountOutUsd: outUsd,
    deadline: new Date(Date.now() + 3600e3).toISOString() } }));
  return new Response("{}", { status: 500 });
};
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t30-secret" };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (path, body) => { const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const PAY = { token: "USDC", chain: "base", amount_out: "1000", pay_with_token: "SOL", pay_with_chain: "sol",
  recipient: "0x1111111111111111111111111111111111111111", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" };

let r = await post("/api/pay", PAY);
ck("$1,000 delivered with ~$1,003 paid in (fees) is allowed", r.status === 200 && !!r.data.deposit_address, JSON.stringify(r.data).slice(0, 300));

inUsd = "1040";
r = await post("/api/pay", PAY);
ck("paid-in value far over the cap is refused", r.status === 400 && /max per payment is \$1000/.test(r.data.error), JSON.stringify(r.data));

const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, allowed_tokens: ["USDC"] });
inUsd = "10"; outUsd = "10";
r = await post(`/api/p/${pol.data.policy_id}/pay`, { ...PAY, amount_out: "10", test: true });
ck("token-limit refusal explains it covers the pay-with token too", r.status === 400 && /token you pay with and the token delivered/.test(r.data.error), JSON.stringify(r.data));

const lim = await (await w.fetch(new Request(`${B}/limits`), env, { waitUntil() {} })).text();
ck("/limits label explains token limits apply both ways", lim.includes("your agent can only pay with and deliver these") && !lim.includes("Allowed tokens to send"));

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
