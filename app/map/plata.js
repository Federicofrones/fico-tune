(()=>{
'use strict';
const $=id=>document.getElementById(id);
const panel=document.createElement('div');
panel.id='plata';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Mapa de vuelos del Río de la Plata');
panel.innerHTML='<header><div><small>FICO TUNE · TRÁFICO AÉREO</small><b>Río de la Plata</b><div id="pState" role="status">Buscando posiciones…</div></div><button id="pBle">BLE</button><button id="pNotam">NOTAM</button><button id="pClose">Volver</button></header>'+
 '<div class="mapFrame"><div id="pMap" aria-label="Mapa interactivo de aeronaves"></div><div class="float"><button id="pFit">Región</button><select id="pCities" aria-label="Acercar a ciudad"><option value="">Ciudades</option><option value="sj">San José</option><option value="mvd">Montevideo</option><option value="ba">Buenos Aires</option></select><button id="pRx" aria-pressed="false">Solo ACARS</button></div></div>'+
 '<div id="pCard"><div class="pRow"><div><div id="pName">Vuelos</div><small id="pModel"></small></div><select id="pSelect" aria-label="Seleccionar aeronave"></select></div><div id="pNumbers"></div><small id="pDetails"></small><button hidden id="pOpen">Abrir ficha ACARS</button></div>'+
 '<footer><span class="amber">● ADS-B</span><span class="mint">● ACARS local</span><a href="https://www.adsb.lol/" target="_blank" rel="noopener">ADSB.lol · ODbL</a><span>Uso informativo</span></footer>';
document.body.append(panel);

const n=document.createElement('section');
n.id='notices';n.hidden=true;
n.innerHTML='<div class="pRow"><strong>NOTAM · Río de la Plata</strong><button id="backMap">Ver mapa</button></div><p>Cobertura parcial · Horas UTC. Revisá fechas y horarios de cada aviso. Solo informativo, no apto para planificar vuelos.</p><div class="zoneKey"><span style="color:#ff657e">● Restricción</span> <span style="color:#be99ff">● Paracaidismo</span> <span style="color:#ffac54">● Obstáculo</span> <span style="color:#57dcff">● Drones</span> <span style="color:#ffda60">● Otra actividad</span></div><p>Los puntos indican ubicaciones. Los contornos muestran límites aproximados. Línea discontinua para históricos. Sin coordenadas claras, el aviso queda en la lista.</p><a href="https://dinacia.gub.uy/ais" target="_blank" rel="noopener">Uruguay · DINACIA ↗</a><div id="uy"></div><a href="https://ais.anac.gob.ar/notam" target="_blank" rel="noopener">Argentina · ANAC ↗</a><div id="ar"></div><button id="nReload">Actualizar avisos</button>';
panel.append(n);
function add(parent,tag,t){
 const el=document.createElement(tag);el.textContent=t;parent.append(el);return el;
}

const zones=L.layerGroup(), located=new Map();
let visible=true;
const toggle=add(panel.querySelector('.mapFrame'),'button','NOTAM');
toggle.id='zoneToggle';
function displayZones(){
 if(visible)zones.addTo(map);else zones.remove();
 toggle.setAttribute('aria-pressed',String(visible));
 toggle.textContent=visible?'Ocultar NOTAM · '+located.size:'Mostrar NOTAM';
 toggle.hidden=!located.size;
}
toggle.hidden=true;
toggle.onclick=()=>{visible=!visible;displayZones()};
function geometry(item){
 const body=item.split(/Versión en Español:|Español ·/i)[0].toUpperCase();
 const coords=[...body.matchAll(/(?<!\d)(\d{2})(\d\d)(\d\d(?:[.,]\d+)?)S[\s/]*0(\d\d)(\d\d)(\d\d(?:[.,]\d+)?)W/g)];
 if(!coords.length||coords.length!==(body.match(/\dS/g)||[]).length||/\b(?:ARC|ARCO|AMDT|CORRECT|CORRIGE)\b/.test(body))return;
 const points=[];
 for(const m of coords){
 const [a,b,c,d,e,f]=m.slice(1).map(x=>Number(x.replace(',','.')));
 if(Math.max(b,c,e,f)>=60)return;
 const lat=a+b/60+c/3600,lon=d+e/60+f/3600;
 if(lat<29||lat>40||lon<51||lon>64)return;
 points.push([-lat,-lon]);
 }
 const rad=body.match(/\b(?:RDO|RADIO|RADIUS)\s*(\d+(?:[.,]\d+)?)\s*NM\b/);
 const nm=rad?Number(rad[1].replace(',','.')):0;
 if(points.length===2||nm>100||(!nm&&/\b(?:RDO|RADIO|RADIUS)\b/.test(body)))return;
 if(points.length>1){
 if(nm||!/(?:AREA|FLT UA|POLIGONO)/.test(body))return;
 for(let i=1;i<coords.length;i++)if(!/^[\s,-]*$/.test(body.slice(coords[i-1].index+coords[i-1][0].length,coords[i].index)))return;
 }
 const [kind,color]=/RESTRICT|RESTRING/.test(body)?['Restricción','#ff657e']:
 /PJE|PARACAID/.test(body)?['Paracaidismo','#be99ff']:
 /OBST|ANTENNA/.test(body)?['Obstáculo','#ffac54']:
 /FLT UA|DRON|RPAS/.test(body)?['Drones','#57dcff']:['Actividad','#ffda60'];
 return {kind,color,points,nm};
}
function plot(article,item,label,source){
 const g=geometry(item);
 if(!g)return;
 const {kind,color,points,nm}=g;
 const id=item.split(/\s/)[0];
 const key=label+'|'+id+JSON.stringify(points);
 const opts={color,weight:2,fillOpacity:.26,dashArray:source.startsWith('Histórico')?'4 4':null};
 const shape=points.length>1?L.polygon(points,opts):nm?L.circle(points[0],{...opts,radius:nm*1852}):null;
 const center=points.length>1?shape.getBounds().getCenter():points[0];
 const dot=L.circleMarker(center,{radius:7,color:'#102332',weight:2,fillColor:color,fillOpacity:1});
 const layers=L.featureGroup(shape?[shape,dot]:[dot]);
 const info=add(document.createDocumentFragment(),'div','');
 add(info,'strong',kind+' · '+id).style.color=color;
 add(info,'div',label+' · '+source);
 add(info,'div','Vigencia sin confirmar · UTC');
 add(info,'div',item).className='zoneText';
 layers.eachLayer(layer=>layer.bindPopup(info.cloneNode(true),{maxWidth:240,autoPanPaddingTopLeft:[14,60]}));
 const old=located.get(key);
 if(old)zones.removeLayer(old);
 located.set(key,layers);zones.addLayer(layers);displayZones();
 const btn=add(article,'button','Ver en mapa · '+kind+(nm?' · '+nm+' NM':''));
 btn.style.color=color;
 btn.onclick=()=>{
 visible=true;displayZones();$('backMap').click();
 if(shape)map.fitBounds(shape.getBounds(),{padding:[60,70],maxZoom:14,animate:false});
 else map.setView(center,14,{animate:false});
 dot.openPopup();
 };
}
function group(parent,label,items,source){
 for(const [key,layer] of located)if(key.startsWith(label+'|')){zones.removeLayer(layer);located.delete(key)}
 displayZones();
 const d=add(parent,'details','');
 add(d,'summary',label+' · '+(items.length?items.length+(items.length===1?' aviso':' avisos'):'Sin resultados confirmados'));
 for(const item of items)plot(add(d,'article',item),item,label,source);
}
const api='https://fico-tune-adsb.ficofrones.chatgpt.site/api/notam/';
async function query(k){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
 try{
 const r=await fetch(api+k,{signal:controller.signal,cache:'no-store'});
 if(!r.ok)throw Error(k);
 return k==='UY'?await r.arrayBuffer():await r.json();
 }finally{clearTimeout(timeout)}
}
async function uruguay(){
 const pdf=await import('./pdf.min.mjs');
 pdf.GlobalWorkerOptions.workerSrc=new URL('map/pdf.worker.min.mjs',location.href).href;
 const doc=await pdf.getDocument({data:await query('UY'),isEvalSupported:false,useSystemFonts:true}).promise;
 let lines=[];
 try{
 for(let i=1;i<=doc.numPages;i++){
 const page=await doc.getPage(i),content=await page.getTextContent();
 let y=-1;
 for(const item of content.items){
 if(!item.str)continue;
 if(Math.abs(item.transform[5]-y)>2)lines.push('');
 y=item.transform[5];lines[lines.length-1]+=item.str;
 }
 }
 }finally{await doc.destroy()}
 const groups={},date=lines.join(' ').match(/\d\d\/\d\d\/\d\d\s+\d\d:\d\d/)?.[0];
 let station='',current;
 for(let line of lines){
 line=line.trim().replace(/\s+/g,' ');
 if(!line||/^_+/.test(line))continue;
 const code=line.match(/ - (SU[A-Z]{2})$/)?.[1];
 if(code){station=code;current=null;continue}
 if(/^C\d+\/\d\d NOTAM/.test(line)&&station){
 current=[];(groups[station]??=[]).push(current);
 }
 if(current)current.push(line);
 }
 if(!date||!Object.keys(groups).length)throw Error('PIB');
 $('uy').textContent='';
 add($('uy'),'p','Boletín C · '+date+' UTC');
 for(const [code,label] of Object.entries({SUEO:'FIR Montevideo · incluye San José',SUMU:'Carrasco',SUAA:'Adami',SUCA:'Colonia',SUCM:'Carmelo',SULS:'Laguna del Sauce'})){
 group($('uy'),label+' · '+code,(groups[code]||[]).map(x=>x.join('\n')),'DINACIA · '+date);
 }
}
async function backup(k,label,el){
 try{
 const data=await (await fetch('map/anac.json')).json();
 const {rows,checked}=data[k];
 el.textContent='';
 add(el,'small','Histórico · '+new Date(checked).toISOString().slice(0,16).replace('T',' ')+' UTC · Vigencia sin confirmar');
 group(el,label,rows.map(x=>x.replace(/Versión en Español:/i,'\nEspañol · ')),'Histórico · '+checked.slice(0,16).replace('T',' '));
 }catch{el.textContent=label+' · Sin confirmar. Consultá ANAC.'}
}
async function argentina(k,label,el){
 const {body,checked}=await query(k);
 const template=document.createElement('template');template.innerHTML=body;
 const rows=[...template.content.querySelectorAll('#pibdata tr')].map(row=>{
 const fields=[...row.querySelectorAll('p')].map(x=>x.textContent.trim().replace(/\s+/g,' '));
 return fields.filter((_,i)=>i!==1&&i!==2).join('\n').replace(/Versión en Español:/i,'\nEspañol · ');
 }).filter(Boolean);
 if(!rows.length)throw Error(k);
 el.textContent='';group(el,label,rows,'ANAC · '+checked.slice(0,16).replace('T',' '));
 add(el,'small','Consulta · '+new Date(checked).toISOString().slice(0,16).replace('T',' ')+' UTC');
}
async function updateNotices(){
 zones.clearLayers();located.clear();displayZones();$('nReload').disabled=true;
 $('uy').textContent='Consultando boletín…';$('ar').textContent='';
 const tasks=[uruguay().catch(e=>{console.warn(e);$('uy').textContent='Boletín no disponible. Consultá DINACIA.'})];
 for(const [k,label] of Object.entries({AER:'Aeroparque',EZE:'Ezeiza',FDO:'San Fernando','-EF':'FIR Ezeiza'})){
 const el=add($('ar'),'div',label+' · Consultando…');
 tasks.push(backup(k,label,el).then(()=>argentina(k,label,el)).catch(()=>{}));
 }
 await Promise.allSettled(tasks);$('nReload').disabled=false;
}
$('nReload').onclick=updateNotices;
$('pNotam').onclick=()=>{n.hidden=false;n.scrollTop=0;$('backMap').focus();if(!$('nReload').disabled&&!located.size)updateNotices()};
$('backMap').onclick=()=>{n.hidden=true;$('pNotam').focus()};
const home=[-34.3375,-56.7136], center=[-34.55,-57.45];
let map,markers,chosen='',rxOnly=false,points=[],fetching=false,next=0,issue='',timer,oldOverflow,previous,lastTime=0;
const trails=new Map(),select=$('pSelect');
const fmt=(x,u='')=>Number.isFinite(x)?Math.round(x).toLocaleString('es-UY')+u:'—';
const clock=t=>new Date(t).toLocaleTimeString('es-UY',{hour12:false});
const clean=x=>String(x||'').replace(/[^A-Za-z0-9-]/g,'').slice(0,12);
const name=a=>clean(a.flight)||clean(a.r)||clean(a.hex).toUpperCase();
const validPoint=a=>Number.isFinite(a.lat)&&Number.isFinite(a.lon)&&Math.abs(a.lat)<86&&Math.abs(a.lon)<181;
function fit(){
 const w=map.getSize().x;
 map.fitBounds([[-35.27,-59.12],[-33.72,-55.63]],{paddingTopLeft:[16,54],paddingBottomRight:[16,34],animate:false});
 if(w>780)map.setView(center,8,{animate:false});
}
function init(){
 map=L.map('pMap',{zoomControl:false,zoomSnap:.25,minZoom:6,maxZoom:15,attributionControl:false,worldCopyJump:false,maxBounds:[[-40,-64],[-29,-51]]}).setView(center,7);
 L.control.attribution({prefix:false}).addTo(map);
 L.control.zoom({position:'bottomright'}).addTo(map);
 const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:15,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',keepBuffer:1}).addTo(map);
 tiles.on('tileerror',()=>{$('pMap').style.backgroundColor='#152f3e'});
 for(const km of [50,100,150,200])L.circle(home,{radius:km*1000,weight:1,opacity:.49,color:'#7fd8d6',fill:false,dashArray:'3 6',interactive:false}).addTo(map);
 for(const [loc,text,shift] of [[home,'San José de Mayo',0],[[-34.905,-56.165],'Montevideo',1],[[-34.604,-58.382],'Buenos Aires',0]]){
  L.marker(loc,{interactive:false,keyboard:false,zIndexOffset:-1200,icon:L.divIcon({className:'cityTag'+(loc===home?' home':''),iconSize:[116,19],iconAnchor:[58,4],html:'<i></i><span>'+text+'</span>'})}).addTo(map);
 }
 markers=L.layerGroup().addTo(map);
 map.on('moveend',draw);window.deckLayers?.(map);
 new ResizeObserver(()=>{if(!panel.hidden)map.invalidateSize()}).observe($('pMap'));
}
function list(){
 const byId=new Map();
 const now=Date.now();
 for(const a of points){
  if(now-a.at>120000||a.at>now+30000)continue;
  const f=window.flightAtlas.match(a);
  if(!rxOnly||f)byId.set(a.hex,{...a,f});
 }
 for(const f of window.flightAtlas.local()){
  if(!f.pos||!f.pos.source?.startsWith('ACARS')||now-f.pos.at>120000||!validPoint(f.pos)||Array.from(byId.values()).some(a=>a.f===f))continue;
  if(map.distance(center,[f.pos.lat,f.pos.lon])>287060)continue;
  const recent=k=>now-f.fields[k]?.at<120000?f.fields[k].v:undefined;
  byId.set(f.id,{...f.pos,hex:f.id,flight:f.flight,r:f.reg,f,gs:recent('gs'),alt_baro:recent('alt'),track:recent('track')});
 }
 return [...byId.values()].sort((a,b)=>Number(!!b.f)-Number(!!a.f)||name(a).localeCompare(name(b)));
}
function draw(){
 if(!map||panel.hidden)return;
 $('pMap').classList.toggle('closeUp',map.getZoom()>=8.75);
 const rows=list(),visible=rows.filter(a=>map.getBounds().contains([a.lat,a.lon]));
 markers.clearLayers();
 const bounds=$('pMap').getBoundingClientRect();
 const pixels=visible.map(a=>map.latLngToContainerPoint([a.lat,a.lon]));
 for(const label of document.querySelectorAll('#pMap .cityTag span')){
  const box=label.parentElement.getBoundingClientRect();
  const x=box.x-bounds.x+box.width/2,y=box.y-bounds.y;
  const places=[[0,0],[0,-41],[0,19],[0,-60],[32,0],[-32,0]];
  const offset=places.find(([dx,dy])=>x+dx>52&&x+dx<bounds.width-52&&!pixels.some(pt=>Math.abs(pt.x-x-dx)<62&&Math.abs(pt.y-y-21-dy)<21))||[0,0];
  if(box.width&&offset[1])L.polyline([[x,y+4],[x+offset[0],y+21+offset[1]]].map(pt=>map.containerPointToLatLng(pt)),{interactive:false,color:'#c0e5ea',weight:1.2,opacity:.85}).addTo(markers);
  label.style.position='relative';label.style.top=offset[1]+'px';label.style.left=offset[0]+'px';
 }
 const current=rows.find(a=>a.hex===chosen);
 if(!current)chosen='';
 const tag=lastTime?' · '+clock(lastTime):'';
 $('pState').textContent=issue||(lastTime||rows.length?visible.length+' en pantalla · '+rows.length+' en zona'+tag:'Consultando tráfico…');
 const options=rows.map(a=>new Option((a.f?'● ':'')+name(a)+' · '+(clean(a.r)||clean(a.t)),a.hex));
 if(document.activeElement!==select||!select.options.length)select.replaceChildren(new Option('Elegir avión',''),...options);
 select.value=chosen;
 for(const a of rows){
  const focused=a.hex===chosen,loc=[a.lat,a.lon],course=Number.isFinite(a.track)?a.track:null;
  const trail=trails.get(a.hex)||[];
  if(trail.length>1)L.polyline(trail.map(p=>[p.lat,p.lon]),{interactive:false,color:focused?'#7addff':a.f?'#43ffbe':'#ffce67',weight:focused?3:1.5,opacity:focused?.92:.56}).addTo(markers);
  const icon=course===null?'<circle cx="16" cy="16" r="6"/>':'<path d="M16 1 Q18 1 18 6 L18 12 30 19 30 22 18 18 17.6 25 22 29 22 31 16 29 10 31 10 29 14.4 25 14 18 2 22 2 19 14 12 14 6 Q14 1 16 1Z"/>';
  const show=focused||a.f||map.getZoom()>=9.5;
  const html='<svg viewBox="0 0 32 32" style="transform:rotate('+(course||0)+'deg)" fill="currentColor" stroke="#071625" stroke-width="1.1">'+icon+'</svg>'+(show?'<span>'+name(a)+(focused&&clean(a.r)&&clean(a.r)!==name(a)?' · '+clean(a.r):'')+'</span>':'');
  L.marker(loc,{title:name(a),alt:name(a),zIndexOffset:focused?3000:a.f?1400:0,icon:L.divIcon({className:'planeIcon'+(a.f?' rx':'')+(focused?' focusPlane':''),iconSize:[40,40],html})}).on('click',()=>choose(a.hex,false)).addTo(markers);
 }
 $('pOpen').hidden=!current?.f;
 $('pName').textContent=current?name(current):rxOnly?'ACARS local':'Aeronaves';
 $('pModel').textContent=current?[clean(current.r),clean(current.t)].filter(Boolean).join(' · '):'Radio de 155 NM';
 $('pNumbers').replaceChildren();
 if(!current){
  $('pDetails').textContent=rows.length?'Tocá un avión para ver sus datos.':rxOnly?'Sin posiciones ACARS recientes en la zona.':'Sin posiciones recientes. Se actualiza automáticamente.';
  return;
 }
 for(const [k,v] of [['Altitud',current.alt_baro==='ground'?'Tierra':fmt(current.alt_baro,' ft')],['Vel. suelo',fmt(current.gs,' kt')],['Derrota',fmt(current.track,'°')]]){
  const item=document.createElement('div'),l=document.createElement('small'),b=document.createElement('b');l.textContent=k;b.textContent=v;item.append(l,b);$('pNumbers').append(item);
 }
 $('pDetails').textContent=(current.f?'ACARS local · ':'')+fmt(map.distance(home,[current.lat,current.lon])/1000,' km de San José')+' · '+clock(current.at);
 $('pOpen').onclick=()=>{close();window.flightAtlas.show(current.f.id)};
}
function choose(id,pan){
 chosen=id;const a=list().find(x=>x.hex===id);
 if(a){
  const ll=[a.lat,a.lon],p=map.latLngToContainerPoint(ll);
  const crowded=list().some(x=>x.hex!==id&&map.latLngToContainerPoint([x.lat,x.lon]).distanceTo(p)<34);
  if(crowded||pan)map.setView(ll,Math.min(14,Math.max(8,map.getZoom()+(crowded?1.5:0))));
 }
 draw();
}
async function refresh(){
 if(panel.hidden||document.hidden)return;
 draw();
 if(fetching||Date.now()<next)return;
 fetching=true;next=Date.now()+60000;
 try{
  const r=await fetch('https://fico-tune-adsb.ficofrones.chatgpt.site/api/plata',{cache:'no-store',signal:AbortSignal.timeout(12000),referrerPolicy:'no-referrer'});
  if(r.status===429){next=Date.now()+Math.max(60,Number(r.headers.get('Retry-After'))||900)*1000;throw Error('Cuota ADS-B agotada');}
  if(!r.ok)throw Error();
  const data=await r.json(),stamp=data.now<1e11?data.now*1000:data.now;
  if(!Number.isFinite(stamp)||Math.abs(Date.now()-stamp)>120000)throw Error('Fuente sin actualizar');
  points=data.ac.filter(a=>validPoint(a)&&Number.isFinite(a.seen_pos)&&/^[a-f0-9]{6}$/i.test(a.hex)).map(a=>({...a,at:stamp-a.seen_pos*1000}));
  for(const a of points){
   const prev=trails.get(a.hex)||[],tail=prev.at(-1);
   if(!tail||a.at>tail.at)trails.set(a.hex,[...(tail&&a.at-tail.at<180000&&tail.flight===a.flight?prev:[]),a].slice(-12));
  }
  for(const [key,hist] of trails)if(stamp-hist.at(-1).at>180000)trails.delete(key);
  issue='';lastTime=stamp;
 }catch(e){issue=(e.message==='Cuota ADS-B agotada'||e.message==='Fuente sin actualizar'?e.message:'Sin actualización ADS-B')+' · Reintento automático';}
 finally{fetching=false;draw();}
}
function open(){
 if(!panel.hidden)return;
 previous=document.activeElement;oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';panel.hidden=false;
 if(!map){init();fit()}else map.invalidateSize();window.deckLayers?.(map);
 $('pClose').focus();refresh();timer=setInterval(refresh,10000);
}
function close(){
 if(panel.hidden)return;
 panel.hidden=true;document.body.style.overflow=oldOverflow;clearInterval(timer);previous?.focus();
}
function showRadio(){
 close();
 $('linkPanel').hidden=false;
 $('linkPill').setAttribute('aria-expanded','true');
 window.scrollTo(0,0);
}
$('pBle').onclick=showRadio;
if(/\/radio-ble(?:-264)?\.html$/.test(location.pathname)){
 window.FicoSections.selectModule('acars',{source:'radio'});
 showRadio();
}
$('pClose').onclick=close;$('pFit').onclick=fit;
$('pCities').onchange=e=>{
 const loc={sj:home,mvd:[-34.87,-56.14],ba:[-34.63,-58.43]}[e.target.value];
 if(loc)map.setView(loc,10);
 e.target.value='';
};
$('pRx').onclick=()=>{rxOnly=!rxOnly;$('pRx').setAttribute('aria-pressed',String(rxOnly));draw()};
select.onchange=()=>choose(select.value,true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')n.hidden?close():$('backMap').click()});
document.addEventListener('visibilitychange',refresh);
$('btnPlata').onclick=open;
const direct=location.pathname.endsWith('/mapa-notam.html');
window.activePlata=()=>map;
const atlas=location.pathname.endsWith('/zonas.html');
if(atlas||direct||location.pathname.endsWith('/mapa.html')||location.hash==='#mapa'){
 window.FicoSections.selectModule('acars',{source:'radio'});
 open();if(direct)$('pNotam').click();else if(atlas)updateNotices();
}
})();
