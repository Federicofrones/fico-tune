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
 function status(id,txt){
  state[id]=txt;$('time'+id).textContent=txt;
  const keys=Object.keys(labels).filter(toggled);
  pill.hidden=!keys.length;
  pill.textContent=keys.map(k=>({alerts:'INUMET',glm:'Rayos',ir:'GOES',precip:'Lluvia',wind:'Viento'})[k]+' '+(state[k]||'…').split(' · ')[0]).join('  /  ');
 }
 pill.onclick=()=>{menu.open=true;menu.scrollTop=0};
 const pane=(name,z)=>{map.createPane(name);map.getPane(name).style.cssText='z-index:'+z+';pointer-events:none'};
 pane('infrarrojo',310);pane('descargas',355);
 async function get(url){
  const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(23000)});
  if(!r.ok)throw Error('Sin respuesta');
  return r;
 }
 // The INUMET products are rectangular latitude/longitude charts. Convert each row to Web Mercator.
 async function satellite(id){
  const r=await get(base+id),t=Date.parse(r.headers.get('X-Observation'));
  if(!Number.isFinite(t)||Date.now()-t>3600000)throw Error();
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
  ctx.putImageData(data,0,0);
  const layer=L.imageOverlay(canvas.toDataURL(),[[south,west],[north,east]],{pane:glm?'descargas':'infrarrojo',interactive:false,attribution:'<a href="https://www.inumet.gub.uy/tiempo/satelite" target="_blank">INUMET · GOES-19</a>'});
  return [layer,(Date.now()-t>1800000?'Anterior ':'')+clock(t)+' · '+(glm?'Descargas antes de la imagen · rojo <15 min, naranja 15–30, azul 30–45. Se omite la franja gris de 45–60 min.':'Infrarrojo · banda 13')];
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
   const values=[];
   if(toggled('wind')&&Number.isFinite(v)&&Number.isFinite(d))values.push('<i style="transform:rotate('+d+'deg)">↓</i>'+Math.round(v)+' kt');
   if(toggled('precip')&&Number.isFinite(p))values.push('<span>'+p.toFixed(1)+' mm</span>');
   if(!values.length)return;
   const html='<b>'+values.join(' ')+'</b>';
   L.marker([lat,lon],{zIndexOffset:-450,icon:L.divIcon({className:'wxValue',html,iconSize:[66,32]})}).bindPopup(city+' · modelo '+clock(c.time*1000)+'<br>Viento a 10 m desde '+(d??'—')+'° · '+(v??'—')+' kt<br>Precipitación '+(p??'—')+' mm en '+c.interval/60+' min').addTo(g);
  });
  if(!g.getLayers().length)throw Error();
  return [g,clock(data[0].current.time*1000)+' · Modelo · mm en '+data[0].current.interval/60+' min / kt'];
 }
 async function update(k){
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
  }catch{layers[k]?.remove();report('Sin datos · Revisá la fuente')}
  finally{pending.delete(k)}
 }
 const refresh=()=>['alerts','ir','glm','model'].forEach(update);
 for(const id of Object.keys(labels)){
  const b=$('wx'+id);
  b.checked=location.pathname.endsWith('/tormentas.html')&&['alerts','glm','ir'].includes(id);
  b.onchange=()=>update(['precip','wind'].includes(id)?'model':id);
 }
 window.refreshStorm=refresh;
 document.addEventListener('visibilitychange',refresh);
 setInterval(refresh,300000);refresh();
};
})();

