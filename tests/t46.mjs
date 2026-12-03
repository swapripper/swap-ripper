// Phone remote polish: amounts show as cents (sub-cent only when under a cent), the kill switch explains what it
// doesn't stop, the key-privacy note is accurate, and the page script still parses.
import w from "../worker.js";
import { writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";

let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const html = await (await w.fetch(new Request("https://x.dev/limits"), {}, { waitUntil() {} })).text();
const js = html.split("<script>")[1].split("</script>")[0];
const f = tmpdir().replace(/\\/g, "/") + "/limits-remote.js"; writeFileSync(f, js);
let parses = true; try { execSync(`node --check "${f}"`); } catch { parses = false; }
ck("/limits script parses", parses);

const line = js.split("\n").find((l) => l.startsWith("const usd="));
const usd = new Function(line.replace(/^const usd=/, "return ").replace(/;$/, ""))();
ck("usd() shows cents", usd(22.986545) === "22.99" && usd(77.013455) === "77.01" && usd(100) === "100" && usd(0) === "0", [usd(22.986545), usd(77.013455), usd(100), usd(0)].join(" "));
ck("usd() keeps sub-cent amounts visible", usd(0.004) === "0.004" && usd(0.000123) === "0.000123", usd(0.004));
ck("remote view formats spend with usd()", /e\(usd\(j\.spent_today_usd\)\)/.test(js) && /e\(usd\(j\.left_today_usd\)\)/.test(js));
ck("kill switch says what it doesn't stop", html.includes("Payment instructions already issued can still be sent until they expire"));
ck("no false 'never sent to our server' claim", !/never sent to our server/.test(html) && html.includes("never appears in a web address our server sees or logs"));
ck("bottom buttons wrap on small screens", /id="rref" style="flex:1 1 30%"/.test(html) && /margin-top:14px;flex-wrap:wrap/.test(html));
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
