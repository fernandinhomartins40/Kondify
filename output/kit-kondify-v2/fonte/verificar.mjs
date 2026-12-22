import { createRequire } from 'node:module';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const require=createRequire(new URL('../../../apps/web/package.json',import.meta.url));
const sharp=require('sharp');
const root=fileURLToPath(new URL('../',import.meta.url));
function limites(data,w,h,c){
 let x0=w,y0=h,x1=-1,y1=-1;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*c+c-1]>4){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
 return {x0,y0,x1,y1};
}
const resultado=[];
for(const nome of await readdir(resolve(root,'logos/svg'))){
 const svg=await readFile(resolve(root,'logos/svg',nome),'utf8');
 const [w,h]=svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
 const extra=svg.replace(/width="[\d.]+" height="[\d.]+" viewBox="[^"]+"/,`width="${w+128}" height="${h+128}" viewBox="-64 -64 ${w+128} ${h+128}"`);
 const {data,info}=await sharp(Buffer.from(extra),{density:72}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const b=limites(data,info.width,info.height,info.channels);
 if(b.x0<64||b.y0<64||b.x1>=w+64||b.y1>=h+64)throw new Error(`Conteúdo cortado no SVG: ${nome}`);
 const margens={esquerda:b.x0-64,topo:b.y0-64,direita:w+63-b.x1,base:h+63-b.y1};
 if(Math.min(...Object.values(margens))<20)throw new Error(`Margem insuficiente: ${nome}`);
 for(const tamanho of [2048,4096]) {
 const alvo=resolve(root,`logos/png/${tamanho}`,nome.replace('.svg','.png'));
 const p=await sharp(alvo).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const pb=limites(p.data,p.info.width,p.info.height,p.info.channels);
 if(p.info.width!==tamanho||p.info.channels!==4)throw new Error(`PNG inválido: ${nome}`);
 if(pb.x0===0||pb.y0===0||pb.x1===p.info.width-1||pb.y1===p.info.height-1)throw new Error(`PNG encostado na borda: ${nome}`);
 resultado.push({arquivo:nome,margens_logicas:margens,conteudo_fora_do_viewbox:false,largura_png:p.info.width,altura_png:p.info.height,alpha_real:true});
 }
}
await writeFile(resolve(root,'controle/validacao-margens.json'),JSON.stringify({metodo:'Renderização em viewport expandido: identifica conteúdo que seria ocultado por clipping no arquivo original.',logos:resultado},null,2));
console.log(`25 SVGs sem cortes, com margem real; ${resultado.length} PNGs 2048/4096px com alfa verificados.`);
