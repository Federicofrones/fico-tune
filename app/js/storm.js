(()=>{
'use strict';
window.initStorm=(map,frame,menu)=>{
 const $=id=>document.getElementById(id);
 const base='https://fico-tune-adsb.ficofrones.chatgpt.site/api/wx/';
 const clock=t=>new Date(t).toLocaleString('es-UY',{timeZone:'America/Montevideo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
 const labels={alerts:'Avisos de INUMET',glm:'Rayos · GLM',ir:'Nubes · GOES-19',precip:'Lluvia estimada',wind:'Viento a 10 m'};
 const state={},layers={},pending=new Set();
 const box=document.createElement('div');box.className='stormOptions';
 for(const [id,label] of Object.entries(labels))box.insertAdjacentHTML('beforeend','<label><input type="checkbox" id="wx'+id+'"> '+label+'</label><small id="time'+id+'"></small>');
 box.insertAdjacentHTML('beforeend','<small>Hora de Uruguay · posición aproximada. Nubes y rayos no miden lluvia.</small><a href="https://www.inumet.gub.uy/alerta" target="_blank" rel="noopener">INUMET · avisos ↗</a><a href="https://www.inumet.gub.uy/tiempo/satelite" target="_blank" rel="noopener">Satélite original ↗</a><a href="https://open-meteo.com/" target="_blank" rel="noopener">Modelo · Open-Meteo CC BY 4.0 ↗</a>');
 menu.querySelector('summary').after(box);
 const pill=document.createElement('button');pill.id='wxPill';frame.append(pill);
 const toggled=id=>$('wx'+id).checked;
 const alpha=document.createElement('div');
 alpha.className='wxAlpha';
 alpha.innerHTML='<label>Opacidad de nubes <output id="wxPct"></output></label><input id="wxOpacity" aria-label="Opacidad de nubes" type="range" min="5" max="100" step="5">';
 $('timeir').after(alpha);
 const slider=$('wxOpacity');
 slider.value=localStorage.getItem('stormOpacity')||65;
 const opacity=()=>Number(slider.value)/100;
 let latest=0,historyLayer=null,job=0,timer=null;
 slider.oninput=()=>{
  $('wxPct').textContent=slider.value+' %';
  layers.ir?.setOpacity(opacity());historyLayer?.setOpacity(opacity());
  localStorage.setItem('stormOpacity',slider.value);
 };
 slider.oninput();
 const bar=document.createElement('div');bar.className='wxBar';
 const play=document.createElement('button');play.id='wxPlay';play.textContent='▶ 1 h';play.title='Reproducir nubes de la última hora';
 bar.append(pill,play);frame.append(bar);
 const caption=document.createElement('div');caption.id='wxCaption';caption.hidden=true;frame.append(caption);
 const cache=new Map();
 function stop(){
  job++;clearInterval(timer);timer=null;
  historyLayer?.remove();historyLayer=null;
  if(toggled('ir')&&layers.ir)layers.ir.addTo(map);
  play.textContent='▶ 1 h';caption.hidden=true;
 }
 async function animate(){
  if(timer!==null){stop();return}
  const id=++job;
  timer=-1;play.textContent='■ Salir';menu.open=false;
  caption.hidden=false;caption.textContent='Buscando imágenes GOES…';
  const times=Array.from({length:7},(_,i)=>latest-(6-i)*600000);
  for(const t of cache.keys())if(!times.includes(t))cache.delete(t);
  let cursor=0,done=0;
  async function load(){
   while(cursor<times.length&&job===id){
    const t=times[cursor++];
    if(!cache.has(t)){
     try{
      const [image]=await satellite('ir',t);
      if(job!==id)return;
      cache.set(t,image);
     }catch{}
    }
    if(job===id)caption.textContent='Nubes GOES · '+(++done)+' / 7';
   }
  }
  await Promise.all([load(),load()]);
  if(job!==id)return;
  const list=times.filter(t=>cache.has(t));
  if(list.length<2){caption.textContent='Historial insuficiente · tocá Salir';return}
  layers.ir?.remove();
  let index=0;
  function step(){
   const t=list[index];
   historyLayer?.remove();historyLayer=cache.get(t).setOpacity(opacity()).addTo(map);
   caption.textContent='Nubes '+clock(t).slice(-5)+' · '+(index+1)+'/'+list.length+' · Solo nubes en reproducción';
   index=(index+1)%list.length;
  }
  step();timer=setInterval(step,1250);
 }
 play.onclick=animate;
 new MutationObserver(()=>{if($('plata').hidden)stop()}).observe($('plata'),{attributes:true,attributeFilter:['hidden']});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
 function status(id,txt){
  state[id]=txt;$('time'+id).textContent=txt;
  const keys=Object.keys(labels).filter(toggled);
  pill.hidden=!keys.length;
  pill.textContent='◷ Horarios'+(keys.some(k=>state[k]?.startsWith('Sin datos'))?' !':'');
  play.hidden=!toggled('ir')||!latest;
  alpha.hidden=!toggled('ir');
  bar.hidden=!keys.length;
 }
 pill.onclick=()=>{menu.open=true;menu.scrollTop=0};
 const pane=(name,z)=>{map.createPane(name);map.getPane(name).style.cssText='z-index:'+z+';pointer-events:none'};
 pane('infrarrojo',310);pane('descargas',425);pane('localWx',450);
 async function get(url){
  const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(23000)});
  if(!r.ok)throw Error('Sin respuesta');
  return r;
 }
 // The INUMET products are rectangular latitude/longitude charts. Convert each row to Web Mercator.
 async function satellite(id,stamp){
  const r=await get(base+id+(stamp?'/'+stamp:'')),t=Date.parse(r.headers.get('X-Observation'));
  if(!Number.isFinite(t)||(stamp?t!==stamp:Date.now()-t>3600000))throw Error();
  const img=new Image(),url=URL.createObjectURL(await r.blob());
  try{img.src=url;await img.decode()}finally{URL.revokeObjectURL(url)}
  const glm=id==='glm',top=glm?48:45,bottom=glm?745:820;
  if(img.width!==1001||img.height!==(glm?779:914))throw Error('Formato cambiado');
  const canvas=document.createElement('canvas');canvas.width=930;canvas.height=bottom-top;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const north=glm?-25:-20,south=glm?-40:-45,west=glm?-65:-75,east=-45;
  const proj=lat=>map.project([lat,0],8).y,y1=proj(north),y2=proj(south);
  for(let y=0;y<canvas.height;y++){
   const lat=map.unproject([0,y1+(y+.5)*(y2-y1)/canvas.height],8).lat;
   const sy=top+Math.floor((north-lat)/(north-south)*(bottom-top));
   ctx.drawImage(img,46,sy,930,1,0,y,930,1);
  }
  const data=ctx.getImageData(0,0,canvas.width,canvas.height),a=data.data;
  for(let i=0;i<a.length;i+=4){
   const hi=Math.max(a[i],a[i+1],a[i+2]),lo=Math.min(a[i],a[i+1],a[i+2]);
   const x=(i/4)%930,y=Math.floor(i/3720);
   if(glm){if(hi-lo<60||hi<90||(x>785&&y>535)||(x<225&&y<110))a[i+3]=0}
   else a[i+3]=(x<225&&y<110)?0:hi-lo>34?185:Math.round(hi*.42);
  }
  if(glm){
   const group=L.layerGroup(),bins=new Map();
   for(let y=1;y<canvas.height;y+=2)for(let x=1;x<930;x+=2){
    const i=(y*930+x)*4;
    if(!a[i+3])continue;
    const key=Math.floor(x/18)+','+Math.floor(y/18);
    const rank=a[i+2]>a[i]?2:a[i+1]>100?1:0;
    const cell=bins.get(key)||{count:0,rank:3};
    cell.count++;
    if(rank<cell.rank){cell.x=x;cell.y=y;cell.rank=rank}
    bins.set(key,cell);
   }
   const placed=[];
   for(const c of [...bins.values()].sort((a,b)=>a.rank-b.rank||b.count-a.count)){
    if(c.count<3||placed.some(p=>Math.hypot(p.x-c.x,p.y-c.y)<21))continue;
    const lat=map.unproject([0,y1+c.y*(y2-y1)/canvas.height],8).lat;
    const lon=west+c.x*(east-west)/930;
    if(lat< -40||lat> -29||lon< -64||lon> -51)continue;
    placed.push(c);
    const color=['#fff69a','#ffb44e','#94cfff'][c.rank];
    L.marker([lat,lon],{pane:'descargas',interactive:false,keyboard:false,icon:L.divIcon({className:'wxBolt',iconSize:[14,19],html:'<svg viewBox="0 0 16 22"><path fill="'+color+'" stroke="#263245" stroke-width="1.1" d="M9 1 1 13h6l-2 8L15 8H9l3-7Z"/></svg>'})}).addTo(group);
   }
   return [group,clock(t)+' · Zonas aproximadas, no rayos individuales. Amarillo <15 min, naranja 15–30, azul 30–45 antes de la imagen.'];
  }
  ctx.putImageData(data,0,0);
  const layer=L.imageOverlay(canvas.toDataURL(),[[south,west],[north,east]],{opacity:opacity(),pane:'infrarrojo',interactive:false,attribution:'<a href="https://www.inumet.gub.uy/tiempo/satelite" target="_blank">INUMET · GOES-19</a>'});
  if(!stamp){latest=t;cache.set(t,layer);for(const key of cache.keys())if(key<t-3600000)cache.delete(key)}
  return [layer,(Date.now()-t>1800000?'Anterior ':'')+clock(t)+' · Infrarrojo · banda 13'];
 }
 async function alerts(){
  const data=await (await get(base+'alerts')).json();
  if(!Array.isArray(data.warnings)||Date.now()-Date.parse(data.checked)>900000)throw Error();
  const group=L.layerGroup();
  const local=s=>Date.parse(s.replace(' ','T')+'-03:00');
  const rows=data.warnings.filter(w=>local(w.from)<=Date.now()&&local(w.to)>Date.now());
  for(const w of rows){
   for(const polygon of w.polygons||[]){
    if(!Array.isArray(polygon)||polygon.length<3||!polygon.every(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng)))continue;
    const detail=document.createElement('div');detail.className='wxDetail';
    detail.textContent='INUMET · '+w.title+'\n'+w.from+' · Actualización o fin '+w.to+'\n'+w.description+'\n'+w.areas;
    L.polygon(polygon.map(p=>[p.lat,p.lng]),{color:({2:'#ffdc49',3:'#ff962e',4:'#ff4255'})[w.level]||'#e0e6ff',weight:2,fillOpacity:.09}).bindPopup(detail,{maxWidth:245}).addTo(group);
   }
  }
  return [group,(rows.length?rows.length+(rows.length===1?' aviso UY':' avisos UY'):'Sin avisos confirmados')+' · Consulta '+clock(data.checked)+' · '+rows.map(w=>w.title+' '+w.from+' → '+w.to).join(' / ')];
 }

 const sites=[[-34.3375,-56.7136,'San José de Mayo'],[-34.91,-56.17,'Montevideo'],[-34.61,-58.38,'Buenos Aires'],[-34.47,-57.84,'Colonia'],[-34.26,-55.95,'Florida'],[-33.38,-56.52,'Durazno'],[-33.53,-58.22,'Dolores'],[-34.95,-54.95,'Punta del Este'],[-34.38,-55.24,'Minas'],[-35.36,-57.13,'Río de la Plata'],[-34.87,-57.88,'La Plata']];
 let forecast,expire=0;
 async function model(){
  if(!forecast||Date.now()>expire){
   const url='https://api.open-meteo.com/v1/forecast?latitude='+sites.map(p=>p[0]).join(',')+'&longitude='+sites.map(p=>p[1]).join(',')+'&current=precipitation,wind_speed_10m,wind_direction_10m&timeformat=unixtime&wind_speed_unit=kn';
   expire=Date.now()+600000;
   forecast=get(url).then(r=>r.json()).catch(e=>{forecast=null;throw e});
  }
  const data=await forecast;
  if(!Array.isArray(data)||data.length!==sites.length||Math.abs(Date.now()-data[0].current.time*1000)>3600000)throw Error();
  const g=L.layerGroup();
  data.forEach(({current:c},i)=>{
   const [lat,lon,city]=sites[i],v=c.wind_speed_10m,d=c.wind_direction_10m,p=c.precipitation;
   const wind=toggled('wind')&&Number.isFinite(v)&&Number.isFinite(d);
   if(!wind&&!(toggled('precip')&&Number.isFinite(p)))return;
   const color=v<10?'#90ffdf':v<20?'#7bdcff':v<30?'#ffd066':'#ff8977';
   const html=wind?'<svg viewBox="0 0 24 24" style="transform:rotate('+d+'deg)"><path d="M12 2v18m-6-7 6 7 6-7" stroke="'+color+'" stroke-linecap="round" stroke-width="3" fill="none"/></svg>':'<em></em>';
   L.marker([lat,lon],{pane:'localWx',title:city,alt:city,icon:L.divIcon({className:'wxValue',html,iconSize:[32,32]})}).bindPopup(city+' · modelo '+clock(c.time*1000)+'<br>Viento a 10 m desde '+(d??'—')+'° · '+(v??'—')+' kt<br>Precipitación '+(p??'—')+' mm en '+c.interval/60+' min').addTo(g);
  });
  if(!g.getLayers().length)throw Error();
  return [g,clock(data[0].current.time*1000)+' · Tocá una localidad. Modelo · mm en '+data[0].current.interval/60+' min / kt'];
 }
 async function update(k){
  if(k==='ir'&&timer!==null){if(toggled('ir'))return;stop()}
  const ids=k==='model'?['precip','wind']:[k];
  const enabled=()=>ids.some(toggled);
  for(const id of ids)if(!toggled(id))status(id,'');
  if(!enabled()){layers[k]?.remove();return}
  if(pending.has(k)||$('plata').hidden||document.hidden)return;
  pending.add(k);
  const report=msg=>ids.filter(toggled).forEach(id=>status(id,msg));
  report('Consultando…');
  try{
   const [group,msg]=await (k==='model'?model():k==='alerts'?alerts():satellite(k));
   layers[k]?.remove();
   if(enabled()){layers[k]=group.addTo(map);report(msg)}
  }catch{if(k==='ir')latest=0;layers[k]?.remove();report('Sin datos · Revisá la fuente')}
  finally{pending.delete(k)}
 }
 $('timewind').insertAdjacentHTML('afterend','<small>Flechas en kt · verde &lt;10, celeste 10–19, amarillo 20–29, coral ≥30. Tocá para ver valores.</small>');
 const refresh=()=>['alerts','ir','glm','model'].forEach(update);
 for(const id of Object.keys(labels)){
  const b=$('wx'+id);
  b.checked=/\/(tormentas|clima)\.html$/.test(location.pathname)&&['alerts','glm','ir'].includes(id);
  b.onchange=()=>update(['precip','wind'].includes(id)?'model':id);
 }
 window.refreshStorm=refresh;
 document.addEventListener('visibilitychange',refresh);
 setInterval(refresh,300000);refresh();
};
})();

