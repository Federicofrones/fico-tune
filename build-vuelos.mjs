import {readFileSync,writeFileSync} from 'node:fs';
const base=new URL('./app/',import.meta.url);
const read=name=>readFileSync(new URL(name,base),'utf8');
const page=read('index.html').replace(/<script src="(js\/(?:transport|flights)\.js)\?v=[^"]+"><\/script>/g,(_,file)=>'<script>\n'+read(file)+'\n</script>')
.replace('</body>',"<script>window.FicoSections.selectModule('acars',{source:'radio'});</script></body>");
if(!page.includes('v2.5.3')||!page.includes('Uint8Array.from(bytes)'))throw Error('Versión incorrecta');
writeFileSync(new URL('vuelos-253.html',base),page);
