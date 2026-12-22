import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const sharp = require('sharp');
for (const nome of ['0.8','1.25','1.8']) {
  const svg = await readFile(new URL(`candidato-${nome}.svg`,import.meta.url));
  const out = fileURLToPath(new URL(`candidato-${nome}.png`,import.meta.url));
  await sharp(svg, {density: 480}).resize({width:4096}).png().toFile(out);
  const detalhe = svg.toString().replace('width="1257" height="320" viewBox="0 0 1257 320"', 'width="900" height="900" viewBox="350 45 220 220"');
  await sharp(Buffer.from(detalhe),{density:144}).resize({width:900}).png().toFile(fileURLToPath(new URL(`detalhe-${nome}.png`,import.meta.url)));
}
