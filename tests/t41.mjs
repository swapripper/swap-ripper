// Fuzz guard: when NEAR Intents / Relay return partial, odd or failing quotes and statuses, Swap Ripper never
// crashes and never hands an agent a payment with a missing or malformed amount.
import w from "../worker.js";
const TOK = [{ assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 }];
const quotes = [
  {}, { quote: {} }, { quote: null }, { quote: { depositAddress: "0x" + "ab".repeat(20) } },
  { quote: { depositAddress: "0x" + "ab".repeat(20), amountInFormatted: "abc", amountOutFormatted: null, amountInUsd: "NaN" } },
  { quote: { depositAddress: "0x" + "ab".repeat(20), amountIn: "-5", amountInFormatted: "-5", amountOutFormatted: "1e400", amountInUsd: 1e30 } },
  { quote: { depositAddress: "0x" + "ab".repeat(20), amountIn: "10050000", amountInFormatted: "10.05", amountOutFormatted: "10", amountInUsd: "10.05", amountOutUsd: "10", deadline: "not-a-date" } },
];
const statuses = [{}, { status: "WEIRD" }, { status: "SUCCESS", swapDetails: null }, { status: "SUCCESS", swapDetails: { originChainTxHashes: "x" } }];
let qi = 0, si = 0, relayMode = 0;
globalThis.fetch = async (u, o = {}) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.includes("/v0/quote")) return new Response(JSON.stringify(quotes[qi]));
  if (url.includes("/v0/status")) return new Response(JSON.stringify(statuses[si]));
  if (url.includes("relay")) return relayMode ? new Response(JSON.stringify({ steps: [{}], details: {} })) : new Response("bad", { status: 502 });
  return new Response("{}", { status: 500 });
};
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "fuzz3", RELAY_API_KEY: "k", RELAY_FEE_TO: "0x" + "cd".repeat(20) };
const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(" "));
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
let n = 0, bad = 0, okWithJunk = 0;
const post = async (p, b) => { n++; const r = await w.fetch(new Request("https://x.dev" + p, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.18.0." + (n % 250) }, body: JSON.stringify(b) }), env, { waitUntil() {} }); const j = await r.json(); if (r.status >= 500) { bad++; orig(`${r.status} ${p} q${qi} r${relayMode}: ${JSON.stringify(j).slice(0, 120)}`); } return { s: r.status, j }; };
for (relayMode of [0, 1]) for (qi = 0; qi < quotes.length; qi++) {
  for (const [p, b] of [["/api/pay", { token: "USDC", chain: "base", amount_out: "10", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol }],
    ["/api/swap", { from_token: "USDC", from_chain: "sol", to_token: "USDC", to_chain: "base", amount: "10", recipient: evm, refund_address: sol }],
    ["/api/quote", { from_token: "USDC", from_chain: "sol", to_token: "USDC", to_chain: "base", amount: "10" }]]) {
    const r = await post(p, b);
    // a 200 must never hand out a payment that is missing what an agent needs to pay it
    if (r.s === 200 && p !== "/api/quote" && (!r.j.deposit_address || !r.j.send_exactly || String(r.j.send_exactly).startsWith("-") || r.j.send_exactly === "abc")) { okWithJunk++; orig(`200 with junk payment ${p} q${qi} r${relayMode}: ${JSON.stringify(r.j).slice(0, 160)}`); }
  }
}
qi = 6; relayMode = 0;
const made = await post("/api/pay", { token: "USDC", chain: "base", amount_out: "10", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol });
for (si = 0; si < statuses.length; si++) {
  const st = await post("/api/status", { deposit_address: made.j.deposit_address });
  const rc = await post("/api/receipt", { deposit_address: made.j.deposit_address });
}
const errs = logs.filter((l) => /error/.test(l));
orig(`${n} requests, ${bad} server errors, ${okWithJunk} junk payments accepted, ${errs.length} logged internal errors`);
process.exit(bad || okWithJunk || errs.length ? 1 : 0);
