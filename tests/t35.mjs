// The instructions agents get on connect name the real reply fields (send_exactly, not amount_in)
// and explain approval-locked payments (payment_ref).
import w from "../worker.js";

globalThis.fetch = async () => new Response("[]");
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20" };
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const init = async (path) => {
  const r = await w.fetch(new Request("https://x.dev" + path, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "t35" } } }) }), env, { waitUntil() {} });
  return (await r.json()).result.instructions;
};
for (const path of ["/mcp", "/mcp/full"]) {
  const t = await init(path);
  ck(`${path}: tells agents to send send_exactly, not amount_in`, /send_exactly/.test(t) && !/amount_in to deposit_address|EXACTLY amount_in/.test(t), t.slice(0, 300));
  ck(`${path}: explains approval_required and payment_ref`, /approval_required/.test(t) && /payment_ref/.test(t));
}
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
