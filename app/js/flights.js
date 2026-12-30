// FICO TUNE · Ferrite official LINK-77. No RF commands or radio writes.
(() => {
'use strict';
const root=document.getElementById('secFlights');
root.innerHTML='<style>'+
'#secFlights{color:#ddf5eb;font:13px/1.5 system-ui;overflow-wrap:anywhere}#secFlights .av{background:#101e25;border:1px solid #48616a;border-radius:10px;padding:13px;margin:10px 0}'+
'#secFlights .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:10px 0}#secFlights .cell{background:#1c3038;padding:9px;border-radius:6px}'+
'#secFlights small,#secFlights summary{display:block;color:#b4cdd3;font-size:11px}#secFlights b{display:block;font:bold 18px/1.6 monospace;color:#a2f9d0}#secFlights .old b{color:#e5bd88}'+
'#secFlights select,#secFlights button{max-width:100%;min-height:44px;margin:5px 0;padding:7px;font-size:12px}#secFlights select{width:100%;background:#18252e;color:white;border:1px solid #60808a}#secFlights a{color:#94e4dc}#secFlights input{width:auto}#secFlights pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}'+
'</style><div class="av"><strong>ACARS · RX · v3.2.0</strong><small id="airStatus" role="status"></small><button type="button" id="airConnect">CONECTAR BLE</button><small>En la radio abrí MENU 0 3 8. Mantené FICO TUNE en primer plano.</small><label><input type="checkbox" id="airEnable"> Consultar ADS-B por matrícula</label><small>Envía solo la matrícula a <a href="https://www.adsb.lol/" target="_blank" rel="noopener">ADSB.lol</a> · ODbL 1.0</small><div id="airNet"></div><small id="airError" role="alert"></small></div>'+
'<label>Vuelo y matrícula<select id="airSelect"></select></label><div class="av"><b id="airName"></b><small id="airMeta"></small><div id="airGrid" class="grid"></div><a id="airMap" hidden target="_blank" rel="noopener">Ver posición en OpenStreetMap ↗</a><details><summary>Mensajes originales y controles de integridad</summary><pre id="airRaw"></pre></details></div><button id="airExport">Exportar historial JSON</button> <button id="airExample">Ver ejemplo separado</button>';
const el=id=>document.getElementById('air'+id), sel=el('Select'), enable=el('Enable');
sel.parentElement.after(el('Example'));
if(location.hostname.endsWith('.github.io'))enable.parentElement.nextElementSibling.prepend('Consulta mediante FICO TUNE en Sites. ');
el('Connect').onclick=()=>{
 const ad=window.FicoApp.adapter;
 if(ad?.connected){sync();return;}
 if(!ad?.awaitingPin)document.getElementById('btnConnect').click();
 document.getElementById('linkPanel').hidden=false;
 document.getElementById('linkPill').setAttribute('aria-expanded','true');
 document.getElementById('linkPanel').scrollIntoView({block:'center'});
};
const clock=t=>new Date(t).toLocaleTimeString('es-UY',{hour12:false});
const canonical=s=>s.trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
function callsign(s){
 const m=canonical(s).match(/^([A-Z]{2,3})(\d+)([A-Z]?)$/);
 return m?(({LA:'LAN',AR:'ARG',JA:'JAT',JJ:'TAM',AD:'AZU',AV:'AVA',CM:'CMP',FO:'FBZ',
  WJ:'JES',JZ:'JAP',LP:'LPE',OB:'BOV',PZ:'LAP',QT:'TPA',UC:'LCO',ZP:'AZP'})[m[1]]||m[1])+Number(m[2])+m[3]:canonical(s);
}
const units={alt:['Altitud baro.','ft'],gs:['Vel. suelo','kt'],track:['Derrota','°'],rate:['Var. vertical','ft/min'],sat:['Temp. exterior','°C'],wind:['Viento desde','°'],ws:['Vel. viento','kt'],ias:['Vel. indicada','kt'],tas:['Vel. verdadera','kt'],heading:['Rumbo magnético','°'],mach:['Mach',''],n11:['◉ Motor 1 · N1','%'],n12:['◉ Motor 2 · N1','%'],n21:['Motor 1 · N2','%'],n22:['Motor 2 · N2','%'],egt1:['EGT 1','°C'],egt2:['EGT 2','°C']};
let db, flights=[], selected='', demo=false, busy=false, querying=false, lastVersion='', lastSession, retry=0;
const example={id:'demo',reg:'DEMO',flight:'Ejemplo ficticio',at:Date.now(),messages:[],fields:{}};
function merge(f,values,at,source){
 for(const [k,v] of Object.entries(values)){
  if(!Number.isFinite(v)||f.fields[k]?.at>=at) continue;
  if(k==='alt'||k==='gs'){
   f.series??={};
   const prev=f.fields[k];
   const points=f.series[k]??(prev?[[prev.at,prev.v]]:[]);
   f.series[k]=[...points,[at,v]].slice(-160);
  }
  f.fields[k]={v,at,source,prev:f.fields[k]?.v};
 }
}
merge(example,{heading:74,ias:269,tas:451,alt:35000,gs:462,track:78,rate:0,sat:-51,wind:280,ws:36,mach:.78,n11:86,n12:85,n21:94,n22:93,egt1:715,egt2:719},example.at,'Simulación');
example.pos={lat:-33.2,lon:-55.36,at:example.at,source:'Simulación'};
example.messages=[
 {label:'H1',text:'#M2B/.RESREQ/AK,123/TS080900,0101260005',no:'D01A'},
 {label:'3L',text:'S 33.200/W055.360 /UTC 0809',no:'P01A'}
].map(m=>({...m,valid:true,flags:0,at:example.at,freq:'131.725'}));
function write(f){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('flights','readwrite');
  tx.objectStore('flights').put(f);
  tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error);
 });
}
function render(){
 const list=demo?[example]:flights.slice().sort((a,b)=>b.at-a.at);
 const f=list.find(x=>x.id===selected)||list[0];
 if(!demo&&f)selected=f.id;
 const opts=list.map(x=>new Option(x.flight+' · '+x.reg+' · '+new Date(x.at).toLocaleString('es-UY'),x.id));
 sel.replaceChildren(...(opts.length?opts:[new Option('Esperando mensajes','')]));
 sel.value=f?.id||'';
 el('Name').textContent=f?(demo?'SIMULACIÓN':f.flight+' · '+f.reg):'Sin vuelos recibidos';
 el('Meta').textContent=f?(demo?'Datos ficticios, sin conexión':(f.icao||'Sin enlace ADS-B')+' · '+f.messages.length+(f.messages.length===1?' mensaje · ':' mensajes · ')+clock(f.at)):'';
 el('Grid').replaceChildren();
 for(const [k,[label,u]] of Object.entries(units)){
  if(/^n[12]|^egt/.test(k))continue;
  const d=f?.fields[k], box=document.createElement('div');
  if(!d&&['heading','ias','tas','mach'].includes(k))continue;
  const old=d&&!demo&&Date.now()-d.at>120000;
  box.className='cell'+(old?' old':'');
  const trend=d&&d.prev!=null&&d.prev!==d.v?(d.v>d.prev?' ↑':' ↓'):'';
  for(const [tag,text] of [['small',label],['b',d?d.v+' '+u+trend:'—'],['small',d?d.source+' '+clock(d.at)+(old?' · anterior':''):'Sin dato']]){
   const n=document.createElement(tag);n.textContent=text;box.append(n);
  }
  el('Grid').append(box);
 }
 window.renderCockpit?.(f);
 window.flightWeather?.(f);window.deckUpdate?.(f,flights);
 const map=el('Map'),pos=f?.pos;
 map.hidden=!pos||demo;
 if(pos){map.href='https://www.openstreetmap.org/?mlat='+pos.lat+'&mlon='+pos.lon;map.textContent='Posición '+(pos.source||'ADS-B')+' · '+clock(pos.at)+' ↗';}
 el('Raw').textContent=f?.messages.slice().reverse().map(m=>clock(m.at)+' · '+m.freq+' MHz · '+m.label+' '+m.no+' · '+(m.flags&1?'CRC incorrecto':m.valid?'CRC OK':'Incompleto o con errores')+'\n'+m.text).join('\n\n')||'Sin mensajes';
 el('Net').textContent=demo?'Simulación aislada':!enable.checked?'ADS-B apagado':f?.status||'Esperando coincidencia';
 el('Example').textContent=demo?'Volver a recepción':'Ver ejemplo separado';
}
// LinkSession COBS replies are number[], while some adapters return byte views.
function view(bytes){
 const data=bytes instanceof Uint8Array?bytes:Uint8Array.from(bytes);
 return new DataView(data.buffer,data.byteOffset,data.byteLength);
}
const string=a=>String.fromCharCode(...a).replace(/\0/g,'').trim();
async function readMessage(session,index,version){
 let text='',m,total;
 do{
  const p=await session.ok(window.FerriteLink.MSG.ACARS,[index,text.length&255,text.length>>8]);
  if(p.length<46||view(p).getUint32(6,true)!==version)throw Error('Lista actualizada. Releyendo…');
  const a=p.slice(10),v=view(a);
  total=v.getUint16(34,true);
  if(total>1760||a.length===36&&text.length<total)throw Error('Mensaje incompleto');
  m??={at:Date.now()-1000*v.getUint32(0,true),flags:a[4],label:string(a.slice(5,7)),parity:a[12],
   reg:string(a.slice(17,24)).replace(/^\.+/,''),flight:string(a.slice(24,30)),no:string(a.slice(30,34)),
   freq:(v.getUint32(13,true)/100000).toFixed(3),blocks:a[10],repeats:a[11],valid:!(a[4]&13)&&!a[12]};
  text+=String.fromCharCode(...a.slice(36));
 }while(text.length<total);
 if(text.length!==total)throw Error('Longitud inesperada');
 return {...m,text};
}
// Only explicit, unit-bearing fields. Never infer scales from proprietary numerical blocks.
function decode(m){
 const out={};
 if(!m.valid||m.flags&2)return out;
 const patterns={alt:['ALT','FT',-1500,65000],gs:['GS','KTS?',0,850],sat:['SAT','C',-100,60],ws:['WS','KTS?',0,300],wind:['WD','DEG',0,360],track:['TRK','DEG',0,360],
 n11:['N1[ _-]?1','%',0,120],n12:['N1[ _-]?2','%',0,120],n21:['N2[ _-]?1','%',0,120],n22:['N2[ _-]?2','%',0,120],egt1:['EGT1','C',-80,1500],egt2:['EGT2','C',-80,1500]};
 for(const [key,[name,unit,min,max]] of Object.entries(patterns)){
  const match=m.text.match(new RegExp('(?:^|[/,;\\r\\n])\\s*'+name+'\\s*[:=]\\s*([+-]?\\d+(?:\\.\\d+)?)\\s*'+unit+'(?=$|[\\s/,;])','i'));
  if(match&&+match[1]>=min&&+match[1]<=max)out[key]=+match[1];
 }
 return out;
}
async function ingest(m){
 const reg=canonical(m.reg),flight=callsign(m.flight);
 let f=flights.find(x=>x.key===reg+'|'+flight&&Math.abs(x.at-m.at)<4*3600000);
 const isNew=!f;
 if(!f){
  f={id:crypto.randomUUID(),key:reg+'|'+flight,reg:m.reg||'Sin matrícula',flight:m.flight||'Sin vuelo',at:m.at,messages:[],fields:{}};
  flights.push(f);
 }
 if(!f.messages.some(x=>x.no===m.no&&x.text===m.text&&x.label===m.label&&x.flags===m.flags&&Math.abs(x.at-m.at)<8000)){
  f.messages.push(m);f.messages.sort((a,b)=>a.at-b.at);f.at=Math.max(f.at,m.at);
  if(m.valid&&!(m.flags&2)&&reg&&flight&&/[1-9]/.test(flight)){
   f.validAt=Math.max(f.validAt||0,m.at);merge(f,decode(m),m.at,'ACARS');
   // Only complete 3L position reports. Keep the received time separate from the event time.
   const reports=window.acarsReaders?.(m)||[];
   const p=reports.find(r=>r.name==='Airframes'&&r.level==='full')?.pos;
   const time=reports.find(r=>r.name==='jLynx')?.fields.find(([label])=>label==='Event time (UTC)')?.[1];
   const eventAt=time?Date.parse(time.replace(' UTC','Z').replace(' ','T')):NaN;
   if(Number.isFinite(eventAt)&&eventAt<=m.at+30000&&m.at-eventAt<1800000&&m.label==='3L'&&p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&Math.abs(p.latitude)<=90&&Math.abs(p.longitude)<=180&&eventAt>(f.pos?.at||0)){
    f.pos={lat:p.latitude,lon:p.longitude,at:eventAt,source:'ACARS 3L'};
   }
  }
 }
 await write(f);
 if(isNew&&m.valid)window.deckNotify?.(f);
}
let syncPending=false;
async function sync(){
 if(!db)return;
 if(busy){syncPending=true;return;}
 const ad=window.FicoApp.adapter,session=ad?.session, status=el('Status');
 el('Connect').textContent=ad?.connected?'SINCRONIZAR AHORA':'CONECTAR BLE';
 if(!ad?.connected||!ad.readAcars||!session){
  lastSession=null;el('Error').textContent='';
  window.deckProgress?.(0,0);status.textContent=ad?.connected?'Sin lectura ACARS · '+(ad.helloInfo?.version||'')+' · Requiere Ferrite oficial 0.9.19': 'Bluetooth desconectado · Historial local';return;
 }
 busy=true;
 status.textContent='Bluetooth conectado · Consultando la radio…';
 try{
  const h=await session.ok(window.FerriteLink.MSG.ACARS,[]);
  if(ad.session!==session)return;
  if(h.length!==10||h[5]>16)throw Error('Cabecera incompatible');
  const version=view(h).getUint32(6,true);
  el('Error').textContent='';
  const summary='BLE · '+(h[0]&1?'Escuchando ':'En pausa · ')+(view(h).getUint32(1,true)/100000).toFixed(3)+' MHz · '+h[5]+(h[5]===1?' mensaje en radio':' mensajes en radio');
  status.textContent=summary;window.deckProgress?.(0,h[5]);
  if(lastSession===session&&version===lastVersion){window.deckProgress?.(h[5],h[5]);status.textContent+=' · Al día '+clock(Date.now());return;}
  for(let i=0;i<h[5];i++){
   if(ad.session!==session)return;
   const msg=await readMessage(session,i,version);
   if(ad.session!==session)return;
   await ingest(msg);window.deckProgress?.(i+1,h[5]);
   status.textContent=summary+' · Recibidos '+(i+1)+'/'+h[5];
   if(!i){render();lookup();}
  }
  lastSession=session;lastVersion=version;el('Error').textContent='';render();lookup();
 }catch(e){
  if(ad.session!==session){syncPending=true;return;}
  status.textContent='Bluetooth conectado · Lectura pendiente';
  el('Error').textContent=e.message;
  if(e.message.includes('Releyendo'))syncPending=true;
 }
 finally{busy=false;if(syncPending){syncPending=false;setTimeout(sync,100);}}
}

async function lookup(){
 const now=Date.now();
 if(!db||!enable.checked||demo||querying||now<retry||document.hidden)return;
 const f=flights.filter(x=>x.validAt&&now-x.validAt<1800000&&now-(x.checked||0)>=60000&&/^[A-Z0-9-]{3,8}$/.test(x.reg)&&/\d/.test(x.flight)&&!/^0+$/.test(x.flight.replace(/\D/g,'')))
 .sort((a,b)=>(a.checked||0)-(b.checked||0))[0];
 if(!f)return;
 querying=true;retry=now+15000;f.checked=now;f.status='Consultando ADS-B…';render();
 try{
  const endpoint=location.hostname.endsWith('.github.io')?'https://fico-tune-adsb.ficofrones.chatgpt.site/api/adsb/':'./api/adsb/';
  const res=await fetch(endpoint+f.reg,{cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(res.status===429){retry=now+1000*Math.max(60,Number(res.headers.get('Retry-After'))||900);throw Error('Límite de consultas. Reintento pendiente');}
  if(!res.ok)throw Error('Servicio no disponible');
  const data=await res.json();
  if(!enable.checked)return;
  const matches=data.ac.filter(a=>canonical(a.r||'')===canonical(f.reg)&&callsign(a.flight||'')===callsign(f.flight)&&/^[\da-f]{6}$/i.test(a.hex)&&(!f.icao||f.icao===a.hex));
  const a=matches[0],ts=Number(data.now)*(data.now<1e11?1000:1);
  const at=ts-a?.seen*1000;
  if(matches.length!==1||!Number.isFinite(at)||Math.abs(at-Date.now())>120000||Math.abs(at-f.validAt)>1800000){
   f.status='Sin coincidencia reciente y única · '+clock(now);
  }else{
   f.model=a.t||f.model;f.icao=a.hex;f.status='ADSB.lol · '+(a.type||'')+' · '+a.flight.trim()+' · '+clock(at);
   merge(f,{alt:a.alt_baro,gs:a.gs,track:a.track,rate:a.baro_rate,ias:a.ias,tas:a.tas,heading:a.mag_heading,mach:a.mach,sat:a.oat,wind:a.wd,ws:a.ws},at,'ADSB.lol');
   const posTime=ts-a.seen_pos*1000;
   if(Number.isFinite(a.lat)&&Number.isFinite(a.lon)&&Math.abs(a.lat)<=90&&Math.abs(a.lon)<=180&&Math.abs(posTime-now)<120000&&posTime>(f.pos?.at||0))f.pos={lat:a.lat,lon:a.lon,at:posTime};
  }
  await write(f);
 }catch(e){f.status='ADS-B sin actualizar · '+(e instanceof SyntaxError?'Falta configurar el servidor':e instanceof TypeError?'No se pudo conectar con el servicio de tráfico.':e.message);}
 finally{querying=false;render();}
}
enable.checked=localStorage.getItem('airOnline')==='yes';
enable.onchange=()=>{localStorage.setItem('airOnline',enable.checked?'yes':'no');render();lookup();};
sel.onchange=()=>{selected=sel.value;render();lookup();};
el('Example').onclick=()=>{demo=!demo;render();};
el('Export').onclick=()=>{
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({flights,source:'ADSB.lol · ODbL 1.0 / ACARS'},null,2)],{type:'application/json'}));
 a.download='FicoTune-vuelos.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
render();
window.flightAtlas={
 redraw:render,local:()=>flights,
 match:a=>{
  const reg=canonical(a.r||''),flight=callsign(a.flight||'');
  if(!reg||!flight)return null;
  const matches=flights.filter(f=>f.key===reg+'|'+flight&&f.validAt&&Math.abs(f.validAt-a.at)<1800000&&(!f.icao||f.icao===a.hex));
  return matches.length===1?matches[0]:null;
 },
 show:id=>{demo=false;selected=id;window.FicoSections.selectModule('acars',{source:'radio'});render();lookup();}
};
const open=indexedDB.open('fico-air',1);
open.onupgradeneeded=()=>open.result.createObjectStore('flights',{keyPath:'id'});
open.onerror=()=>el('Error').textContent='Almacenamiento local no disponible';
open.onsuccess=()=>{
 const read=open.result.transaction('flights').objectStore('flights').getAll();
 read.onsuccess=()=>{
  flights=read.result;
  for(const f of flights){
   const normalized=canonical(f.reg)+'|'+callsign(f.flight);
   if(f.key!==normalized){f.key=normalized;f.checked=0;f.status='';}
  }
  db=open.result;render();sync();lookup();
  window.addEventListener('flightSync',sync);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});
  setInterval(sync,12000);setInterval(lookup,15000);
  setInterval(()=>{if(!root.hidden&&document.activeElement!==sel)render();},30000);
 };
};
})();
