// v3.4.0: wallet links (signed page, QR code, wallet URIs)
import worker from "../worker.js";
import { writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
const QR = tmpdir().replace(/\\/g, "/") + "/qr"; mkdirSync(QR, { recursive: true });
const BASEUSDC="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", SOLUSDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:BASEUSDC},{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1,contractAddress:SOLUSDC},
 {assetId:"eth-base",blockchain:"base",symbol:"ETH",decimals:18,price:2000},{assetId:"sol",blockchain:"sol",symbol:"SOL",decimals:9,price:150}];
let depAddr="0x2222222222222222222222222222222222222222", amtIn="12500000", amtFmt="12.5";
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote"))return new Response(JSON.stringify({quote:{depositAddress:depAddr,amountIn:amtIn,amountInFormatted:amtFmt,amountOutFormatted:"0.006",deadline:new Date(Date.now()+3600e3).toISOString()}}));
 return new Response("{}")};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",RECEIPT_SECRET:"s3cret"}; const B="https://x.dev", ctx={waitUntil(){}};
let fails=0; const ck=(n,ok,x="")=>{console.log((ok?"PASS ":"FAIL ")+n,ok?"":x); if(!ok)fails++;};
const call=async(name,args)=>{const r=await worker.fetch(new Request(B+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,ctx);const t=await r.text();return JSON.parse(t.match(/\{.*\}/s)[0]).result;};
const page=async(u)=>{const r=await worker.fetch(new Request(u),env,ctx);return {status:r.status,body:await r.text()};};
// EVM token payment: pay USDC on Base
let r=await call("create_swap",{from_token:"USDC",from_chain:"base",to_token:"ETH",to_chain:"base",amount:"12.5",recipient:"0x1111111111111111111111111111111111111111",refund_address:"0x3333333333333333333333333333333333333333",speed:"best_price"});
let s=r.structuredContent; ck("payment has wallet_link", s && /^https:\/\/x\.dev\/w\/[A-Za-z0-9_-]+\.[0-9a-f]{32}$/.test(s.wallet_link||""), JSON.stringify(s||r).slice(0,300));
ck("next step tells agent about it", s && s.next_steps.some(x=>/wallet_link/.test(x)));
let p=await page(s.wallet_link); ck("page loads", p.status===200 && p.body.includes("Approve a payment") && p.body.includes("12.5 USDC"), p.status);
const uri=`ethereum:${BASEUSDC}@8453/transfer?address=${depAddr}&amp;uint256=12500000`;
ck("EIP-681 token link correct", p.body.includes(uri), p.body.match(/ethereum:[^"]+/)?.[0]);
ck("MetaMask link", p.body.includes(`https://metamask.app.link/send/pay-${BASEUSDC}@8453/transfer?address=${depAddr}&amp;uint256=12500000`));
ck("QR rendered", /<svg[^>]+QR code to pay[\s\S]*<path d="M/.test(p.body));
ck("shows recipient", p.body.includes("0x1111111111111111111111111111111111111111"));
writeFileSync(QR+"/evm.html", p.body); writeFileSync(QR+"/evm_uri.txt", `ethereum:${BASEUSDC}@8453/transfer?address=${depAddr}&uint256=12500000`);
// tampering
const [tok,sig]=s.wallet_link.split("/w/")[1].split(".");
const forged=JSON.parse(Buffer.from(tok.replace(/-/g,"+").replace(/_/g,"/"),"base64").toString()); forged.to="0x9999999999999999999999999999999999999999";
const ftok=Buffer.from(JSON.stringify(forged)).toString("base64").replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
ck("forged link refused", (await page(`${B}/w/${ftok}.${sig}`)).status===404);
ck("garbage refused", (await page(`${B}/w/abc`)).status===404);
// native ETH on Base
amtIn="5000000000000000"; amtFmt="0.005"; depAddr="0x4444444444444444444444444444444444444444";
r=await call("create_swap",{from_token:"ETH",from_chain:"base",to_token:"USDC",to_chain:"base",amount:"0.005",recipient:"0x1111111111111111111111111111111111111111",refund_address:"0x3333333333333333333333333333333333333333",speed:"best_price"});
p=await page(r.structuredContent.wallet_link); ck("native ETH link", p.body.includes(`ethereum:${depAddr}@8453?value=5000000000000000`), p.body.match(/ethereum:[^"]+/)?.[0]);
// Solana USDC
amtIn="7000000"; amtFmt="7"; depAddr="9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
r=await call("create_swap",{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"7",recipient:"0x1111111111111111111111111111111111111111",refund_address:"7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV",speed:"best_price"});
p=await page(r.structuredContent.wallet_link); ck("Solana Pay link", p.body.includes(`solana:${depAddr}?amount=7&amp;spl-token=${SOLUSDC}`), p.body.match(/solana:[^"]+/)?.[0]);
writeFileSync(QR+"/sol_uri.txt", `solana:${depAddr}?amount=7&spl-token=${SOLUSDC}`); writeFileSync(QR+"/sol.html", p.body);
// test mode
r=await call("pay_exact",{token:"USDC",chain:"base",amount_out:"5",recipient:"0x1111111111111111111111111111111111111111",pay_with_token:"USDC",pay_with_chain:"sol",refund_address:"7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV",test:true});
const tl=r.structuredContent && r.structuredContent.wallet_link; p=tl?await page(tl):{body:""}; ck("test mode page warns", p.body.includes("Test payment"), JSON.stringify(r).slice(0,200));
// expired
const exp={v:1,ch:"base",to:"0x5555555555555555555555555555555555555555",a:"1",s:"USDC",k:BASEUSDC,d:6,m:"",e:new Date(Date.now()-60e3).toISOString(),r:"",rc:"",ro:"",t:0,i:0};
// sign via the worker's own scheme isn't exported, so check expiry via a real link with a past deadline instead:
depAddr="0x6666666666666666666666666666666666666666"; amtIn="1000000"; amtFmt="1";
const realFetch=globalThis.fetch; globalThis.fetch=async(u,o)=>{if(String(u).endsWith("/v0/quote"))return new Response(JSON.stringify({quote:{depositAddress:depAddr,amountIn:amtIn,amountInFormatted:amtFmt,amountOutFormatted:"1",deadline:new Date(Date.now()-60e3).toISOString()}}));return realFetch(u,o);};
r=await call("create_swap",{from_token:"USDC",from_chain:"base",to_token:"USDC",to_chain:"sol",amount:"1",recipient:"7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV",refund_address:"0x3333333333333333333333333333333333333333",speed:"best_price"});
p=await page(r.structuredContent.wallet_link); ck("expired link hides pay buttons", p.body.includes("has expired") && !p.body.includes("Open in wallet"));
console.log(fails?fails+" FAILED":"ALL v3.4.0 PASSED");
