import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const require=createRequire(new URL('../../apps/web/package.json',import.meta.url));
const sharp=require('sharp');
const root=fileURLToPath(new URL('../kit-kondify-v2/',import.meta.url));
const jobs=JSON.parse(await readFile(resolve(root,'fonte/exportacoes.json'),'utf8'));
const resultados=[];
for (const j of jobs) {
  const destino=resolve(root,j.destino);
  if(!destino.startsWith(resolve(root)+sep)) throw new Error('Destino fora do kit');
  const largura=Number(j.svg.match(/<svg[^>]*width="([\d.]+)"/)[1]);
  const densidade=Math.min(2400,Math.max(144,Math.ceil(72*j.largura/largura*2)));
  await mkdir(dirname(destino),{recursive:true});
  const info=await sharp(Buffer.from(j.svg),{density:densidade,limitInputPixels:150_000_000})
    .resize({width:j.largura,kernel:'lanczos3'}).png({compressionLevel:9}).toFile(destino);
  resultados.push({arquivo:j.destino,largura:info.width,altura:info.height,bytes:info.size});
}
await writeFile(resolve(root,'controle/exportacoes.json'),JSON.stringify(resultados,null,2));
console.log(`${resultados.length} PNGs renderizados com supersampling 2x e redução Lanczos3.`);
