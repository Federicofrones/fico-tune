// Cloudflare Pages advanced mode. Only forward registration lookups.
export default {
 async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(!path.startsWith('/api/adsb/'))return env.ASSETS.fetch(request);
  const reg=path.slice(10);
  if(request.method!=='GET'||!/^[A-Z0-9-]{3,8}$/.test(reg))return new Response(null,{status:400});
  const r=await fetch('https://api.adsb.lol/v2/reg/'+reg,{redirect:'error'});
  return new Response(r.body,{status:r.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Retry-After':r.headers.get('Retry-After')||'900'}});
 }
};
