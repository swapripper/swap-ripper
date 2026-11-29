// key exposure checker
import worker from "../worker.js";
let btc={}, evm={}, evmFail=new Set(), btcStatus=200;
globalThis.fetch=async(u,o={})=>{u=String(u);
 if(u.startsWith("https://mempool.space/api/address/")){return new Response(JSON.stringify(btc),{status:btcStatus});}
 const net=[["ethereum","Ethereum"],["eth.drpc","Ethereum"],["1rpc.io/eth","Ethereum"],["base","Base"],["arbitrum","Arbitrum"],["arb1","Arbitrum"],["optimism","Optimism"],["polygon","Polygon"],["matic","Polygon"],["bsc","BNB Chain"]].find(([k])=>u.includes(k));
 if(net){ if(evmFail.has(net[1])) throw new Error("down"); const e=evm[net[1]]||{n:0,b:0,code:"0x"};
   return new Response(JSON.stringify([{id:1,result:"0x"+e.n.toString(16)},{id:2,result:"0x"+BigInt(e.b).toString(16)},{id:3,result:e.code}]));}
 return new Response("{}",{status:500});};
const env={FEE_BPS:"20"}, ctx={waitUntil(){}}; let fails=0;
const ck=(n,ok,x="")=>{console.log((ok?"PASS ":"FAIL ")+n,ok?"":x); if(!ok)fails++;};
const q=async(a)=>{const r=await worker.fetch(new Request("https://x.dev/api/exposure?address="+encodeURIComponent(a)),env,ctx);return {s:r.status,j:await r.json()};};
const BQ="bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h", BP="bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297";
btc={chain_stats:{funded_txo_count:2,funded_txo_sum:150000,spent_txo_count:0,spent_txo_sum:0,tx_count:2},mempool_stats:{}};
let r=await q(BQ); ck("btc received-only = safe", r.j.status==="safe" && r.j.balances[0].amount==="0.0015", JSON.stringify(r.j));
btc.chain_stats={funded_txo_count:3,funded_txo_sum:200000,spent_txo_count:1,spent_txo_sum:100000,tx_count:3}; r=await q(BQ);
ck("btc spent + funds = exposed", r.j.status==="exposed" && /sent bitcoin once/.test(r.j.why));
btc.chain_stats={funded_txo_count:1,funded_txo_sum:100000,spent_txo_count:1,spent_txo_sum:100000,tx_count:2}; r=await q(BQ);
ck("btc spent, empty = exposed_empty", r.j.status==="exposed_empty");
btc.chain_stats={funded_txo_count:1,funded_txo_sum:5000,spent_txo_count:0,spent_txo_sum:0,tx_count:1}; r=await q(BP);
ck("taproot with funds = exposed", r.j.status==="exposed" && /Taproot/.test(r.j.why), JSON.stringify(r.j));
btc.chain_stats={tx_count:0}; r=await q("1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2"); ck("unused legacy", r.j.status==="unused" && r.j.address_type.startsWith("Legacy"));
btcStatus=400; btc={}; r=await q("bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3j"); ck("invalid btc -> 400 friendly", r.s===400 && /valid Bitcoin/.test(r.j.error)); btcStatus=200;
r=await q("abandon ability able about above absent absorb abstract absurd abuse access accident"); ck("seed phrase refused", r.s===400 && /seed phrase/.test(r.j.error));
r=await q("0x"+"a".repeat(64)); ck("private key refused", r.s===400 && /Never paste/.test(r.j.error));
r=await q("hello"); ck("garbage -> help", r.s===400 && /bc1/.test(r.j.error));
const A="0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
evm={Ethereum:{n:5,b:10n**18n,code:"0x"},Base:{n:0,b:0,code:"0x"}}; r=await q(A);
ck("evm sent + funds = exposed", r.j.status==="exposed" && /Ethereum/.test(r.j.why) && r.j.balances[0].amount==="1", JSON.stringify(r.j));
evm={Base:{n:0,b:5n*10n**17n,code:"0x"}}; r=await q(A); ck("evm received-only = safe", r.j.status==="safe" && r.j.balances[0].network==="Base");
evm={}; r=await q(A); ck("evm unused", r.j.status==="unused");
evm={Ethereum:{n:0,b:0,code:"0x6080604052"}}; r=await q(A); ck("smart contract wallet", r.j.status==="contract");
evm={Ethereum:{n:3,b:1,code:"0xef0100"+"ab".repeat(20)}}; r=await q(A); ck("7702 delegated EOA treated as EOA", r.j.status==="exposed");
evmFail=new Set(["Polygon","BNB Chain"]); evm={}; r=await q(A); ck("partial failure reported + hedged", r.j.status==="unused" && r.j.networks_unavailable.length===2 && /incomplete/.test(r.j.headline) && r.j.incomplete===true);
evmFail=new Set(["Ethereum","Base","Arbitrum","Optimism","Polygon","BNB Chain"]); r=await q(A); ck("all down -> 502 friendly", r.s===502 && /try again/i.test(r.j.error));
const page=await (await worker.fetch(new Request("https://x.dev/exposure"),env,ctx)).text();
ck("page renders", /Is your crypto's public key exposed\?/.test(page) && /Never paste a seed phrase/.test(page));
for(const s of [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1])){try{new Function(s);ck("page script parses",true)}catch(e){ck("page script parses",false,e.message)}}
// guides, tip jar, affiliate config
ck("extras hidden by default", !/id="fix"/.test(page) && !/Leave a tip/.test(page));
const pageX=await (await worker.fetch(new Request("https://x.dev/exposure"),{...env,EXPOSURE_EXTRAS:"1"},ctx)).text();
ck("fix guides present when turned on", /id="fix"/.test(pageX) && /Ledger Live/.test(pageX) && /MetaMask/.test(pageX) && /Sparrow/.test(pageX));
ck("tip link to swap_ripper.near in USDC on NEAR", /href="\/pay\?to=swap_ripper.near&amp;token=USDC&amp;chain=near/.test(pageX));
ck("no commission claim without affiliate links", !/commission/.test(pageX) && !/sponsored/.test(pageX) && /https:\/\/www.ledger.com/.test(pageX));
const pa=await (await worker.fetch(new Request("https://x.dev/exposure"),{...env,EXPOSURE_EXTRAS:"1",LEDGER_URL:"https://shop.ledger.com/?r=abc123",TREZOR_URL:"javascript:alert(1)"},ctx)).text();
ck("affiliate link used + disclosed; unsafe URL ignored", /shop.ledger.com\/\?r=abc123/.test(pa) && /commission/.test(pa) && /rel="noopener sponsored"/.test(pa) && !/javascript:alert/.test(pa) && /https:\/\/trezor.io/.test(pa));
const tip=await worker.fetch(new Request("https://x.dev/pay?to=swap_ripper.near&token=USDC&chain=near&label=Tip%20for%20the%20key%20exposure%20check"),{FEE_RECIPIENT:"swap_ripper.near"},ctx); ck("tip page loads", tip.status===200);
console.log(fails?`\n${fails} FAILED`:"\nall passed"); process.exit(fails?1:0);
