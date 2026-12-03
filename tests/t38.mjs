// All-caps bech32 Bitcoin addresses (as in QR codes) are accepted and normalized to lowercase.
import w from "../worker.js";
const TOK = [{ assetId: "btc-btc", blockchain: "btc", symbol: "BTC", decimals: 8, price: 60000 },
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }];
globalThis.fetch = async (u) => (String(u).endsWith("/v0/tokens") ? new Response(JSON.stringify(TOK)) : new Response("{}", { status: 500 }));
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20" };
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const get = async (p) => { const r = await w.fetch(new Request("https://x.dev" + p), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const up = "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4";
const r = await get(`/api/link?token=BTC&chain=btc&recipient=${up}`);
ck("all-caps bc1 address accepted and lowercased", r.status === 200 && r.data.payment_link.includes(up.toLowerCase()), JSON.stringify(r.data).slice(0, 200));
const bad = await get(`/api/link?token=BTC&chain=btc&recipient=BC1Q!!`);
ck("garbage still refused", bad.status === 400);
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
