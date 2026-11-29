import worker from "../worker.js";
import { createHmac } from "node:crypto";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"},{assetId:"sol",blockchain:"sol",symbol:"SOL",decimals:9,price:150}];
let dn=0, statusOf={}, hooks=[], hookStatus=200;
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){const b=JSON.parse(o.body);dn++;return new Response(JSON.stringify({quote:{depositAddress:"D"+dn,amountIn:"1",amountInFormatted:"0.2",amountOutFormatted:String(Number(b.amount)/1e6),deadline:"x"}}))}
 if(u.includes("/v0/status")){const d=new URL(u).searchParams.get("depositAddress");const st=statusOf[d]||"PENDING_DEPOSIT";return new Response(JSON.stringify({status:st,swapDetails:st==="SUCCESS"?{amountOutFormatted:"30",destinationChainTxHashes:[{hash:"0xout"}]}:{}}))}
 if(u.startsWith("https://seller.example.com/")){hooks.push({url:u,headers:o.headers,body:o.body});return new Response("ok",{status:hookStatus})}
 return new Response("{}")};
const store=new Map(); const kv={get:async k=>store.has(k)?store.get(k):null, put:async(k,v)=>{store.set(k,v)}, delete:async k=>{store.delete(k)}, list:async({prefix,limit})=>({keys:[...store.keys()].filter(k=>k.startsWith(prefix)).slice(0,limit).map(name=>({name}))})};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",STATS:kv,RECEIPT_SECRET:"rs"}; const B="https://x.dev";
const call=async(name,args)=>(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,{waitUntil(){}})).json()).result;
const cron=async()=>{const ps=[]; await worker.scheduled({},env,{waitUntil:(p)=>ps.push(p)}); await Promise.all(ps);};
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
const seller="0x1234567890abcdef1234567890abcdef12345678", sol="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
let r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"30",recipient:seller,webhook_url:"http://seller.example.com/hook"});
ck("http webhook rejected",r.isError && /https/.test(r.content[0].text));
r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"30",recipient:seller,webhook_url:"https://127.0.0.1/hook"});
ck("IP webhook rejected",r.isError);
r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"30",recipient:seller,webhook_url:"https://seller.example.com/hook"});
const inv=r.structuredContent.invoice_id, link=r.structuredContent.payment_link, sec=r.structuredContent.webhook.secret;
ck("webhook registered",/^whsec_/.test(sec) && store.has("hook:"+inv));
await cron(); ck("cron: unpaid -> no hook",hooks.length===0);
r=await call("pay",{request:link,pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol}); const dep=r.structuredContent.deposit_address;
statusOf[dep]="SUCCESS"; hookStatus=500;
await cron();
ck("cron: paid -> hook attempted",hooks.length===1);
let v=JSON.parse(store.get("inv:"+inv));
ck("failed hook keeps retrying",!v.notified_at && store.has("hook:"+inv) && v.webhook_attempts===1);
hookStatus=200; await cron();
const h=hooks[1]; const body=JSON.parse(h.body);
ck("hook delivered",hooks.length===2 && body.event==="invoice.paid" && body.invoice_id===inv && body.payment.deposit_address===dep && body.receipt && body.receipt.received_amount==="30");
const expect="sha256="+createHmac("sha256",sec).update(h.body).digest("hex");
ck("signature verifies with secret",h.headers["X-SwapRipper-Signature"]===expect);
v=JSON.parse(store.get("inv:"+inv));
ck("marked notified, removed from sweep",!!v.notified_at && !store.has("hook:"+inv));
await cron(); r=await call("check_payment",{invoice_id:inv});
ck("no duplicate notifications",hooks.length===2 && r.structuredContent.webhook.notified_at);
r=await call("verify_receipt",{receipt:body.receipt,signature:body.receipt_signature});
ck("receipt in webhook verifies",r.structuredContent.valid===true);
// webhook secret not leaked by check_payment
r=await call("check_payment",{invoice_id:inv});
ck("secret never exposed in check_payment",!JSON.stringify(r).includes(sec));
// gives up after 12
const r2=await call("create_payment_link",{token:"USDC",chain:"base",amount:"30",recipient:seller,webhook_url:"https://seller.example.com/h2"});
const inv2=r2.structuredContent.invoice_id; const p2=await call("pay",{request:r2.structuredContent.payment_link,pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol});
statusOf[p2.structuredContent.deposit_address]="SUCCESS"; hookStatus=500;
for(let i=0;i<13;i++) await cron();
v=JSON.parse(store.get("inv:"+inv2));
ck("gives up after 12 attempts",v.webhook_attempts===12 && v.webhook_gave_up && !store.has("hook:"+inv2));
console.log(fail?fail+" FAILED":"ALL v2.2 PASSED");
