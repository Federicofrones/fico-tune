import {MessageDecoder} from '@airframes/acars-decoder';
import {decode} from '@jlynx_/acars-decoder';
const air=new MessageDecoder();
window.acarsReaders=(m)=>{
 const msg={text:m.text,label:m.label,receivedAt:m.at,direction:m.flags&2?'uplink':'downlink'};
 const results=[];
 try{
  const j=decode(msg);
  results.push({name:'jLynx',title:j.title,level:j.coverage,fields:j.fields.map(x=>[x.label,String(x.value)])});
 }catch{results.push({name:'jLynx',level:'error',fields:[]})}
 try{
  const a=air.decode({...msg,tail:m.reg,flight:m.flight,timestamp:m.at/1000});
  results.push({name:'Airframes',title:a.formatted.description,level:a.decoder.decodeLevel,fields:a.formatted.items.map(x=>[x.label,String(x.value)]),pos:a.decoded?a.raw?.position:null});
 }catch{results.push({name:'Airframes',level:'error',fields:[]})}
 return results;
};
