// Funnel & discovery upgrade tests:
// - exact_output=true support on /api/quote & get_quote (1Click + Relay /quote/v3, best_price_check, fast_option, $1k cap)
// - Default /api/quote keeps EXACT_INPUT unchanged
// - MCP starter prompts (capabilities.prompts, prompts/list, prompts/get, prototype-safe + required-arg validation)
// - A2A agent.json skill examples
// - Homepage / -> /pay bridge, copyable first prompts, and /pay zero-wallet preview buttons (with node --check)
// - README.md and SKILL.md canonical https://swapripper.com URLs and Cursor/VS Code install links
import w from "../worker.js";
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
  { assetId: "eth-base", blockchain: "base", symbol: "ETH", decimals: 18, price: 3000 },
];
const feeTo = "0x2222222222222222222222222222222222222222";
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", RELAY_API_KEY: "relay-test-key", RELAY_FEE_TO: feeTo };
const B = "https://swapripper.com";

const calls = [];
globalThis.fetch = async (u, init = {}) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url, body });
  if (url.includes("/v0/quote")) {
    if (body.swapType === "EXACT_OUTPUT") {
      return new Response(JSON.stringify({
        quote: {
          amountIn: "50250000", amountInFormatted: "0.05025", amountInUsd: "10.05",
          amountOut: "10000000", amountOutFormatted: "10", amountOutUsd: "10",
          minAmountOut: "10000000", timeEstimate: 18,
        },
      }));
    }
    return new Response(JSON.stringify({
      quote: {
        amountIn: "1000000000", amountInFormatted: "1", amountInUsd: "200",
        amountOut: "199200000", amountOutFormatted: "199.2", amountOutUsd: "199.2",
        minAmountOut: "197200000", timeEstimate: 15,
      },
    }));
  }
  if (url.includes("api.relay.link/quote/v3")) {
    if (body.tradeType === "EXACT_OUTPUT") {
      return new Response(JSON.stringify({
        details: {
          currencyIn: { amount: "50500000", amountFormatted: "0.0505", amountUsd: "10.10" },
          currencyOut: { amount: "10000000", amountFormatted: "10", amountUsd: "10" },
          timeEstimate: 2,
        },
      }));
    }
    return new Response(JSON.stringify({
      details: {
        currencyIn: { amount: "1000000000", amountFormatted: "1", amountInUsd: "200" },
        currencyOut: { amount: "199000000", amountFormatted: "199", amountUsd: "199" },
        timeEstimate: 2,
      },
    }));
  }
  return new Response("{}", { status: 500 });
};

let fail = 0, ipN = 1;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = async (p, b) => {
  const r = await w.fetch(new Request(B + p, b !== undefined
    ? { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100." + (ipN++) }, body: JSON.stringify(b) }
    : { headers: { "cf-connecting-ip": "198.51.100." + (ipN++) } }), env, { waitUntil() {} });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  return { s: r.status, j, t };
};
const rpc = (method, params = {}, id = 1) => req("/mcp", { jsonrpc: "2.0", id, method, params });

// 1. exact_output=true quote support
calls.length = 0;
const qo = await req("/api/quote?from_token=SOL&from_chain=sol&to_token=USDC&to_chain=base&amount=10&exact_output=true");
const ocCall = calls.find((c) => c.url.includes("/v0/quote"));
const rlCall = calls.find((c) => c.url.includes("api.relay.link/quote/v3"));
ck("exact_output quote returns 200 and exact_output:true", qo.s === 200 && qo.j.exact_output === true && qo.j.amount_in === "0.05025" && qo.j.estimated_amount_out === "10", JSON.stringify(qo.j));
ck("exact_output sends EXACT_OUTPUT + dst units to 1Click", ocCall?.body?.swapType === "EXACT_OUTPUT" && ocCall?.body?.amount === "10000000", JSON.stringify(ocCall?.body));
ck("exact_output sends EXACT_OUTPUT + dst units to Relay /quote/v3", rlCall?.body?.tradeType === "EXACT_OUTPUT" && rlCall?.body?.amount === "10000000", JSON.stringify(rlCall?.body));
ck("exact_output best_price_check compares required input", qo.j.best_price_check?.checked === true && qo.j.best_price_check?.you_pay_here === 0.05025 && qo.j.best_price_check?.relay_direct_costs === 0.0505 && qo.j.best_price_check?.verdict === "best_price", JSON.stringify(qo.j.best_price_check));
ck("exact_output fast_option reports estimated_amount_in", typeof qo.j.fast_option?.estimated_amount_in === "number" && qo.j.fast_option.estimated_amount_in > 0.0505 && qo.j.fast_option.estimated_seconds === 2, JSON.stringify(qo.j.fast_option));

const qCap = await req("/api/quote?from_token=SOL&from_chain=sol&to_token=USDC&to_chain=base&amount=1500&exact_output=true");
ck("exact_output enforces $1,000 cap on destination token", qCap.s === 400 && /max per swap is \$1000/.test(qCap.j.error), JSON.stringify(qCap.j));

// Default /api/quote stays EXACT_INPUT
calls.length = 0;
const qi = await req("/api/quote?from_token=SOL&from_chain=sol&to_token=USDC&to_chain=base&amount=1");
const ocIn = calls.find((c) => c.url.includes("/v0/quote"));
ck("default quote keeps EXACT_INPUT unchanged", qi.s === 200 && !("exact_output" in qi.j) && ocIn?.body?.swapType === "EXACT_INPUT" && qi.j.best_price_check?.you_get_here === 199.2 && typeof qi.j.fast_option?.estimated_amount_out === "number", JSON.stringify(qi.j));

// OpenAPI documents exact_output
const oa = await req("/openapi.json");
ck("openapi documents exact_output query param on /api/quote", oa.j?.paths?.["/api/quote"]?.get?.parameters?.some((p) => p.name === "exact_output"));

// 2. MCP starter prompts
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t50", version: "1" } });
ck("initialize advertises capabilities.prompts", !!init.j?.result?.capabilities?.prompts, JSON.stringify(init.j?.result?.capabilities));

const pl = await rpc("prompts/list");
const pNames = (pl.j?.result?.prompts || []).map((p) => p.name).sort().join(",");
ck("prompts/list returns 3 starter prompts", pNames === "pay_bill,quote_swap,try_test_payment", pNames);

const pg1 = await rpc("prompts/get", { name: "quote_swap", arguments: { from_token: "USDC", from_chain: "solana", to_token: "ETH", to_chain: "base", amount: "25" } });
ck("prompts/get quote_swap renders message", pg1.j?.result?.messages?.[0]?.role === "user" && /25 USDC on solana to ETH on base/.test(pg1.j?.result?.messages?.[0]?.content?.text || ""), JSON.stringify(pg1.j));

const pg2 = await rpc("prompts/get", { name: "pay_bill", arguments: { request: "send 5 USDC to 0x1111111111111111111111111111111111111111 on base", test: "true" } });
ck("prompts/get pay_bill supports test=true", /test=true/.test(pg2.j?.result?.messages?.[0]?.content?.text || ""), JSON.stringify(pg2.j));

const pg3 = await rpc("prompts/get", { name: "try_test_payment" });
ck("prompts/get try_test_payment works with no args", /quantum_safe=true/.test(pg3.j?.result?.messages?.[0]?.content?.text || ""), JSON.stringify(pg3.j));

for (const bad of ["toString", "constructor", "nope"]) {
  const rb = await rpc("prompts/get", { name: bad });
  ck(`prompts/get rejects '${bad}' with -32602`, rb.j?.error?.code === -32602, JSON.stringify(rb.j));
}
const rm1 = await rpc("prompts/get", { name: "quote_swap", arguments: { from_token: "USDC", to_token: "ETH" } });
const rm2 = await rpc("prompts/get", { name: "pay_bill", arguments: {} });
ck("prompts/get rejects missing required args with -32602", rm1.j?.error?.code === -32602 && rm2.j?.error?.code === -32602, JSON.stringify([rm1.j, rm2.j]));

// 3. A2A agent card skill examples
const ac = await req("/.well-known/agent.json");
const skills = Object.fromEntries((ac.j?.skills || []).map((s) => [s.id, s]));
ck("agent.json includes examples arrays on core skills",
  ["pay", "get_quote", "create_payment_link", "buy_access", "create_spending_policy"].every((id) => Array.isArray(skills[id]?.examples) && skills[id].examples.length > 0),
  JSON.stringify(["pay", "get_quote"].map((id) => skills[id]?.examples)));

// 4. Homepage / and /pay inline scripts parse & contain expected funnel elements
const checkScript = (html, label) => {
  const js = html.split("<script>")[1].split("</script>")[0];
  const f = tmpdir().replace(/\\/g, "/") + `/${label}.js`;
  writeFileSync(f, js);
  try { execSync(`node --check "${f}"`); return true; } catch { return false; }
};
const home = await req("/");
ck("/ script parses cleanly", checkScript(home.t, "home-t50"));
ck("/ bridges demo read() to /pay and #connect and includes starter prompts",
  home.t.includes('Preview live price or pay this bill on /pay') &&
  home.t.includes('Connect your agent to fund this 402') &&
  home.t.includes('First prompts to try (free, no wallet needed)') &&
  home.t.includes('Quote swapping 25 USDC on Solana to ETH on Base using Swap Ripper'),
  "missing bridge or prompt text");

const payB = await req("/pay");
const payC = await req("/pay?to=0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045&token=USDC&chain=base&amount=5");
ck("/pay builder script parses cleanly", checkScript(payB.t, "pay-builder-t50"));
ck("/pay checkout script parses cleanly", checkScript(payC.t, "pay-checkout-t50"));
ck("/pay includes zero-wallet preview buttons calling exact_output=true quote",
  payB.t.includes('id="swprev"') && payB.t.includes('id="swquote"') &&
  payC.t.includes('id="prev"') && payC.t.includes('id="pquote"') &&
  payB.t.includes('exact_output: "true"') && payB.t.includes('"/api/quote?"'));

// 5. README.md and SKILL.md canonical URLs & install links
const readme = readFileSync(join(root, "README.md"), "utf8");
const skill = readFileSync(join(root, "SKILL.md"), "utf8");
const cfgJson = JSON.stringify({ type: "http", url: "https://swapripper.com/mcp" });
const wantCursor = "https://cursor.com/en/install-mcp?name=swap-ripper&config=" + encodeURIComponent(btoa(cfgJson));
const wantVscode = "https://insiders.vscode.dev/redirect/mcp/install?name=swap-ripper&config=" + encodeURIComponent(cfgJson);
ck("README.md uses canonical swapripper.com and valid install links",
  !readme.includes("swap-ripper.szydlow45.workers.dev") &&
  readme.includes("https://swapripper.com/mcp") &&
  readme.includes(wantCursor) &&
  readme.includes(wantVscode) &&
  readme.includes("<b>Swap / Pay</b>") &&
  !readme.includes("<b>Payment links</b>"));
ck("SKILL.md uses canonical swapripper.com and flat 0.20% fee",
  !skill.includes("swap-ripper.szydlow45.workers.dev") &&
  skill.includes("https://swapripper.com/mcp") &&
  !skill.includes("lower for large swaps"));

if (fail) process.exit(1);
console.log("ALL t50 FUNNEL & DISCOVERY TESTS PASSED");
