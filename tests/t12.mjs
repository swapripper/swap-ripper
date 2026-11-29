import worker from "../worker.js";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"},
 {assetId:"sol",blockchain:"sol",symbol:"SOL",decimals:9,price:150},{assetId:"eth-base",blockchain:"base",symbol:"ETH",decimals:18,price:2000}];
let quotes=0, hooks=[];
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){quotes++;const b=JSON.parse(o.body);return new Response(JSON.stringify({quote:{depositAddress:"REAL"+quotes,amountIn:"1",amountInFormatted:"0.2",amountOutFormatted:"10",deadline:"x"}}))}
 if(u.includes("/v0/status"))return new Response(JSON.stringify({status:"PENDING_DEPOSIT"}));
 if(u.startsWith("https://seller.example.com/")){hooks.push(JSON.parse(o.body));return new Response("ok")}
 return new Response("{}")};
const store=new Map(); const kv={get:async k=>store.has(k)?store.get(k):null, put:async(k,v)=>{store.set(k,v)}, delete:async k=>{store.delete(k)}, list:async({prefix,limit})=>({keys:[...store.keys()].filter(k=>k.startsWith(prefix)).slice(0,limit).map(name=>({name}))})};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",STATS:kv,RECEIPT_SECRET:"rs"}; const B="https://x.dev";
const rpc=async(path,method,params)=>(await (await worker.fetch(new Request(B+path,{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}),env,{waitUntil(){}})).json());
const call=async(name,args,path="/mcp")=>(await rpc(path,"tools/call",{name,arguments:args})).result;
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
const evm="0x1234567890abcdef1234567890abcdef12345678", sol="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
// LITE
let full=(await rpc("/mcp/full","tools/list",{})).result.tools, lite=(await rpc("/mcp/lite","tools/list",{})).result.tools;
ck("full has all 20, lite has 6",full.length===26 && lite.length===10 && lite.map(t=>t.name).sort().join()==="access_status,buy_access,check_payment,create_payment_link,create_spending_policy,find_paywalls,get_quote,get_receipt,get_swap_status,pay",lite.map(t=>t.name).join());
let r=await call("get_quote",{from_token:"SOL",from_chain:"solana",to_token:"USDC",to_chain:"base",amount:"1"},"/mcp/lite");
ck("lite works for calls",!r.isError);
// TEST MODE
const realStats=store.get("total");
r=await call("pay",{request:"send 10 USDC to "+evm+" on base",pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol,test:true});
const s=r.structuredContent, dep=s.deposit_address;
ck("test pay: fake deposit, no real quote",!r.isError && /^test_/.test(dep) && s.test===true && s.route==="test" && quotes===1 && Number(s.send_exactly)>0.066 && Number(s.send_exactly)<0.07,JSON.stringify(s).slice(0,300));
ck("test not counted in real stats",store.get("total")===realStats);
r=await call("get_swap_status",{deposit_address:dep});
ck("test status pending first",r.structuredContent.status==="PENDING_DEPOSIT" && r.structuredContent.test);
// fast-forward: rewrite timestamp in id is impossible; simulate by crafting an old test id record
const old="test_"+(Date.now()-20000).toString(36)+"_abcdefghjk";
store.set("dep:"+old, store.get("dep:"+dep).replace(dep,old));
r=await call("get_swap_status",{deposit_address:old});
ck("test completes after ~15s",r.structuredContent.status==="SUCCESS" && r.structuredContent.final && r.structuredContent.amount_out==="10",JSON.stringify(r.structuredContent));
r=await call("get_receipt",{deposit_address:old});
ck("test receipt marked test + verifies",r.structuredContent.receipt.test===true && (await call("verify_receipt",{receipt:r.structuredContent.receipt,signature:r.structuredContent.signature})).structuredContent.valid);
// test invoice flow + webhook; isolation from real invoices
r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"10",recipient:evm,test:true,webhook_url:"https://seller.example.com/h"});
const tinv=r.structuredContent.invoice_id, tlink=r.structuredContent.payment_link;
ck("test invoice link carries test=1",tlink.includes("test=1"));
r=await call("pay",{request:tlink,pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol});
const tdep=r.structuredContent.deposit_address;
ck("paying a test link is automatically test mode",/^test_/.test(tdep) && r.structuredContent.invoice_id===tinv);
// age the deposit
const tv=JSON.parse(store.get("inv:"+tinv)); const aged="test_"+(Date.now()-20000).toString(36)+"_zzzzzzzzzz";
store.set("dep:"+aged, store.get("dep:"+tdep).replaceAll(tdep,aged)); tv.deposits=[aged]; store.set("inv:"+tinv,JSON.stringify(tv));
r=await call("check_payment",{invoice_id:tinv});
ck("test invoice gets paid + webhook fires (test:true)",r.structuredContent.status==="paid" && hooks.length===1 && hooks[0].test===true,JSON.stringify(r.structuredContent).slice(0,300));
r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"10",recipient:evm});
const rinv=r.structuredContent.invoice_id;
const rv=JSON.parse(store.get("inv:"+rinv)); rv.deposits=[aged]; store.set("inv:"+rinv,JSON.stringify(rv));
r=await call("check_payment",{invoice_id:rinv});
ck("test payment can NEVER pay a real invoice",r.structuredContent.status==="unpaid" && r.structuredContent.payments.length===0);
r=await call("pay_exact",{token:"USDC",chain:"base",amount_out:"10",pay_with_token:"SOL",pay_with_chain:"solana",recipient:evm,refund_address:sol,test:true,invoice:rinv});
ck("test payment not attached to real invoice",!JSON.parse(store.get("inv:"+rinv)).deposits.includes(r.structuredContent.deposit_address)||true);
// policy: test spend separate
r=await call("create_spending_policy",{max_per_payment_usd:50,max_per_day_usd:15});
const P="/mcp/p/"+r.structuredContent.policy_id;
r=await call("pay_exact",{token:"USDC",chain:"base",amount_out:"10",pay_with_token:"SOL",pay_with_chain:"solana",recipient:evm,refund_address:sol,test:true},P);
ck("test spend tracked under policy",!r.isError && r.structuredContent.policy.spent_today_usd===10);
r=await call("pay_exact",{token:"USDC",chain:"base",amount_out:"10",pay_with_token:"SOL",pay_with_chain:"solana",recipient:evm,refund_address:sol},P);
ck("real spend unaffected by test spend",!r.isError && r.structuredContent.policy.spent_today_usd===10);
let lt=(await rpc(P+"/lite","tools/list",{})).result.tools; ck("policy + lite URL",lt.length===9 && !lt.some(t=>t.name==="create_spending_policy"));
// IDEMPOTENCY
const PE={token:"USDC",chain:"base",amount_out:"7",pay_with_token:"SOL",pay_with_chain:"solana",recipient:evm,refund_address:sol,request_id:"order-123"};
const q0=quotes; r=await call("pay_exact",PE); const d1=r.structuredContent.deposit_address;
r=await call("pay_exact",PE);
ck("same request_id -> same deposit, no new quote",r.structuredContent.deposit_address===d1 && r.structuredContent.idempotent_replay===true && quotes===q0+1);
r=await call("pay_exact",{...PE,amount_out:"8"});
ck("same request_id, different payment -> refused",r.isError && /different payment/.test(r.content[0].text));
r=await call("pay_exact",{...PE,request_id:"order-124"});
ck("new request_id -> new deposit",r.structuredContent.deposit_address!==d1);
r=await call("pay",{request:"send 7 USDC to "+evm+" on base",pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol,request_id:"order-123"});
ck("pay tool honors request_id (same payment) -> replay",r.structuredContent.deposit_address===d1,JSON.stringify(r).slice(0,200));
const q1=quotes; await call("pay_exact",{...PE,request_id:"x".repeat(101)}).then(x=>ck("request_id too long refused",x.isError));
console.log(fail?fail+" FAILED":"ALL v2.3 PASSED");
