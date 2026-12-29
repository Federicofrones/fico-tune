const {chromium}=require('playwright'),fs=require('fs'),assert=require('assert');
(async()=>{
const b=await chromium.launch({channel:'chrome',headless:true});
try{
const p=await b.newPage({viewport:{width:375,height:800},serviceWorkers:'block'});p.setDefaultTimeout(3000);
p.on('pageerror',e=>console.error(e));
await p.route('https://test.local/**',route=>{
 const path=new URL(route.request().url()).pathname;
 if(path.startsWith('/api/'))return route.fulfill({json:{now:Date.now(),ac:[{r:'CC-BAL',flight:'LAN780 ',hex:'e8041e',seen:1,seen_pos:2,lat:-34.31,lon:-56.72,alt_baro:33000,gs:519}]}});
 return route.fulfill({path:'app'+path});
});
async function open(){await p.goto('https://test.local/index.html');await p.click('#btnMenu');await p.click('[data-mod=acars]');await p.waitForTimeout(150);}
await p.route('https://api.open-meteo.com/**',route=>{
const url=new URL(route.request().url());assert(url.searchParams.get('hourly').includes('temperature_250hPa'));assert(!url.href.includes('CC-BAL'));return route.fulfill({json:{hourly:{time:[Math.floor(Date.now()/1000)],temperature_250hPa:[-45.5],wind_speed_250hPa:[66.1]}}});});
await open();
await p.check('#secFlights .av .av input');

await p.evaluate(()=>{
 const ad=window.FicoApp.adapter;
 window.framesTest=[];
 const FL=window.FerriteLink;
 const response=(ty,p)=>{
 if(ty===1)return [1,240,1,7,...new TextEncoder().encode('v0.9.19'),1,0];
 if(ty!==57)throw Error('bad command');
 const a=new Uint8Array(10);a[0]=1;new DataView(a.buffer).setUint32(1,13172500,true);a[5]=framesTest.length;a[6]=framesTest.length;
 if(!p.length)return a;
 const [s,flags]=framesTest[p[0]],offset=p[1]+256*p[2],txt=s.slice(offset,offset+100);
 const out=new Uint8Array(46+txt.length);out.set(a);out[14]=flags;out.set(new TextEncoder().encode(s.startsWith('S ')?'3L':'H1'),15);
 for(const [n,v] of [[27,'.CC-BAL'],[34,'LA0780'],[46,txt]])out.set(new TextEncoder().encode(v),n);
 new DataView(out.buffer).setUint16(44,s.length,true);return out;
 };
 const emit=bytes=>{for(let i=0;i<bytes.length;i+=20)port.onData(bytes.slice(i,i+20));};
 const parser=new FL.Deframer();
 const port={async write(bytes){
  for(const f of parser.push(bytes)){
   const payload=response(f.ty,f.payload);
   emit(FL.buildFrame(f.ty|128,f.seq,[0,...payload],true));
  }
 }};
 ad.session=new FL.LinkSession(port);
 ad.readAcars=true;ad.connected=true;
 window.feed=(s,flags=0)=>{framesTest.unshift([s,flags]);emit(FL.buildFrame(FL.MSG.EVENT,1,[8,...response(57,[])],true))};
 return ad.session.hello().then(h=>{ad.helloInfo=h;feed('SAT=-50C/'+ 'X'.repeat(240));});
});
await p.waitForTimeout(250);
assert.equal(await p.innerText('#airError'),'');
assert((await p.innerText('#airStatus')).includes('131.725'));
await p.evaluate(()=>feed('S 33.200/W055.360 /UTC '+new Date(Date.now()-180000).toISOString().slice(11,16).replace(':','')));
await p.waitForFunction(()=>document.querySelector('#airMap').href.includes('-33.2'));await p.check('#airEnable');
await p.waitForFunction(()=>document.querySelector('#airGrid').textContent.includes('33000'));
await p.evaluate(()=>feed('GS=540KT'));await p.waitForTimeout(300);
await p.evaluate(()=>feed('GS=123KT',1));await p.waitForTimeout(300);
await p.evaluate(()=>feed('S 33.200/W055.360 /UTC '+new Date(Date.now()-600000).toISOString().slice(11,16).replace(':','')));await p.waitForTimeout(350);
assert((await p.getAttribute('#airMap','href')).includes('-34.31'));
await open();
await p.waitForFunction(()=>document.querySelector('#secFlights').innerText.includes('-45.5 °C'));
const s=await p.innerText('#secFlights');console.log(s.slice(0,680));assert(s.includes('540 kt')&&s.includes('33000 ft')&&s.includes('-50 °C')&&s.includes('5 mensajes'));
await p.click('#airExample');assert((await p.innerText('#airName')).includes('SIMULACIÓN'));
console.log(await p.innerText('.flightLab'));for(const width of [320,390,720]){await p.setViewportSize({width,height:810});assert(await p.locator('#secFlights').evaluate(x=>x.scrollWidth<=x.clientWidth+1));}assert((await p.innerText('.flightLab')).includes('Posición'));assert((await p.textContent('.flightLab')).includes('Subetiqueta H1'));console.log('PASS');
}finally{await b.close()}})()

