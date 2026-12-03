import worker from "../worker.js";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"},{assetId:"sol",blockchain:"sol",symbol:"SOL",decimals:9,price:150}];
let dn=0, statusOf={}, upstream=[], upMode="ok";
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){const b=JSON.parse(o.body);dn++;return new Response(JSON.stringify({quote:{depositAddress:"D"+dn,amountIn:"1",amountInFormatted:"0.0067",amountOutFormatted:String(Number(b.amount)/1e6),deadline:"x"}}))}
 if(u.includes("/v0/status")){const d=new URL(u).searchParams.get("depositAddress");return new Response(JSON.stringify({status:statusOf[d]||"PENDING_DEPOSIT",swapDetails:{amountOutFormatted:"1"}}))}
 if(u.startsWith("https://api.weather.example/")){upstream.push({u,o}); if(upMode==="500")return new Response("boom",{status:500}); if(upMode==="redirect")return new Response("",{status:302,headers:{location:"https://evil"}}); if(upMode==="down") throw new Error("down");
   return new Response(JSON.stringify({temp:21,path:new URL(u).pathname,q:new URL(u).search}),{status:200,headers:{"content-type":"application/json","set-cookie":"x=1"}})}
 return new Response("{}")};
const store=new Map(); const kv={get:async k=>store.has(k)?store.get(k):null, put:async(k,v)=>{store.set(k,v)}, delete:async k=>{store.delete(k)}, list:async({prefix,limit})=>({keys:[...store.keys()].filter(k=>k.startsWith(prefix)).slice(0,limit).map(name=>({name}))})};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",STATS:kv,RECEIPT_SECRET:"rs"}; const B="https://x.dev";
const call=async(name,args)=>(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,{waitUntil(){}})).json()).result;
const gw=(path,init={})=>worker.fetch(new Request(B+path,init),env,{waitUntil(){}});
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
const seller="0x1234567890abcdef1234567890abcdef12345678", sol="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const base={upstream_url:"https://api.weather.example/v1",price_per_pack:"1",calls_per_pack:3,recipient:seller,name:"Weather API",description:"Forecasts for any city",upstream_header:"Authorization: Bearer SECRET123",listed:true};
for (const [bad,why] of [["http://api.weather.example","http"],["https://127.0.0.1/x","IP"],["https://localhost/x","localhost"],["https://swap-ripper.szydlow45.workers.dev/mcp","self"],["https://user:pw@api.weather.example","creds"]]) {
  const r=await call("create_paywall",{...base,upstream_url:bad}); ck("rejects upstream: "+why,r.isError,JSON.stringify(r).slice(0,150)); }
let r=await call("create_paywall",{...base,price_per_pack:"0.5"}); ck("min $1 pack",r.isError && /at least \$1/.test(r.content[0].text));
r=await call("create_paywall",base); const pw=r.structuredContent;
ck("paywall created",/^pw_/.test(pw.paywall_id) && pw.gateway_url.endsWith("/g/"+pw.paywall_id) && /^adm_/.test(pw.admin_key) && pw.price_per_call.startsWith("0.333"),JSON.stringify(pw).slice(0,300));
ck("secret header never returned",!JSON.stringify(pw).includes("SECRET123"));
const G="/g/"+pw.paywall_id;
let res=await gw(G+"/forecast?city=Paris"); let j=await res.json();
ck("no key -> 402 with instructions",res.status===402 && j.error==="payment_required" && /pay tool/.test(j.how_to_pay.easiest) && upstream.length===0);
res=await gw(G+"/_info"); j=await res.json(); ck("_info public",j.name==="Weather API" && !JSON.stringify(j).includes("SECRET"));
res=await gw(G+"/forecast",{headers:{"X-Access-Key":"ak_"+"a".repeat(28)}}); ck("bogus key -> 402",res.status===402);
r=await call("find_paywalls",{query:"weather"}); ck("not in the directory before its first sale",r.structuredContent.count===0);
r=await call("find_paywalls",{query:"stocks"}); ck("directory no match",r.structuredContent.count===0);
// buy via pay tool with gateway URL
r=await call("pay",{request:B+G+"/forecast",pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol});
const key=r.structuredContent.access_key, dep=r.structuredContent.payment&&r.structuredContent.payment.deposit_address;
ck("pay tool buys access in one step",/^ak_/.test(key) && dep && r.structuredContent.payment.recipient_receives_exactly==="1 USDC on base",JSON.stringify(r).slice(0,400));
res=await gw(G+"/forecast",{headers:{"X-Access-Key":key}}); j=await res.json();
ck("unpaid pack -> 402 'not paid yet'",res.status===402 && /isn't paid yet/.test(j.reason));
statusOf[dep]="SUCCESS";
res=await gw(G+"/forecast?city=Paris&access_key=zzz",{headers:{"X-Access-Key":key,"Cookie":"session=abc","Accept":"application/json"}}); j=await res.json();
const last=upstream[upstream.length-1];
r=await call("find_paywalls",{query:"weather"}); ck("listed in the directory after its first sale",r.structuredContent.count===1 && r.structuredContent.paywalls[0].paywall_id===pw.paywall_id,JSON.stringify(r.structuredContent).slice(0,200));
ck("paid -> forwarded with path+query",res.status===200 && j.temp===21 && j.path==="/v1/forecast" && j.q==="?city=Paris",JSON.stringify(j));
ck("secret header injected, cookie & access_key not forwarded",last.o.headers.get("authorization")==="Bearer SECRET123" && !last.o.headers.get("cookie") && !last.u.includes("access_key"));
ck("credits header + no set-cookie passthrough",res.headers.get("X-Credits-Remaining")==="2" && !res.headers.get("set-cookie"));
upMode="500"; res=await gw(G+"/x",{headers:{"X-Access-Key":key}}); ck("upstream 500 passes through, credit refunded",res.status===500 && res.headers.get("X-Credits-Remaining")==="2");
upMode="down"; res=await gw(G+"/x",{headers:{"Authorization":"Bearer "+key}}); ck("upstream down -> 504, credit refunded",res.status===504);
upMode="redirect"; res=await gw(G+"/x",{headers:{"X-Access-Key":key}}); ck("redirects not followed",res.status===502);
upMode="ok";
res=await gw(G+"/a",{headers:{"X-Access-Key":key}}); res=await gw(G+"/b",{method:"POST",body:JSON.stringify({x:1}),headers:{"X-Access-Key":key,"content-type":"application/json"}});
ck("POST body forwarded",upstream[upstream.length-1].o.method==="POST");
res=await gw(G+"/c",{headers:{"X-Access-Key":key}}); j=await res.json(); ck("out of credits -> 402 top-up message",res.status===402 && /Out of credits/.test(j.reason),JSON.stringify(j).slice(0,200));
r=await call("access_status",{access_key:key}); ck("access_status",r.structuredContent.calls_left===0 && r.structuredContent.total_calls_bought===3);
// top up via _buy with same key
res=await gw(G+"/_buy",{method:"POST",body:JSON.stringify({access_key:key})}); j=await res.json();
ck("top-up returns same key + new link",j.access_key===key && j.payment_link.includes("inv="),JSON.stringify(j).slice(0,200));
r=await call("pay",{request:j.payment_link,pay_with_token:"SOL",pay_with_chain:"solana",refund_address:sol}); statusOf[r.structuredContent.deposit_address]="SUCCESS";
res=await gw(G+"/d",{headers:{"X-Access-Key":key}}); ck("top-up activates",res.status===200 && res.headers.get("X-Credits-Remaining")==="2");
// fraud: paying the invoice to someone else must not activate -- pay_exact to other recipient with same invoice
res=await gw(G+"/_buy",{method:"POST",body:"{}"}); j=await res.json(); const k2=j.access_key, inv2=j.invoice_id;
r=await call("pay_exact",{token:"USDC",chain:"base",amount_out:"1",pay_with_token:"SOL",pay_with_chain:"solana",recipient:"0x9999999999999999999999999999999999999999",refund_address:sol,invoice:inv2});
statusOf[r.structuredContent.deposit_address]="SUCCESS";
res=await gw(G+"/e",{headers:{"X-Access-Key":k2}}); ck("payment to wrong wallet doesn't unlock",res.status===402);
// stats + kill switch
r=await call("paywall_stats",{paywall_id:pw.paywall_id,admin_key:"adm_wrong"}); ck("stats need admin key",r.isError);
r=await call("paywall_stats",{paywall_id:pw.paywall_id,admin_key:pw.admin_key}); const st=r.structuredContent.stats;
ck("stats tally",st.packs===2 && st.calls_sold===6 && st.revenue==="2 USDC" && st.calls_served>=0,JSON.stringify(st));
r=await call("set_paywall_enabled",{paywall_id:pw.paywall_id,admin_key:pw.admin_key,enabled:false});
res=await gw(G+"/f",{headers:{"X-Access-Key":key}}); ck("switched off -> 503",res.status===503);
r=await call("find_paywalls",{query:"weather"}); ck("disabled hidden from directory",r.structuredContent.count===0);
// cross-paywall key misuse
r=await call("create_paywall",{...base,name:"Other",listed:false}); const G2="/g/"+r.structuredContent.paywall_id;
res=await gw(G2+"/x",{headers:{"X-Access-Key":key}}); ck("key for another paywall rejected",res.status===402);
res=await gw(G2+"/x",{method:"POST",headers:{"X-Access-Key":key,"content-length":String(2*1024*1024)},body:"x"});
ck("unknown paywall 404",(await gw("/g/pw_zzzzzzzzzzzz/x")).status===404);
const html=await (await gw("/sell")).text(); ck("sell page",html.includes("Sell your API to AI agents"));
console.log(fail?fail+" FAILED":"ALL v3.0 PASSED");
