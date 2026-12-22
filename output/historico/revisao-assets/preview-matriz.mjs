import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const sharp = require('sharp');
const m=JSON.parse(await readFile(new URL('matriz-reconstruida.json',import.meta.url),'utf8'));
const paths=m.partes.map(p=>`<path fill="${m.cores[p.cor]}" fill-rule="evenodd" d="${p.d}"/>`).join('');
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1257" height="320" viewBox="0 0 1257 320"><g transform="translate(18 9)">${paths}</g></svg>`;
await writeFile(new URL('matriz-reconstruida.svg',import.meta.url),svg);
await sharp(Buffer.from(svg),{density:480}).resize({width:4096}).png().toFile(new URL('matriz-reconstruida.png',import.meta.url).pathname.slice(1));
