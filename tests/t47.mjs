// Relay /quote/v3 migration tests:
// - Both get_quote (relayDirectOut) and fast swaps (fastSwap) call /quote/v3 (never /quote/v2)
// - Both send the x-api-key header when RELAY_API_KEY is configured
// - fastSwap handles v3 structured depositAddress object ({ address, type }) as well as plain strings
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "eth-base", blockchain: "base", symbol: "ETH", decimals: 18, price: 3000 },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
];
const evm = "0x1111111111111111111111111111111111111111";
const feeTo = "0x2222222222222222222222222222222222222222";
const depAddr = "0x3333333333333333333333333333333333333333";

const calls = [];
let depShape = "v3-object";

globalThis.fetch = async (u, init = {}) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.includes("/v0/quote")) {
    return new Response(JSON.stringify({
      quote: {
        depositAddress: "0x" + "aa".repeat(20),
        amountIn: "10000000", amountInFormatted: "10", amountInUsd: "10",
        amountOutFormatted: "0.0033", amountOutUsd: "9.90", minAmountOut: "3200000000000000",
        timeEstimate: 12,
      },
    }));
  }
  if (url.includes("api.relay.link")) {
    calls.push({ url, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    if (url.includes("/quote/v2")) return new Response(JSON.stringify({ message: "deprecated" }), { status: 404 });
    const depositAddress = depShape === "v3-object"
      ? { address: depAddr, type: "strict", depositor: null, depositTxHash: null, recoveryAddress: null }
      : depShape === "string"
        ? depAddr
        : null;
    const step = { id: "deposit", action: "Send funds to deposit address", kind: "deposit", ...(depositAddress ? { depositAddress } : {}) };
    return new Response(JSON.stringify({
      requestId: "req-v3-1",
      steps: [step],
      details: {
        currencyIn: { amount: "10000000", amountFormatted: "10", amountUsd: "10" },
        currencyOut: { amountFormatted: "0.00332", amountUsd: "9.96", minimumAmount: "3250000000000000" },
        timeEstimate: 2,
      },
    }));
  }
  return new Response("{}", { status: 500 });
};

let fail = 0, ipN = 1;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const env = { FEE_RECIPIENT: "fees.near", RELAY_API_KEY: "test-relay-key-123", RELAY_FEE_TO: feeTo };
const req = async (p, b) => {
  const r = await w.fetch(new Request("https://x.dev" + p, b !== undefined
    ? { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100." + (ipN++) }, body: JSON.stringify(b) }
    : { headers: { "cf-connecting-ip": "198.51.100." + (ipN++) } }), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
};

// 1. GET /api/quote hits Relay /quote/v3 with x-api-key
calls.length = 0;
const q = await req("/api/quote?from_token=USDC&from_chain=base&to_token=ETH&to_chain=base&amount=10");
ck("quote status 200", q.status === 200, JSON.stringify(q.body));
ck("quote checked Relay", q.body.best_price_check?.checked === true, JSON.stringify(q.body.best_price_check));
ck("quote called /quote/v3", calls.length === 1 && calls[0].url === "https://api.relay.link/quote/v3", JSON.stringify(calls));
ck("quote sent x-api-key", calls[0]?.headers?.["x-api-key"] === "test-relay-key-123", JSON.stringify(calls[0]?.headers));

// 2. POST /api/swap speed=fast parses v3 object depositAddress
calls.length = 0;
depShape = "v3-object";
const s1 = await req("/api/swap", {
  from_token: "USDC", from_chain: "base", to_token: "ETH", to_chain: "base",
  amount: "10", recipient: evm, refund_address: evm, speed: "fast",
});
ck("fastSwap v3 object status 200", s1.status === 200, JSON.stringify(s1.body));
ck("fastSwap called /quote/v3", calls.length === 1 && calls[0].url === "https://api.relay.link/quote/v3", JSON.stringify(calls));
ck("fastSwap sent x-api-key", calls[0]?.headers?.["x-api-key"] === "test-relay-key-123", JSON.stringify(calls[0]?.headers));
ck("fastSwap extracted address string from v3 object", s1.body.deposit_address === depAddr, JSON.stringify(s1.body.deposit_address));
ck("fastSwap deposit_tx populated with address", typeof s1.body.deposit_tx?.data === "string" && s1.body.deposit_tx.data.includes(depAddr.slice(2)), JSON.stringify(s1.body.deposit_tx));

// 3. POST /api/swap speed=fast also supports legacy string depositAddress
calls.length = 0;
depShape = "string";
const s2 = await req("/api/swap", {
  from_token: "USDC", from_chain: "base", to_token: "ETH", to_chain: "base",
  amount: "10", recipient: evm, refund_address: evm, speed: "fast",
});
ck("fastSwap string shape still works", s2.status === 200 && s2.body.deposit_address === depAddr, JSON.stringify(s2.body));

// 4. Missing depositAddress produces clean user error
depShape = "missing";
const s3 = await req("/api/swap", {
  from_token: "USDC", from_chain: "base", to_token: "ETH", to_chain: "base",
  amount: "10", recipient: evm, refund_address: evm, speed: "fast",
});
ck("fastSwap missing depositAddress errors cleanly", s3.status === 400 && /deposit address/i.test(JSON.stringify(s3.body)), JSON.stringify(s3.body));

if (fail) process.exit(1);
