// Local instrumentation. Geometry is derived only from numeric observations.
(() => {
 const root=document.getElementById('secFlights'), grid=document.getElementById('airGrid');
 const make=(tag,cls,txt='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=txt;return n};
 const panel=make('div','flightDeck'), lab=make('div','flightLab');
 grid.before(panel);document.getElementById('airMap').after(lab);
 const css=make('style','',`
 #secFlights{--mint:#8ef5cf;--sky:#8ed9fc;--line:#344e5b}
 #secFlights .av{background:linear-gradient(150deg,#152630,#0c1921);border-color:var(--line)}
 #secFlights .av .av{margin:15px 0;padding:12px;background:#122c3b}
 #secFlights label{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-height:42px}
 #secFlights input[type=checkbox]{height:19px;width:19px;accent-color:var(--mint)}
 #secFlights #airName{font-size:22px;letter-spacing:.6px}
 #secFlights .eyebrow{margin:16px 0 8px;display:flex;align-items:center;gap:10px;color:var(--sky);font:600 11px monospace;letter-spacing:1.6px}
 #secFlights .eyebrow:after{content:"";height:1px;background:var(--line);flex:1}
 #secFlights .scope{display:grid;grid-template-columns:55% 1fr;align-items:center;background:radial-gradient(circle at 25% 48%,#104039,#071820 57%);border-radius:10px;padding:7px;border:1px solid #30515b}
 #secFlights .scope svg{width:100%;display:block}
 #secFlights .scope b{font-size:clamp(14px,4vw,19px)}
 #secFlights .scope small{font:11px monospace;color:#b7d4df}
 #secFlights .eng{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
 #secFlights .engine{border-radius:9px;background:#08161d;padding:8px;text-align:center;font:12px monospace;color:#bad9de}
 #secFlights .engine svg{width:100%;max-width:155px;display:block;margin:auto}
 #secFlights .engine b{font-size:15px}
 #secFlights .engine .spin{transform-origin:60px 56px;animation:avspin var(--period) linear infinite}
 @keyframes avspin{to{transform:rotate(360deg)}}
 @media(prefers-reduced-motion:reduce){#secFlights .engine .spin{animation:none}}
 #secFlights .flightLab details,#secFlights .flightLab article{padding:10px 0;border-top:1px solid var(--line)}
 #secFlights summary{font:600 13px system-ui;display:list-item;cursor:pointer;padding:9px 0;color:var(--sky)}
 #secFlights .flightLab strong{color:var(--mint)}
 #secFlights .flightLab p{margin:4px 0;font:12px/1.55 monospace;white-space:pre-wrap}
 #secFlights .flightLab a{display:block;margin:12px 0;font-size:11px}
 #secFlights .cell{background:#172c37;border-top:1px solid #294759}
 #secFlights .cell small{font-size:10px}
 #secFlights .wxbar{display:block;border-radius:3px;background:#537483;height:4px;margin:6px 0;overflow:hidden}
 #secFlights .wxbar i{display:block;background:var(--sky);height:100%}
 `);root.append(css);
 const head=t=>make('div','eyebrow',t);
 const labels={'Response for Request':'Respuesta a solicitud','Position Report':'Informe de posición','Position report':'Informe de posición','Aircraft report fragment':'Fragmento de informe','H1 sublabel':'Subetiqueta H1','Message Checksum':'Suma de comprobación','Latitude':'Latitud','Longitude':'Longitud','Aircraft Position':'Posición','Message Timestamp':'Hora del mensaje','Event time (UTC)':'Hora UTC','Event time (local)':'Hora local','Not Decoded':'Sin identificar'};
 const tr=t=>Object.hasOwn(labels,t)?labels[t]:t;
 const levels={decoded:'Completo',full:'Completo',partial:'Parcial',unknown:'Sin interpretar',none:'Sin interpretar',error:'Error de lectura'};
 const cache=new WeakMap();
 function read(m){
  if(!cache.has(m))cache.set(m,window.acarsReaders?.(m)||[]);
  return cache.get(m);
 }
 function inspect(f){
  const id=f?.id+'-'+f?.messages.length;
  if(lab.dataset.id===id)return;
  lab.dataset.id=id;lab.replaceChildren(head('LABORATORIO ACARS'));
  if(!f?.messages.length)lab.append(make('small','','Esperando un mensaje. Probá la simulación para explorar los resultados.'));
  for(const [i,m] of (f?.messages||[]).slice().reverse().entries()){
   const d=make('details','');d.open=i===0;
   d.append(make('summary','',[m.label,m.no,new Date(m.at).toLocaleTimeString('es-UY',{hour12:false}),m.valid?'CRC OK':'Descartado'].join(' · ')));
   if(!m.valid)d.append(make('p','','Trama dañada o incompleta. Sin actualización de instrumentos.'));
   else if(!m.text)d.append(make('p','','Sin contenido de texto.'));
   else for(const r of read(m)){
    const block=make('article','');
    block.append(make('small','',r.name+' · '+(levels[r.level]||r.level)),make('strong','',tr(r.title)||'Sin identificar'));
    for(const [k,v] of r.fields)block.append(make('p','',tr(k)+' · '+v));
    d.append(block);
   }
   d.append(make('pre','',m.text));lab.append(d);
  }
  const link=make('a','','Bibliotecas y licencias');link.href='./decoder-notices.txt';link.target='_blank';lab.append(link);
 }
 const deg=Math.PI/180;
 function radar(f){
  const scope=make('div','scope'), pos=f?.pos, track=f?.fields.track?.v;
  let markers='',info='Sin posición';
  if(pos){
   const p=-34.34*deg,q=pos.lat*deg,delta=(pos.lon+56.71)*deg;
   const bearing=(Math.atan2(Math.sin(delta)*Math.cos(q),Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(delta))/deg+360)%360;
   const km=6371*Math.acos(Math.max(-1,Math.min(1,Math.sin(p)*Math.sin(q)+Math.cos(p)*Math.cos(q)*Math.cos(delta))));
   const scale=[25,50,100,200,400,800,1600,3200,6400,12800,21000].find(x=>x>=km);
   const x=100+77*km/scale*Math.sin(bearing*deg),y=100-77*km/scale*Math.cos(bearing*deg);
   markers='<path d="M100 100L'+x+' '+y+'" stroke="#f5c17b" stroke-dasharray="3 4"/><g transform="translate('+x+' '+y+') rotate('+(track??0)+')" fill="#ffcb83">'+(track==null?'<circle r="5"/>':'<path d="M0 -13 Q2 -12 2 -4L12 3V6L2 3L1 8L5 11V13L0 11L-5 13V11L-1 8L-2 3L-12 6V3L-2 -4Q-2 -12 0 -13"/>')+'</g>';
   info=km.toFixed(1)+' km · '+Math.round(bearing)%360+'° · escala '+scale+' km';
  }
  const graphic=make('div','');
  graphic.innerHTML='<svg viewBox="0 0 200 200" aria-hidden="true"><g fill="none" stroke="#367568">'+[21,42,63,84].map(r=>'<circle cx="100" cy="100" r="'+r+'"/>').join('')+'<path d="M16 100H184M100 16V184M41 41L159 159M41 159L159 41" stroke-dasharray="2 4"/></g><g fill="#9ddec8" font-family="monospace" font-size="13" text-anchor="middle"><text x="100" y="12">N</text><text x="100" y="197">S</text><text x="7" y="104">O</text><text x="193" y="104">E</text></g><circle cx="100" cy="100" r="4" fill="#89ffd4"/>'+markers+'</svg>';
  const side=make('div','');
  for(const [key,title,u] of [['alt','ALTITUD',' ft'],['gs','VEL. SUELO',' kt'],['track','DERROTA','°']]){
   const d=f?.fields[key];
   side.append(make('small','',title),make('b','',d?d.v+u:'—'));
  }
  scope.append(graphic,side);
  panel.append(head('RADAR · SAN JOSÉ DE MAYO'),scope,make('small','',info+(pos?' · '+(pos.source||'ADS-B')+' '+new Date(pos.at).toLocaleTimeString('es-UY',{hour12:false})+(f.id!=='demo'&&Date.now()-pos.at>120000?' · anterior':''):'') ));
 }
 function turbine(f,n){
  const entry=f?.fields['n1'+n],rpm=entry?.v,live=rpm>0&&(f.id==='demo'||Date.now()-entry.at<120000);
  const item=make('div','engine','MOTOR 0'+n);
  const face=make('div','');face.style.setProperty('--period',(6/(1+(rpm||0)/20))+'s');
  const blades=Array.from({length:18},(_,i)=>'<path transform="rotate('+20*i+' 60 56)" d="M58 47Q49 33 56 23L63 23Q55 34 62 47Z"/>').join('');
  face.innerHTML='<svg viewBox="0 0 120 108" aria-hidden="true"><g fill="none" stroke-width="5" stroke-linecap="round" transform="rotate(130 60 56)"><circle cx="60" cy="56" r="46" stroke="#27414b" stroke-dasharray="225 300"/><circle cx="60" cy="56" r="46" stroke="#83f6c5" stroke-dasharray="'+(225*(rpm||0)/120)+' 300" opacity="'+(rpm?1:0)+'"/></g><g class="'+(live?'spin':'')+'" fill="'+(live?'#96b9c4':'#465c68')+'">'+blades+'</g><circle cx="60" cy="56" r="7" fill="#607988"/><circle cx="60" cy="56" r="3" fill="#112832"/></svg>';
  item.append(face,make('b','',rpm==null?'N1 —':'N1 '+rpm+' %'),make('small','',entry?entry.source+' · '+new Date(entry.at).toLocaleTimeString('es-UY',{hour12:false}):'Sin lectura'));
  for(const [key,name,unit] of [['n2','N2','%'],['egt','EGT','°C']]){
   const metric=f?.fields[key+n];
   item.append(make('b','',name+' '+(metric?metric.v+' '+unit:'—')));
   if(metric)item.append(make('small','',metric.source+' · '+new Date(metric.at).toLocaleTimeString('es-UY',{hour12:false})));
  }
  return item;
 }
 window.renderCockpit=f=>{
  panel.replaceChildren();radar(f);const engines=make('div','eng');
  engines.append(turbine(f,1),turbine(f,2));panel.append(head('MOTORES'),engines,make('small','','Giro ilustrativo · escala N1 0–120 %'),head('INSTRUMENTOS'));
  inspect(f);
 };
})();
