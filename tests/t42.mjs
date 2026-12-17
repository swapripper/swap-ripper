// Direct (no-swap) payments on a policy show up in the owner's spending log, and the /limits page
// shows payments waiting for approval with a working review link.
import w from "../worker.js";
import { writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
const TOK = [{ assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 }];
globalThis.fetch = async (u) => (String(u).endsWith("/v0/tokens") ? new Response(JSON.stringify(TOK)) : new Response("{}", { status: 500 }));
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t42" };
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (p, b) => { const r = await w.fetch(new Request("https://x.dev" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5 });
await post(`/api/p/${pol.data.policy_id}/payany`, { request: `send 3 USDC to ${evm} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });
await post(`/api/p/${pol.data.policy_id}/pay`, { token: "USDC", chain: "base", amount_out: "12", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true });
const own = await post("/api/policy", { policy_id: pol.data.policy_id, admin_key: pol.data.admin_key });
const direct = own.data.log.find((x) => x.route === "direct");
ck("direct payment is in the owner's spending log", direct && direct.usd === 3 && /3 USDC/.test(direct.send), JSON.stringify(own.data.log));
ck("spent total and log agree", own.data.spent_today_usd === 3, JSON.stringify(own.data));
ck("pending approval present for the page to show", own.data.pending_approvals.length === 1);

// the /limits page's script must parse, and its show() must render the pending approval link
const html = await (await w.fetch(new Request("https://x.dev/limits"), env, { waitUntil() {} })).text();
const js = html.split("<script>")[1].split("</script>")[0];
const f = tmpdir().replace(/\\/g, "/") + "/limits-page.js"; writeFileSync(f, js);
let parses = true; try { execSync(`node --check "${f}"`); } catch { parses = false; }
ck("/limits page script parses", parses);
const showSrc = js.slice(js.indexOf("const show=")).split("\n").slice(0, 6).join("\n");
const sout = { innerHTML: "" };
const document = { getElementById: (id) => (id === "sout" ? sout : { value: "" }) };
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const showExpr = showSrc.trim().replace(/^const show=/, "").replace(/;\s*$/, "");
const usdLine = js.split("\n").find((l) => l.startsWith("const usd=")) || "const usd=(n)=>String(n);";
const usd = new Function(usdLine.replace(/^const usd=/, "return ").replace(/;$/, ""))();
const when = (iso) => String(iso || "").slice(0, 16).replace("T", " ");
const nice = (t) => String(t ?? "");
new Function("document", "e", "usd", "when", "nice", "j", "return (" + showExpr + ")(j);")(document, e, usd, when, nice, own.data);
ck("/limits page renders the pending approval with a review link", /Waiting for your approval/.test(sout.innerHTML) && /href="https:\/\/x\.dev\/w\/[^"]+"[^>]*>Review &amp; approve/.test(sout.innerHTML), sout.innerHTML.slice(0, 300));
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
