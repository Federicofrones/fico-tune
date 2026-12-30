import {readFileSync,writeFileSync} from 'node:fs';
const base=new URL('./app/',import.meta.url);
const read=name=>readFileSync(new URL(name,base),'utf8');
const page=read('index.html').replace(/<script src="(js\/(?:transport|flights)\.js)\?v=[^"]+"><\/script>/g,(_,file)=>'<script>\n'+read(file)+'\n</script>')
.replace('</body>',"<script>window.FicoSections.selectModule('acars',{source:'radio'});</script></body>");
if(!page.includes('v3.2.0')||!page.includes('Uint8Array.from(bytes)'))throw Error('Versión incorrecta');
writeFileSync(new URL('vuelos-254.html',base),page);
writeFileSync(new URL('vuelos-253.html',base),'<!doctype html><html lang="es"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=./vuelos-254.html"><title>FICO TUNE</title><a href="./vuelos-254.html">Abrir vuelos</a></html>');

writeFileSync(new URL('mapa.html',base),read('index.html'));

writeFileSync(new URL('mapa-notam.html',base),read('index.html'));
writeFileSync(new URL('zonas.html',base),read('index.html'));
writeFileSync(new URL('radio-ble.html',base),read('index.html'));
writeFileSync(new URL('radio-ble-264.html',base),read('index.html'));
writeFileSync(new URL('cabina.html',base),read('index.html'));
writeFileSync(new URL('mapa-claro.html',base),read('index.html'));
writeFileSync(new URL('tormentas.html',base),read('index.html'));
writeFileSync(new URL('clima.html',base),read('index.html'));
