// Pressure altitude (ISA), nearest available model surface. No substitution of received data.
window.flightWeather = (() => {
 const host=document.createElement('div');
 host.className='av';
 document.getElementById('airGrid').after(host);
 host.innerHTML='<strong>METEOROLOGÍA EN ALTURA</strong><small>Estimación del modelo · <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · CC BY 4.0</small><label><input type="checkbox"> Consultar el vuelo seleccionado</label><small>Envía coordenadas redondeadas y nivel de presión, sin matrícula. Sin uso operativo.</small><div role="status"></div><div class="grid"></div><small></small>';
 const toggle=host.querySelector('input'),status=host.querySelector('[role=status]'),grid=host.querySelector('.grid'),foot=host.lastElementChild;
 toggle.checked=localStorage.getItem('airWeather')==='yes';
 const levels=[1000,975,950,925,900,850,800,700,600,500,400,300,250,200,150,100];
 const keys=['temperature','wind_speed','wind_direction','relative_humidity','cloud_cover','dew_point'];
 const labels=['Temperatura','Velocidad viento','Viento desde','Humedad relativa','Nubosidad del nivel','Punto de rocío'];
 const units=['°C','kt','°','%','%','°C'];
 let current,controller,active='',cached=null,retry=0;
 function display(values,title,detail){
  grid.replaceChildren();status.textContent=title;foot.textContent=detail;
  values.forEach((v,i)=>{
   const box=document.createElement('div');box.className='cell';
   const b=document.createElement('b');
   b.textContent=Number.isFinite(v)?v+' '+units[i]:'—';
   box.append(labels[i],b);
   if(Number.isFinite(v)&&[3,4].includes(i)){
    const bar=document.createElement('span'),fill=document.createElement('i');
    bar.className='wxbar';fill.style.width=Math.max(0,Math.min(100,v))+'%';bar.append(fill);box.append(bar);
   }
   if(i===2&&Number.isFinite(v)){
    const arrow=document.createElement('span');arrow.textContent=' ↓';arrow.style.cssText='display:inline-block;color:#8ed9fc;transform:rotate('+v+'deg)';b.append(arrow);
   }
   grid.append(box);
  });
 }
 function reset(msg){
  controller?.abort();active='';display([],msg,'');
 }
 async function update(f){
  current=f;
  if(f?.id==='demo'){
   reset('');display([-51,36,280,47,22,-57],'Ejemplo simulado · 250 hPa','Valores ficticios');return;
  }
  if(!toggle.checked)return reset('Consulta desactivada');
  const pos=f?.pos,alt=f?.fields.alt,now=Date.now();
  if(!pos||!alt||now-pos.at>120000||now-alt.at>120000||Math.abs(pos.at-alt.at)>120000)
   return reset('Se necesitan posición y altitud recientes. Activá ADS-B para recibirlas.');
  const z=alt.v*.3048;
  if(z<0||z>16500)return reset('Altitud fuera de cobertura');
  const pressure=z<=11000?1013.25*Math.pow(1-z/44330.77,5.25588):226.32*Math.exp((11000-z)/6341.62);
  const level=levels.reduce((a,b)=>Math.abs(a-pressure)<Math.abs(b-pressure)?a:b);
  const lat=pos.lat.toFixed(1),lon=pos.lon.toFixed(1);
  const id=[f.id,lat,lon,level,Math.round(pos.at/3600000)].join('|');
  if(active===id)return;
  reset('');
  if(cached?.id===id&&now-cached.at<300000){display(...cached.args);return;}
  if(now<retry)return reset('Límite de consultas. Se reintentará más tarde.');
  active=id;controller=new AbortController();
  const local=controller,timer=setTimeout(()=>local.abort(),12000);
  status.textContent='Consultando el modelo…';
  const suffix='_'+level+'hPa';
  const query=new URLSearchParams({latitude:lat,longitude:lon,hourly:keys.map(k=>k+suffix).join(','),wind_speed_unit:'kn',timeformat:'unixtime',forecast_hours:2,past_hours:1});
  try{
   const r=await fetch('https://api.open-meteo.com/v1/forecast?'+query,{signal:local.signal,cache:'no-store',referrerPolicy:'no-referrer',credentials:'omit'});
   if(r.status===429)retry=Date.now()+600000;
   if(!r.ok)throw Error();
   const {hourly:h}=await r.json();
   if(controller!==local||local.signal.aborted)return;
   const diff=i=>Math.abs(h.time[i]*1000-pos.at);
   const idx=h.time.reduce((best,t,i)=>diff(i)<diff(best)?i:best,0);
   const values=keys.map(k=>h[k+suffix]?.[idx]);
   if(!(diff(idx)<=3600000)||!values.some(Number.isFinite))throw Error();
   const args=[values,level+' hPa · '+new Date(h.time[idx]*1000).toISOString().slice(11,16)+' UTC',lat+'°, '+lon+'° · Nivel más próximo a '+alt.v+' ft · Modelo horario'];
   cached={id,args,at:now};display(...args);
  }catch{
   if(controller===local)display([],'Meteorología no disponible. Reintento automático.','');
  }finally{clearTimeout(timer);if(controller===local)active='';}
 }
 toggle.onchange=()=>{localStorage.setItem('airWeather',toggle.checked?'yes':'no');update(current);};
 return update;
})();
