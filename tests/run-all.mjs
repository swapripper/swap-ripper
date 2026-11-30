// Runs every tests/*.mjs file in its own Node process and fails if any of them fails.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".mjs") && f !== "run-all.mjs")
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const failed = [];
for (const f of files) {
  const r = spawnSync(process.execPath, [join(dir, f)], { encoding: "utf8" });
  const out = (r.stdout || "") + (r.stderr || "");
  const bad = r.status !== 0 || /^FAIL /m.test(out);
  console.log(`${bad ? "FAIL" : "ok  "} ${f}`);
  if (bad) {
    failed.push(f);
    console.log(out.split("\n").filter((l) => /FAIL|Error/.test(l)).slice(0, 10).map((l) => "     " + l).join("\n"));
  }
}
console.log(`\n${files.length - failed.length}/${files.length} test files passed`);
process.exit(failed.length ? 1 : 0);
