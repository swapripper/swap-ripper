// Every tool on every MCP route carries all four MCP hints as booleans.
import w from "../worker.js";
const K=["readOnlyHint","destructiveHint","idempotentHint","openWorldHint"];
let fail=0;
for (const p of ["/mcp","/mcp/full","/mcp/lite","/mcp/r/test.near/full"]) {
  const r=await w.fetch(new Request("https://x.dev"+p,{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}),{},{waitUntil(){}});
  const tools=(await r.json()).result.tools;
  const bad=tools.filter(t=>K.some(k=>typeof (t.annotations||{})[k]!=="boolean"));
  const ro=tools.filter(t=>t.annotations.readOnlyHint&&t.annotations.destructiveHint);
  if(bad.length||ro.length){fail++;console.log("FAIL",p,bad.map(t=>t.name),ro.map(t=>t.name));}
  else console.log("ok",p,tools.length,"tools, all 4 hints");
}
process.exit(fail?1:0);
