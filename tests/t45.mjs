// Tests for the Phone Agent Remote Control on /limits (#p=pol_...&k=adm_...):
// script parses, hash parsing, CSV formula-injection guard, remote view rendering,
// kill switch ON/OFF toggle, and safe wallet_link rendering.
import w from "../worker.js";
import { writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
globalThis.fetch = async (u) => (String(u).endsWith("/v0/tokens") ? new Response(JSON.stringify(TOK)) : new Response("{}", { status: 500 }));
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t45" };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (p, b) => { const r = await w.fetch(new Request(B + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

// 1. Fetch /limits and verify JS parses cleanly
const html = await (await w.fetch(new Request(B + "/limits"), env, { waitUntil() {} })).text();
const js = html.split("<script>")[1].split("</script>")[0];
const f = tmpdir().replace(/\\/g, "/") + "/limits-remote.js"; writeFileSync(f, js);
let parses = true; try { execSync(`node --check "${f}"`); } catch { parses = false; }
ck("/limits remote control script parses cleanly", parses);
ck("admin_key is never placed in a query string", !/URLSearchParams\(\{[^}]*admin_key/.test(html) && html.includes("limits#p="));

// 2. Create real policy with a direct payment + a pending approval
const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5, label: "Night Bot" });
await post(`/api/p/${pol.data.policy_id}/payany`, { request: `send 4 USDC to ${evm} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });
await post(`/api/p/${pol.data.policy_id}/pay`, { token: "USDC", chain: "base", amount_out: "20", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true });

// 3. Run the actual /limits script in a lightweight DOM harness with hash set
const makeEl = (id) => {
  const cls = new Set(id === "rcard" ? ["card", "hide"] : []);
  return {
    id, value: "", innerHTML: "", textContent: "", className: "", disabled: false, onclick: null,
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
    appendChild() {},
  };
};
const ids = ["rcard", "rtitle", "rsub", "rbadge", "rbody", "rref", "rcopy", "rcsv", "rnew", "setup", "ntfy", "mk", "st", "off", "on", "sid", "sak", "sout", "out", "rtog"];
const els = Object.fromEntries(ids.map((id) => [id, makeEl(id)]));
const doc = {
  hidden: false, title: "",
  getElementById: (id) => els[id] || (els[id] = makeEl(id)),
  createElement: () => makeEl("tmp"),
};
const listeners = {};
const win = { addEventListener: (k, fn) => { listeners[k] = fn; } };
const loc = { origin: B, hash: `#p=${pol.data.policy_id}&k=${pol.data.admin_key}` };
const hist = { replaceState: (_a, _b, u) => { if (!u.includes("#")) loc.hash = ""; } };
const fetchApi = async (p, init) => w.fetch(new Request(B + p, init), env, { waitUntil() {} });
let cleared = false;
const setI = () => 123, clearI = () => { cleared = true; };

const runner = new Function("document", "window", "location", "history", "fetch", "setInterval", "clearInterval", "navigator", "crypto", "Blob", "URL",
  js + "\nreturn { parseHash, makeCsv, renderRemote, loadRemote, exitRemote };");
const api = runner(doc, win, loc, hist, fetchApi, setI, clearI, { clipboard: { writeText: async () => {} } }, globalThis.crypto, Blob, URL);
await new Promise((r) => setTimeout(r, 50));

ck("parseHash accepts valid hash and rejects junk", !!api.parseHash(loc.hash) && api.parseHash("#p=bad&k=bad") === null && api.parseHash("#garbage") === null);
ck("remote control opens automatically from hash", !els.rcard.classList.contains("hide") && els.setup.classList.contains("hide"));
ck("remote control renders label, status ON, spend and pending approval",
  els.rtitle.textContent.includes("Night Bot") &&
  els.rbadge.textContent === "SPENDING ON" &&
  els.rbody.innerHTML.includes("$4") &&
  els.rbody.innerHTML.includes("Waiting for your approval (1)") &&
  /href="https:\/\/x\.dev\/w\/[^"]+"[^>]*>Review &amp; approve in wallet/.test(els.rbody.innerHTML),
  els.rbody.innerHTML.slice(0, 350));

// 4. Test Kill Switch OFF -> ON via the rendered #rtog button
await els.rtog.onclick({ target: els.rtog });
ck("kill switch pauses spending and updates badge + button",
  els.rbadge.textContent === "PAUSED" && els.rbody.innerHTML.includes("Resume spending"),
  `${els.rbadge.textContent} / ${els.rbody.innerHTML.slice(0, 120)}`);

await els.rtog.onclick({ target: els.rtog });
ck("resume switch re-enables spending",
  els.rbadge.textContent === "SPENDING ON" && els.rbody.innerHTML.includes("Pause spending (Kill Switch)"));

// 5. Malicious wallet_link must not render an anchor
api.renderRemote({
  policy_id: pol.data.policy_id, spent_today_usd: 0, left_today_usd: 100,
  limits: { label: "<b>x</b>", max_per_payment_usd: 50, max_per_day_usd: 100, enabled: true },
  log: [], pending_approvals: [{ at: "2026-12-02T00:00:00Z", usd: 10, receives: "10 USDC", wallet_link: "javascript:alert(1)" }],
});
ck("malicious javascript: wallet_link is never rendered as a link", !/javascript:/.test(els.rbody.innerHTML));

// 6. CSV export neutralizes formula injection and escapes quotes
const csv = api.makeCsv([{ at: "2026-12-02T01:02:03Z", usd: 5, send: '=CMD("x")', receive: "+1+1", recipient: "@evil", route: "direct", deposit_address: '-2+3' }]);
ck("CSV export neutralizes formula-injection prefixes and escapes quotes",
  csv.includes(`"'=CMD(""x"")","'+1+1","'@evil","direct","'-2+3"`), csv);

// 7. Clicking "Set up another agent" exits remote mode cleanly
els.rnew.onclick({ preventDefault() {} });
ck("exit remote mode hides rcard, shows setup, clears timer",
  els.rcard.classList.contains("hide") && !els.setup.classList.contains("hide") && cleared);

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
