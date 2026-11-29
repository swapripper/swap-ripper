import worker from "../worker.js";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"},
 {assetId:"sol",blockchain:"sol",symbol:"SOL",decimals:9,price:150},{assetId:"eth-base",blockchain:"base",symbol:"ETH",decimals:18,price:2000}];
let depN=0, statusOf={};
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){const b=JSON.parse(o.body); depN++; return new Response(JSON.stringify({quote:{depositAddress:"DEP"+depN,amountIn:"1",amountInFormatted:"0.34",amountOutFormatted:b.swapType==="EXACT_OUTPUT"?String(Number(b.amount)/1e6):"0.01",deadline:"2026-12-01T00:00:00Z"}}))}
 if(u.includes("/v0/status")){const d=new URL(u).searchParams.get("depositAddress"); const st=statusOf[d]||"PENDING_DEPOSIT"; return new Response(JSON.stringify({status:st,swapDetails:st==="SUCCESS"?{amountInFormatted:"0.34",amountOutFormatted:"50",originChainTxHashes:[{hash:"0xin"}],destinationChainTxHashes:[{hash:"0xout"}]}:{}}))}
 return new Response("{}")};
const store=new Map(); const kv={get:async k=>store.has(k)?store.get(k):null, put:async(k,v)=>{store.set(k,v)}};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",ONECLICK_JWT:"secret-jwt",STATS:kv}; const B="https://x.dev";
const call=async(name,args,e=env)=>(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),e,{waitUntil(){}})).json()).result;
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
const seller="0x1234567890abcdef1234567890abcdef12345678", other="0x9999999999999999999999999999999999999999", sol="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
let r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"50",recipient:seller,label:"Logo design"});
const inv=r.structuredContent.invoice_id, link=r.structuredContent.payment_link;
ck("link has invoice",/^inv_[a-z0-9]{12}$/.test(inv) && link.includes("inv="+inv),JSON.stringify(r.structuredContent).slice(0,300));
r=await call("check_payment",{invoice_id:inv});
ck("new invoice unpaid",r.structuredContent.status==="unpaid" && r.structuredContent.payments.length===0);
r=await call("pay",{request:link,pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol});
const dep=r.structuredContent.deposit_address;
ck("pay via link attaches invoice",!r.isError && r.structuredContent.invoice_id===inv,JSON.stringify(r).slice(0,300));
r=await call("check_payment",{invoice_id:inv});
ck("pending payment shown, still unpaid",r.structuredContent.status==="unpaid" && r.structuredContent.payments[0].deposit_address===dep);
statusOf[dep]="PROCESSING"; r=await call("check_payment",{invoice_id:inv});
ck("processing",r.structuredContent.status==="processing");
statusOf[dep]="SUCCESS"; r=await call("check_payment",{invoice_id:inv});
ck("paid",r.structuredContent.status==="paid" && r.structuredContent.paid===true && /get_receipt/.test(r.structuredContent.receipt_hint));
// attacks
r=await call("pay_exact",{token:"USDC",chain:"base",amount_out:"50",pay_with_token:"SOL",pay_with_chain:"solana",recipient:other,refund_address:sol,invoice:inv});
const evil1=r.structuredContent.deposit_address; statusOf[evil1]="SUCCESS";
r=await call("pay_exact",{token:"USDC",chain:"base",amount_out:"1",pay_with_token:"SOL",pay_with_chain:"solana",recipient:seller,refund_address:sol,invoice:inv});
const evil2=r.structuredContent.deposit_address; statusOf[evil2]="SUCCESS";
r=await call("create_swap",{from_token:"SOL",from_chain:"solana",to_token:"USDC",to_chain:"base",amount:"1",recipient:seller,refund_address:sol,invoice:inv});
const evil3=r.structuredContent.deposit_address; statusOf[evil3]="SUCCESS";
const v=JSON.parse(store.get("inv:"+inv));
ck("wrong recipient / short amount / non-exact NOT attached",!v.deposits.includes(evil1) && !v.deposits.includes(evil2) && !v.deposits.includes(evil3) && v.deposits.includes(dep),JSON.stringify(v.deposits));
// tamper with stored invoice deposits list directly -> still filtered on check
v.deposits.unshift(evil1); store.set("inv:"+inv,JSON.stringify(v)); delete statusOf[dep];
r=await call("check_payment",{invoice_id:inv});
ck("injected foreign deposit ignored on check",r.structuredContent.status==="unpaid" && !r.structuredContent.payments.find(p=>p.deposit_address===evil1),JSON.stringify(r.structuredContent.payments));
statusOf[dep]="SUCCESS";
// receipts
r=await call("get_receipt",{deposit_address:dep});
const {receipt,signature}=r.structuredContent;
ck("receipt fields",receipt && receipt.status==="SUCCESS" && receipt.received_amount==="50" && receipt.received_token==="USDC@base" && receipt.invoice_id===inv && receipt.destination_tx==="0xout" && /^[0-9a-f]{64}$/.test(signature),JSON.stringify(r).slice(0,400));
r=await call("verify_receipt",{receipt,signature});
ck("receipt verifies",r.structuredContent.valid===true);
r=await call("verify_receipt",{receipt:{...receipt,received_amount:"5000"},signature});
ck("tampered receipt fails",r.structuredContent.valid===false);
r=await call("verify_receipt",{receipt:JSON.stringify(receipt),signature});
ck("receipt as JSON string verifies",r.structuredContent.valid===true);
r=await call("verify_receipt",{receipt,signature},{...env,ONECLICK_JWT:"other"});
ck("different server secret fails",r.structuredContent.valid===false);
r=await call("get_receipt",{deposit_address:"DEP_UNKNOWN"});
ck("no receipt for unknown deposit",r.isError && /No Swap Ripper payment/.test(r.content[0].text));
r=await call("check_payment",{invoice_id:"bad"});
ck("bad invoice id",r.isError);
r=await (await worker.fetch(new Request(B+"/api/invoice?invoice_id="+inv),env)).json();
ck("REST invoice",r.status==="paid");
r=await (await worker.fetch(new Request(B+"/api/verify",{method:"POST",body:JSON.stringify({receipt,signature})}),env)).json();
ck("REST verify",r.valid===true);
let html=await (await worker.fetch(new Request(link),env)).text();
ck("pay page carries invoice",html.includes('"inv":"'+inv+'"'));
console.log(fail?fail+" FAILED":"ALL v2.0 PASSED");
