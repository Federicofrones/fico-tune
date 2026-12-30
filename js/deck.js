(()=>{
'use strict';
const $=id=>document.getElementById(id), root=$('secFlights'), one=s=>root.querySelector(s);
const make=(tag,cls,txt='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=txt;return el};
const controls=one('.av'),card=$('airName').parentElement;
controls.insertAdjacentHTML('afterbegin','<div class="drow"><strong>ACARS · RX</strong><span id="dTotal"></span><button id="dTheme"></button></div><progress id="dProgress" value="0" max="1"></progress>');
controls.querySelector(':scope > strong').hidden=true;
const settings=make('details','settings');
settings.innerHTML='<summary>Recepción y servicios · v3.2</summary>';
for(const x of [...controls.children])if(x.matches('label,small:not(#airStatus):not(#airError),#airNet'))settings.append(x);
settings.insertAdjacentHTML('beforeend','<label><input type="checkbox" id="dLookup"> Ruta, compañía y modelo</label><small>Envía el indicativo y, si existe, el código ICAO del avión a <a href="https://www.adsbdb.com/" target="_blank" rel="noopener">adsbdb</a>. El logo se consulta por aerolínea en Google.</small><label><input type="checkbox" id="dAlert"> Avisos de vuelos nuevos</label>');
controls.append(settings);
for(const key of ['dLookup','dAlert']){
 $(key).checked=(localStorage.getItem(key)??(key==='dAlert'?'yes':'no'))==='yes';
 $(key).onchange=()=>{localStorage.setItem(key,$(key).checked?'yes':'no');window.flightAtlas.redraw()};
}
const notice=make('button','flightNotice');notice.hidden=true;notice.setAttribute('aria-live','polite');document.body.append(notice);
let hide;
window.deckNotify=f=>{
 if(!$('dAlert').checked)return;
 notice.textContent='✈  Nuevo vuelo · '+f.flight+' · '+f.reg+'  ›';notice.hidden=false;
 notice.onclick=()=>{notice.hidden=true;if(!$('plata').hidden)$('pClose').click();window.flightAtlas.show(f.id);tab('radar');scrollTo(0,0)};
 clearTimeout(hide);hide=setTimeout(()=>notice.hidden=true,7500);
};
window.deckProgress=(i,n)=>{$('dProgress').max=n||1;$('dProgress').value=i;$('dProgress').hidden=!n};
window.deckProgress(0,0);
let mode=localStorage.getItem('deckTheme')||'Auto';
function theme(){
 const hour=+new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:'America/Montevideo'}).format(new Date());
 document.body.classList.toggle('dLight',mode==='Día'||(mode==='Auto'&&hour>=7&&hour<19));
 $('dTheme').textContent=mode==='Auto'?'◐ Auto':mode==='Día'?'☀ Día':'☾ Noche';
}
$('dTheme').onclick=()=>{mode=({Auto:'Día',Día:'Noche',Noche:'Auto'})[mode];localStorage.setItem('deckTheme',mode);theme()};
theme();setInterval(theme,60000);
const tabs=make('div','dtabs');
for(const [k,t] of Object.entries({radar:'Radar',plane:'Ficha',engine:'Motores',msg:'Mensajes'})){
 const b=make('button','',t);b.dataset.key=k;b.onclick=()=>tab(k);tabs.append(b);
}
function tab(k){
 root.dataset.tab=k;
 for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.key===k));
}
card.before(tabs);tab('radar');
const age=make('div','observation');$('airMeta').after(age);
const plane=make('div','profile');
plane.innerHTML='<div class="drow"><img id="dLogo" alt="" hidden><strong id="dCarrier"></strong></div><div id="dArt"></div><div id="dType"></div><div id="dRoute"></div><small id="dHint"></small><button id="dOptions">Servicios de vuelo ›</button>';
one('.flightDeck').before(plane);
$('dOptions').onclick=()=>{settings.open=true;settings.scrollIntoView({block:'center'})};
const meters=make('div','dMeters');plane.append(meters);
function gauges(f){
 meters.replaceChildren();
 for(const [key,label,unit,scale] of [['alt','Altitud','ft',50000],['gs','Velocidad','kt',600],['track','Derrota','°',360]]){
  const v=f?.fields[key]?.v;
  const meter=make('div','');
  const amount=Number.isFinite(v)?Math.min(100,Math.max(0,v/scale*100)):0;
  meter.innerHTML='<svg viewBox="0 0 100 54" fill="none" stroke-width="6" stroke-linecap="round"><path stroke="var(--line)" d="M6 49A44 44 0 0 1 94 49"/><path stroke="var(--mint)" pathLength="100" stroke-dasharray="'+amount+' 101" d="M6 49A44 44 0 0 1 94 49"/></svg>';
  meter.append(make('b','',v==null?'—':String(Math.round(v))),make('small','',label+' · '+unit));meters.append(meter);
 }
}
const graphs=make('div','graphs');$('airGrid').after(graphs);
$('airRaw').parentElement.classList.add('rawdata');
root.append($('airExample'),$('airExport'));
const dock=make('nav','deckDock');dock.setAttribute('aria-label','Accesos principales');
for(const [name,d,action] of [
 ['Vuelos','M12 2l2 2v5l8 5v2l-8-2v5l3 2v1l-5-1-5 1v-1l3-2v-5l-8 2v-2l8-5V4Z',()=>{window.FicoSections.selectModule('acars',{source:'radio'});tab('radar');scrollTo(0,0)}],
 ['Mapa','M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17M15 5v17',()=>$('btnPlata').click()],
 ['Radio','M4 8h16v13H4zM4 8l15-6M7 12h10M8 16h2M14 16h3',()=>{if($('linkPanel').hidden)$('linkPill').click();scrollTo(0,0)}],
 ['Menú','M3 6h18M3 12h18M3 18h18',()=>{$('btnMenu').click();scrollTo(0,0)}]
]){
 const b=make('button','');b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="'+d+'"/></svg>'+name;b.onclick=action;dock.append(b);
}
document.body.append(dock);
const active=()=>{document.body.classList.toggle('dActive',!root.hidden);dock.hidden=root.hidden};
new MutationObserver(active).observe(root,{attributes:true,attributeFilter:['hidden']});active();
function illustration(code){
 const wide=/^(A3[3458]|B7[478])/.test(code),regional=/^(E1|E2|CRJ|AT)/.test(code),prop=/^AT/.test(code);
 if(!/^(A3|B3|B7|E1|E2|CRJ|AT)/.test(code)||/^(A34|A38|B74)/.test(code))return '';
 const length=({B38M:311,B39M:330,B738:309,B737:289,A319:273,A320:301,A321:332,A20N:301,A21N:332,E190:285,E195:299})[code]||(wide?340:regional?255:302);
 return '<svg viewBox="0 0 400 122" aria-hidden="true"><g transform="translate('+((400-length)/2)+' 0)" fill="currentColor">'+
 '<path opacity=".45" d="M110 63L190 21H205L160 63Z"/><path d="M3 71Q4 64 17 60Q29 48 49 48H'+(length-60)+'l29-39h14l-4 40 20 5-9 8-62 17H32Q3 79 3 71"/>'+
 '<path fill="var(--dc)" d="M20 60l11-7h14v7Z"/>'+Array.from({length:Math.floor((length-110)/8)},(_,i)=>'<rect height="4" width="3" x="'+(54+i*8)+'" y="56" rx="1" fill="var(--dc)"/>').join('')+
 '<path fill="var(--dc)" opacity=".34" d="M14 71H'+(length-46)+'l-32 8H39Z"/><path fill="var(--mint)" stroke="var(--dc)" d="M115 68l96 38 19 1-12-7-63-32Z"/>'+
 '<rect x="104" y="73" width="'+(wide?51:39)+'" height="'+(wide?25:17)+'" rx="7" stroke="var(--dc)"/><ellipse cx="108" cy="82" rx="4" ry="8" fill="var(--dc)"/>'+(prop?'<path stroke="currentColor" stroke-width="3" d="M102 53v58"/>':'')+'</g></svg>';
}
let requestKey='',info=null,seq=0;
function profile(f){
 const call=f?.key?.split('|')[1]||'',hex=f?.icao||'',allowed=$('dLookup').checked&&f?.validAt&&/^[A-Z]{2,3}\d+[A-Z]?$/.test(call);
 const key=allowed?call+'/'+hex:'';
 if(key!==requestKey){
  requestKey=key;info=null;const id=++seq;
  if(key){
   const url=/^[a-f0-9]{6}$/i.test(hex)?'aircraft/'+hex+'?callsign='+call:'callsign/'+call;
   fetch('https://api.adsbdb.com/v0/'+url,{referrerPolicy:'no-referrer',signal:AbortSignal.timeout(9000)}).then(r=>r.json()).then(v=>v.response).catch(()=>null).then(v=>{
    if(id===seq){info=v||{};profile(f)}
   });
  }
 }
 const route=info?.flightroute,airline=route?.airline,ac=info?.aircraft;
 const code=String(f?.id==='demo'?'B38M':f?.model||ac?.icao_type||'').toUpperCase();
 $('dCarrier').textContent=airline?.name||f?.flight||'Esperando vuelo';
 const logo=$('dLogo'),iata=airline?.iata;
 logo.hidden=!/^[A-Z0-9]{2}$/.test(iata||'');
 if(!logo.hidden&&logo.dataset.iata!==iata){logo.dataset.iata=iata;logo.onerror=()=>{logo.hidden=true;delete logo.dataset.iata};logo.referrerPolicy='no-referrer';logo.src='https://www.gstatic.com/flights/airline_logos/70px/'+iata+'.png'}
 $('dArt').innerHTML=illustration(code);
 $('dType').textContent=[code,ac?.type,$('dArt').firstChild?'Silueta orientativa':''].filter(Boolean).join(' · ')||'Modelo sin identificar';
 const airport=a=>[a.iata_code||a.icao_code,a.municipality||a.name].filter(Boolean).join(' ');
 $('dRoute').textContent=route?.origin&&route?.destination?airport(route.origin)+' → '+airport(route.destination):'Origen y destino sin confirmar';
 $('dHint').textContent=!$('dLookup').checked?'Activá la consulta de ruta y modelo en Servicios de vuelo.':!key?'Esperando indicativo válido':!info?'Consultando…':route?'Ruta habitual según adsbdb · puede variar':'Sin coincidencia de ruta en adsbdb';
}
function chart(f,k,label){
 const box=make('div','trend'),a=f?.series?.[k]||[];
 box.append(make('strong','',label));
 if(a.length<2){box.append(make('small','','Se necesitan dos lecturas'));return box}
 const v=a.map(x=>x[1]),min=Math.min(...v),max=Math.max(...v),start=a[0][0],end=a.at(-1)[0];
 const points=a.map(([t,y])=>[3+294*(t-start)/(end-start),max===min?29:54-50*(y-min)/(max-min)].join(',')).join(' ');
 const plot=make('div','');plot.innerHTML='<svg viewBox="0 0 300 58"><polyline points="'+points+'" stroke="currentColor" fill="none" stroke-width="2"/></svg>';
 const time=t=>new Date(t).toLocaleTimeString('es-UY',{hour12:false});
 box.append(plot,make('small','',time(start)+' – '+time(end)+' · mín '+min+' · máx '+max));return box;
}
window.deckUpdate=(f,list)=>{
 $('dTotal').textContent=list.reduce((n,x)=>n+x.messages.length,0)+' mensajes';
 const latest=f?.pos||f?.fields.alt||f?.fields.gs;
 age.hidden=!latest||f?.id==='demo';
 if(!age.hidden){
  const old=Date.now()-latest.at>120000;
  age.classList.toggle('historic',old);
  age.textContent=(f.pos?'Posición ':'Lectura ')+(latest.source||'ADS-B')+(old?' · histórica':'')+' · '+new Date(latest.at).toLocaleTimeString('es-UY',{hour12:false});
 }
 profile(f);gauges(f);graphs.replaceChildren(chart(f,'alt','Altitud · ft'),chart(f,'gs','Velocidad · kt'));
};
window.flightAtlas.redraw();
if(location.pathname.endsWith('/cabina.html'))window.FicoSections.selectModule('acars',{source:'radio'});

window.deckLayers=map=>{
 if($('dLayers')){window.refreshStorm?.();if($('dRain').checked)$('dRain').onchange();return;}
 const frame=map.getContainer().parentElement;
 const menu=make('details','');menu.id='dLayers';
 menu.innerHTML='<summary>Capas</summary><label><input type="checkbox" id="dRain"> Radar · cobertura parcial</label><small id="rainTime"></small><a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer ↗</a><label><input type="checkbox" id="dATS"> Aerovías</label><label><input type="checkbox" id="dFixes"> Puntos de navegación</label><small>5 tramos de Uruguay · referencia estática</small><a target="_blank" rel="noopener" href="https://dinacia.gub.uy/sites/default/files/aip/2026-05/Enr3%20%286%29.pdf">DINACIA · ENR 3 ↗</a><small>Uso informativo · cobertura parcial</small>';
 frame.append(menu);window.initStorm?.(map,frame,menu);
 const paths=L.layerGroup(),navPoints=L.layerGroup(),fixes={CRR:[344957.8,560130.5],LDS:[345129.9,550530.2],DORVO:[344258,573102],TOKAM:[344653,564256],LUCIO:[350318,555218],DAGUS:[350217,560725],UGIMI:[345858,565302],MONSA:[342056,561053],ASIVA:[335026,562035],DRACA:[342524,562227],TESAD:[333931,570052],KOSPI:[344202,563856],NEMAS:[343503,571111],SUCA:[342705,574601]};
 const decimal=n=>-(Math.floor(n/10000)+Math.floor(n%10000/100)/60+n%100/3600);
 for(const [key,p] of Object.entries(fixes))fixes[key]=p.map(decimal);
 for(const [route,names] of Object.entries({A305:'DORVO TOKAM CRR LDS',A306:'LDS LUCIO DAGUS UGIMI',W19:'CRR MONSA ASIVA',W25:'CRR DRACA TESAD',W29:'CRR KOSPI NEMAS SUCA'})){
  L.polyline(names.split(' ').map(k=>fixes[k]),{weight:1.2,opacity:.52,color:'#97e4ee'}).bindPopup(route+' · '+names).addTo(paths);
 }
 for(const [name,p] of Object.entries(fixes)){
  L.marker(p,{icon:L.divIcon({className:'fixTag',html:'<i></i><span>'+name+'</span>',iconSize:[20,20]})}).bindPopup(name+' · DINACIA ENR 3').addTo(navPoints);
 }
 const zoom=()=>frame.classList.toggle('fixNames',map.getZoom()>=9);zoom();map.on('zoomend',zoom);
 $('dFixes').onchange=e=>e.target.checked?navPoints.addTo(map):navPoints.remove();
 $('dATS').onchange=e=>e.target.checked?paths.addTo(map):paths.remove();
 let layer,loading=false;
 map.createPane('rainRadar');map.getPane('rainRadar').style.cssText='z-index:340;pointer-events:none';
 async function rain(){
  if(!$('dRain').checked){layer?.remove();$('rainTime').textContent='';return}
  if(loading||$('plata').hidden||document.hidden)return;
  loading=true;
  try{
   $('rainTime').textContent='Consultando radar…';
   const res=await fetch('https://api.rainviewer.com/public/weather-maps.json',{signal:AbortSignal.timeout(12000)});
   const data=await res.json(),last=data.radar.past.at(-1);
   if(!$('dRain').checked)return;
   if(!/^\/v2\/radar\/[a-z0-9]+$/.test(last.path)||!Number.isFinite(last.time))throw Error();
   layer?.remove();
   const stamp=(Date.now()-last.time*1000>1200000?'Anterior · ':'')+new Date(last.time*1000).toLocaleString('es-UY',{hour12:false});
   $('rainTime').textContent=stamp+' · cobertura parcial';
   layer=L.tileLayer('https://tilecache.rainviewer.com'+last.path+'/256/{z}/{x}/{y}/2/1_1.png',{pane:'rainRadar',opacity:.74,maxNativeZoom:7,maxZoom:15,attribution:'<a href="https://www.rainviewer.com/" target="_blank">RainViewer</a> '+stamp});
   layer.on('tileerror',()=>{$('rainTime').textContent='Radar incompleto · '+stamp});layer.addTo(map);
  }catch{layer?.remove();$('rainTime').textContent='Radar sin actualizar'}
  finally{loading=false}
 }
 $('dRain').onchange=rain;setInterval(rain,600000);
};
if(window.activePlata?.())window.deckLayers(window.activePlata());
})();
