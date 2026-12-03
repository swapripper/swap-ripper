// Regression tests for:
// 1. check_payment does not leak deposit_address on approval-locked payments
// 2. allowed_tokens enforces BOTH source and destination tokens
// 3. query param ?test=false is parsed as false (not truthy string)
// 4. self-loop URL check blocks the worker's own custom domain
// 5. global $1,000 cap blocks unpriced tokens & over-cap quoted USD values
// 6. /pay page includes a clickable wallet_link button
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { assetId: "eth-base", blockchain: "base", symbol: "ETH", decimals: 18, price: 2000 },
  { assetId: "zzz-base", blockchain: "base", symbol: "ZZZ", decimals: 6, price: 0, contractAddress: "0x1111111111111111111111111111111111111111" },
];
let quoteUsdReply = null;
globalThis.fetch = async (u, o = {}) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.endsWith("/v0/quote")) {
    return new Response(JSON.stringify({
      quote: {
        depositAddress: "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
        amountIn: "1000000", amountInFormatted: "1",
        amountInUsd: quoteUsdReply, amountOutFormatted: "1", amountOutUsd: quoteUsdReply,
        deadline: new Date(Date.now() + 3600e3).toISOString(),
      },
    }));
  }
  if (url.includes("/v0/status")) return new Response(JSON.stringify({ status: "PENDING_DEPOSIT" }));
  if (url.startsWith("https://ntfy.sh/")) return new Response("ok", { status: 200 });
  return new Response("{}", { status: 500 });
};

const store = new Map();
const kv = {
  get: async (k) => store.get(k) ?? null,
  put: async (k, v) => { store.set(k, v); },
  list: async () => ({ keys: [] }),
  delete: async (k) => { store.delete(k); },
};
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", RECEIPT_SECRET: "secret-key-29", STATS: kv };
const B = "https://swapripper.com";
let fail = 0;
const ck = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name, ok ? "" : extra); if (!ok) fail++; };
const post = async (path, body) => {
  const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: r.status, data: await r.json() };
};
const get = async (path) => {
  const r = await w.fetch(new Request(B + path), env, { waitUntil() {} });
  return { status: r.status, data: await r.json() };
};

const evm = "0x1111111111111111111111111111111111111111";
const sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

// 1. check_payment must NOT leak deposit_address on an approval-locked payment
{
  const pol = await post("/api/limits", {
    max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5,
    approval_webhook_url: "https://ntfy.sh/sr-abcdefghijkmnpqrstuvwxyz",
  });
  const link = await get(`/api/p/${pol.data.policy_id}/link?token=USDC&chain=base&amount=12&recipient=${evm}&test=true`);
  const pay = await post(`/api/p/${pol.data.policy_id}/payany`, {
    request: link.data.payment_link, pay_with_token: "USDC", pay_with_chain: "sol", refund_address: sol, test: true,
  });
  ck("approval-locked invoice payment hides deposit_address & wallet_link",
    pay.status === 200 && pay.data.approval_required === true && !pay.data.deposit_address && !pay.data.wallet_link);

  const chk = await get(`/api/p/${pol.data.policy_id}/invoice?invoice_id=${link.data.invoice_id}`);
  ck("check_payment does not leak deposit_address while approval-locked & pending",
    chk.status === 200 && chk.data.payments.length === 1 && !chk.data.payments[0].deposit_address && !JSON.stringify(chk.data).includes("test_"),
    JSON.stringify(chk.data));
}

// 2. allowed_tokens checks BOTH source and destination tokens
{
  const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, allowed_tokens: ["USDC"] });
  const badSrc = await post(`/api/p/${pol.data.policy_id}/pay`, {
    token: "USDC", chain: "base", amount_out: "10", pay_with_token: "ETH", pay_with_chain: "base", recipient: evm, refund_address: evm, test: true,
  });
  ck("allowed_tokens blocks disallowed source token (ETH -> USDC)", badSrc.status === 400 && /tokens can be sent/.test(badSrc.data.error), JSON.stringify(badSrc.data));
  const okBoth = await post(`/api/p/${pol.data.policy_id}/pay`, {
    token: "USDC", chain: "base", amount_out: "10", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true,
  });
  ck("allowed_tokens allows USDC -> USDC", okBoth.status === 200, JSON.stringify(okBoth.data));
}

// 3. ?test=false and ?test=0 are parsed as false, not truthy strings
{
  const rFalse = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=5&test=false`);
  ck("GET /api/link?test=false creates real (non-test) link", rFalse.status === 200 && !rFalse.data.payment_link.includes("test=1"), rFalse.data.payment_link);
  const rZero = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=5&test=0`);
  ck("GET /api/link?test=0 creates real (non-test) link", rZero.status === 200 && !rZero.data.payment_link.includes("test=1"), rZero.data.payment_link);
  const rTrue = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=5&test=true`);
  ck("GET /api/link?test=true creates test link", rTrue.status === 200 && rTrue.data.payment_link.includes("test=1"), rTrue.data.payment_link);
}

// 4. Custom-domain self-loop protection on webhook_url and upstream_url
{
  const wSelf = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&webhook_url=${encodeURIComponent("https://swapripper.com/api/pay")}`);
  ck("webhook_url blocks custom-domain self-loop", wSelf.status === 400 && /point back/.test(wSelf.data.error), JSON.stringify(wSelf.data));
  const pSelf = await post("/api/paywall", { upstream_url: "https://swapripper.com/api", price_per_pack: "1", calls_per_pack: 10, recipient: evm });
  ck("upstream_url blocks custom-domain self-loop", pSelf.status === 400 && /point back/.test(pSelf.data.error), JSON.stringify(pSelf.data));
}

// 5. Global $1,000 cap catches missing token prices & over-cap quote USD values
{
  quoteUsdReply = null;
  const noPrice = await post("/api/pay", { token: "ZZZ", chain: "base", amount_out: "100", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol });
  ck("unpriced token with no quote USD is refused", noPrice.status === 400 && /USD value/.test(noPrice.data.error), JSON.stringify(noPrice.data));

  quoteUsdReply = "2500";
  const overCap = await post("/api/pay", { token: "ZZZ", chain: "base", amount_out: "100", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol });
  ck("unpriced token quoted over $1,000 is refused", overCap.status === 400 && /max per payment/.test(overCap.data.error), JSON.stringify(overCap.data));
}

// 6. /pay page includes clickable wallet_link QR button
{
  const html = await (await w.fetch(new Request(`${B}/pay?to=${evm}&token=USDC&chain=base&amount=5`), env, { waitUntil() {} })).text();
  ck("/pay page renders wallet_link QR button", html.includes("Open QR code &amp; wallet app") && html.includes("j.wallet_link"));
}

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
