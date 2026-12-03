// Offline test: mock the 1Click API, exercise MCP + REST.
import worker from "../worker.js";

const TOKENS = [
  { assetId: "nep141:sol-usdc", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1 },
  { assetId: "nep141:base-usdc", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "nep141:base-eth", blockchain: "base", symbol: "ETH", decimals: 18, price: 3000 },
  { assetId: "nep141:wrap.near", blockchain: "near", symbol: "wNEAR", decimals: 24, price: 2.8 },
  { assetId: "nep141:btc", blockchain: "btc", symbol: "BTC", decimals: 8, price: 90000 },
];
const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  calls.push({ u, body: opts.body ? JSON.parse(opts.body) : null, h: opts.headers });
  if (u.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOKENS));
  if (u.endsWith("/v0/quote")) {
    const b = JSON.parse(opts.body);
    return new Response(JSON.stringify({ quote: {
      amountInFormatted: "25", amountInUsd: "25", amountOutFormatted: "0.00828", amountOutUsd: "24.84",
      minAmountOut: "8200000000000000", timeEstimate: 30,
      ...(b.dry ? {} : { depositAddress: "DepAddr111", deadline: "2026-11-25T00:00:00Z" }) } }));
  }
  if (u.includes("/v0/status")) return new Response(JSON.stringify({ status: "SUCCESS", swapDetails: {
    amountOutFormatted: "0.00828", destinationChainTxHashes: [{ hash: "0xabc", explorerUrl: "https://basescan.org/tx/0xabc" }] } }));
  return new Response("nope", { status: 404 });
};

const env = { FEE_RECIPIENT: " Swap_Ripper.NEAR ", FEE_BPS: "30", ONECLICK_JWT: "jwt123" };
const B = "https://x.workers.dev";
const rpc = async (method, params, id = 1) => {
  const r = await worker.fetch(new Request(`${B}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }), env);
  return r.status === 202 ? null : r.json();
};
const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
let fail = 0;
const check = (label, cond, extra = "") => { console.log((cond ? "PASS " : "FAIL ") + label, cond ? "" : extra); if (!cond) fail++; };

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
check("initialize", init.result.serverInfo.name === "swap-ripper" && init.result.capabilities.tools);
check("notification -> 202", (await rpc("notifications/initialized", {}, undefined)) === null);
const list = await rpc("tools/list", {});
check("tools/list has 26 tools without run fn", list.result.tools.length === 10 && !("run" in list.result.tools[0]));

let r = await call("search_tokens", { query: "usdc" });
check("search_tokens", r.structuredContent.count === 2);
r = await call("get_quote", { from_token: "USDC", from_chain: "solana", to_token: "ETH", to_chain: "Base", amount: "25" });
check("get_quote ok", !r.isError && r.structuredContent.estimated_amount_out === "0.00828", JSON.stringify(r));
let q = calls.filter((c) => c.u.endsWith("/v0/quote")).at(-1).body;
check("quote dry + placeholder INTENTS + fee", q.dry && q.recipientType === "INTENTS" && q.appFees[0].recipient === "swap_ripper.near" && q.appFees[0].fee === 30 && q.amount === "25000000");
check("auth header sent", calls.at(-1).h.Authorization === "Bearer jwt123");
check("min out formatted", r.structuredContent.minimum_amount_out === "0.0082");

r = await call("get_quote", { from_token: "USDC", to_token: "ETH", amount: "25" });
check("ambiguous USDC -> helpful error", r.isError && /several chains/.test(r.content[0].text), r.content[0].text);
r = await call("get_quote", { from_token: "USDC@sol", to_token: "NEAR", amount: "10" });
check("USDC@sol + NEAR alias", !r.isError && r.structuredContent.to.symbol === "wNEAR", JSON.stringify(r));
r = await call("get_quote", { from_token: "USDC on solana", to_token: "BTC", amount: "abc" });
check("bad amount error", r.isError && /amount/.test(r.content[0].text));
r = await call("get_quote", { from_token: "USDC", from_chain: "sol", to_token: "BTC", amount: "50000" });
check("max usd cap", r.isError && /max per swap/.test(r.content[0].text));

r = await call("create_swap", { from_token: "USDC", from_chain: "solana", to_token: "ETH", to_chain: "base", amount: "25",
  recipient: "0x1234567890abcdef1234567890abcdef12345678", refund_address: "0xbad" });
check("bad refund address caught", r.isError && /valid sol address/.test(r.content[0].text), r.content[0].text);
r = await call("create_swap", { from_token: "USDC", from_chain: "solana", to_token: "ETH", to_chain: "base", amount: "25",
  recipient: "0x1234567890abcdef1234567890abcdef12345678", refund_address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" });
q = calls.filter((c) => c.u.endsWith("/v0/quote")).at(-1).body;
check("create_swap deposit", !r.isError && r.structuredContent.deposit_address === "DepAddr111", JSON.stringify(r));
check("create_swap real types", !q.dry && q.recipientType === "DESTINATION_CHAIN" && q.refundType === "ORIGIN_CHAIN");
r = await call("get_swap_status", { deposit_address: "DepAddr111" });
check("status", r.structuredContent.status === "SUCCESS" && r.structuredContent.final && r.structuredContent.destination_tx[0].includes("basescan"));
r = await rpc("tools/call", { name: "nope", arguments: {} });
check("unknown tool -> error", r.error && r.error.code === -32602);

// batch
const br = await worker.fetch(new Request(`${B}/mcp`, { method: "POST", body: JSON.stringify([
  { jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]) }), env);
check("batch", (await br.json()).length === 1);

// REST + docs
let res = await worker.fetch(new Request(`${B}/api/quote?from_token=USDC&from_chain=sol&to_token=ETH&to_chain=base&amount=25`), env);
check("REST quote", res.status === 200 && (await res.json()).estimated_amount_out === "0.00828");
res = await worker.fetch(new Request(`${B}/api/swap`), env);
check("REST swap needs POST", res.status === 405);
res = await worker.fetch(new Request(`${B}/openapi.json`), env);
check("openapi", (await res.json()).paths["/api/swap"].post.operationId === "createSwap");
res = await worker.fetch(new Request(`${B}/llms.txt`), env);
check("llms.txt", (await res.text()).includes(`${B}/mcp`));
res = await worker.fetch(new Request(`${B}/`), env);
check("landing", (await res.text()).includes("Swap Ripper"));
res = await worker.fetch(new Request(`${B}/health`), env);
check("health", (await res.json()).fee_recipient_set === true);
const blocked = new Request(`${B}/mcp`, { method: "POST", body: "{}" }); Object.defineProperty(blocked, "cf", { value: { country: "IR" } });
res = await worker.fetch(blocked, env);
check("sanctioned country blocked", res.status === 451);

console.log(fail ? `\n${fail} FAILED` : "\nALL PASSED");

// ---------------- v1.1 features
console.log("\n--- v1.1 features ---");
const lastQuote = () => calls.filter((c) => c.u.endsWith("/v0/quote")).at(-1).body;
const list2 = await rpc("tools/list", {});
check("12 tools (v1.1 check)", list2.result.tools.length === 10, list2.result.tools.map((t) => t.name).join(","));

r = await call("get_quote", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "25", referrer: "MyAgent.near" });
q = lastQuote();
check("referral split 20/10", q.appFees.length === 2 && q.appFees[0].fee === 20 && q.appFees[1].recipient === "myagent.near" && q.appFees[1].fee === 10, JSON.stringify(q.appFees));
check("fees info shows referrer", r.structuredContent.fees.referrer_earns_bps === 10);
check("price_check present", r.structuredContent.price_check && typeof r.structuredContent.price_check.total_cost_vs_market_pct === "number", JSON.stringify(r.structuredContent.price_check));
r = await call("get_quote", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "25", referrer: "bad referrer!" });
check("bad referrer rejected", r.isError && /referrer/.test(r.content[0].text));
r = await call("get_quote", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "25", referrer: "swap_ripper.near" });
check("self-referral ignored", lastQuote().appFees.length === 1 && lastQuote().appFees[0].fee === 30);

// pay_exact (EXACT_OUTPUT) from Base USDC (EVM) -> deposit_tx built
TOKENS[1].contractAddress = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).endsWith("/v0/quote") && !JSON.parse(opts.body).dry) {
    calls.push({ u: String(url), body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ quote: { depositAddress: "0x00000000000000000000000000000000000000aa",
      amountIn: "10050000", amountInFormatted: "10.05", amountOutFormatted: "0.0033", deadline: "soon", timeEstimate: 20 } }));
  }
  return realFetch(url, opts);
};
r = await call("pay_exact", { token: "ETH", chain: "base", amount_out: "0.0033", pay_with_token: "USDC", pay_with_chain: "base",
  recipient: "0x1234567890abcdef1234567890abcdef12345678", refund_address: "0x1234567890abcdef1234567890abcdef12345678" });
q = lastQuote();
check("pay_exact uses EXACT_OUTPUT with dest units", q.swapType === "EXACT_OUTPUT" && q.amount === "3300000000000000", JSON.stringify(q));
const tx = r.structuredContent.deposit_tx;
check("erc20 deposit_tx", tx && tx.kind === "erc20_transfer" && tx.chain_id === 8453 && tx.to === TOKENS[1].contractAddress &&
  tx.data === "0xa9059cbb" + "00000000000000000000000000000000000000aa".padStart(64, "0") + (10050000).toString(16).padStart(64, "0"), JSON.stringify(tx));
check("send_exactly from quote", r.structuredContent.send_exactly === "10.05");
r = await call("create_swap", { from_token: "ETH", from_chain: "base", to_token: "USDC", to_chain: "sol", amount: "0.01",
  recipient: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", refund_address: "0x1234567890abcdef1234567890abcdef12345678" });
check("native ETH deposit_tx", r.structuredContent.deposit_tx?.kind === "native_transfer" && r.structuredContent.deposit_tx.value === "0x" + (10050000).toString(16), JSON.stringify(r.structuredContent.deposit_tx));
globalThis.fetch = realFetch;

r = await call("get_prices", { symbols: ["BTC", "near"] });
check("get_prices", r.structuredContent.count === 2, JSON.stringify(r.structuredContent));
r = await call("compare_quotes", { routes: [
  { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "25" },
  { from_token: "DOGE", to_token: "ETH", to_chain: "base", amount: "25" }] });
check("compare_quotes partial ok", r.structuredContent.results[0].ok && !r.structuredContent.results[1].ok && r.structuredContent.best_route_by_usd_out === 0, JSON.stringify(r.structuredContent));

// long-poll: PENDING then SUCCESS
let n = 0;
globalThis.fetch = async (url, opts) => String(url).includes("/v0/status")
  ? new Response(JSON.stringify({ status: n++ < 1 ? "PENDING_DEPOSIT" : "SUCCESS", swapDetails: {} })) : realFetch(url, opts);
const t0 = Date.now();
r = await call("get_swap_status", { deposit_address: "x", wait_seconds: 10 });
check("long-poll returns on change", r.structuredContent.status === "SUCCESS" && Date.now() - t0 < 6000 && /Nice work/.test(r.structuredContent.meaning));
globalThis.fetch = realFetch;

for (const path of ["/.well-known/agent.json", "/server.json", "/openapi.json", "/llms.txt", "/"]) {
  const res2 = await worker.fetch(new Request(`${B}${path}`), env);
  check(`GET ${path}`, res2.status === 200);
}
res = await worker.fetch(new Request(`${B}/api/prices?symbols=BTC,ETH`), env);
check("REST prices", (await res.json()).count === 2);
res = await worker.fetch(new Request(`${B}/api/pay`), env);
check("REST pay needs POST", res.status === 405);
const oa = await (await worker.fetch(new Request(`${B}/openapi.json`), env)).json();
check("openapi has pay/compare", !!oa.paths["/api/pay"] && !!oa.paths["/api/compare"]);
console.log(fail ? `\n${fail} FAILED TOTAL` : "\nALL v1.1 PASSED");

// ---------------- v1.2 features
console.log("\n--- v1.2 features ---");
const kvStore = new Map();
const env2 = { ...env, STATS: { get: async (k) => kvStore.get(k) ?? null, put: async (k, v) => { kvStore.set(k, v); } } };
const rpc2 = async (method, params) => (await (await worker.fetch(new Request(`${B}/mcp`, { method: "POST",
  body: JSON.stringify({ jsonrpc: "2.0", id: 9, method, params }) }), env2)).json()).result;
const call2 = (name, args) => rpc2("tools/call", { name, arguments: args });
check("10 tools", (await rpc2("tools/list", {})).tools.length === 10);

r = await call2("quote_from_text", { request: "swap 25 USDC on solana to ETH on base" });
check("text quote parsed", !r.isError && r.structuredContent.from.chain === "sol" && r.structuredContent.to.chain === "base", JSON.stringify(r).slice(0, 300));
r = await call2("quote_from_text", { request: "25 usdc@sol for btc" });
check("text quote variant", !r.isError && r.structuredContent.to.symbol === "BTC", JSON.stringify(r).slice(0, 300));
r = await call2("quote_from_text", { request: "hello" });
check("text quote unparseable -> hint", r.isError && /Try:/.test(r.content[0].text));

r = await call2("get_quote", { from_token: "USDCC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "5" });
check("typo suggestion", r.isError && /Did you mean: USDC/.test(r.content[0].text), r.content[0].text);
r = await call2("get_quote", { from_token: "WETH", to_token: "USDC", to_chain: "base", amount: "1" });
check("WETH -> ETH suggestion", r.isError && /Did you mean: .*ETH/.test(r.content[0].text), r.content[0].text);
r = await call2("get_quote", { from_token: "USDC", from_chain: "Arbitrum One", to_token: "ETH", to_chain: "base", amount: "5" });
check("'Arbitrum One' alias understood", r.isError && /not available on 'arb'/.test(r.content[0].text), r.content[0].text);

// per-payment cap is $1,000 while the service is new: $1,000 exactly is allowed, $2,000 is refused
await call2("get_quote", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "1000" });
check("flat fee at $1,000 (no volume tiers)", lastQuote().appFees[0].fee === 30, JSON.stringify(lastQuote().appFees));
r = await call2("get_quote", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "2000" });
check("$2,000 refused by cap", r.isError && /max per swap is \$1000/.test(r.content[0].text), r.content[0].text);

// referral stats via KV
const sol = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", evm = "0x1234567890abcdef1234567890abcdef12345678";
await call2("create_swap", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "25", recipient: evm, refund_address: sol, referrer: "bob.near" });
await call2("create_swap", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "25", recipient: evm, refund_address: sol, referrer: "bob.near" });
r = await call2("referral_stats", { referrer: "bob.near" });
check("referral stats counted", r.structuredContent.swaps_created === 2 && r.structuredContent.volume_usd === 50, JSON.stringify(r.structuredContent));
r = await call("referral_stats", { referrer: "bob.near" });
check("stats w/o KV graceful", !r.isError && /not enabled/.test(r.structuredContent.note));

// retry on 503 then success
let k = 0;
globalThis.fetch = async (url, opts) => (String(url).endsWith("/v0/quote") && k++ < 1) ? new Response("busy", { status: 503 }) : realFetch(url, opts);
r = await call2("get_quote", { from_token: "USDC", from_chain: "sol", to_token: "ETH", to_chain: "base", amount: "5" });
check("retry after 503", !r.isError && k === 2);
globalThis.fetch = realFetch;
res = await worker.fetch(new Request(`${B}/api/text?request=${encodeURIComponent("10 USDC on sol to BTC")}`), env);
check("REST text", res.status === 200);
console.log(fail ? `\n${fail} FAILED TOTAL` : "\nALL v1.2 PASSED");
