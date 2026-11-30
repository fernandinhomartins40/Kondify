#!/usr/bin/env node
/** Gera os PNGs da PWA a partir das matrizes em marca/ (pnpm --filter @kondify/web icones). */
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const marca = fileURLToPath(new URL('../marca/', import.meta.url));
const pasta = fileURLToPath(new URL('../public/icons/', import.meta.url));

for (const [nome, lado, fonte] of [
  ['icon-192.png', 192, 'app-arredondado.svg'],
  ['icon-512.png', 512, 'app-arredondado.svg'],
  ['favicon-32.png', 32, 'app-arredondado.svg'],
  // O iOS arredonda sozinho e não aceita transparência.
  ['apple-touch-icon-180.png', 180, 'app-quadrado.svg'],
  ['maskable-512.png', 512, 'app-maskable.svg'],
]) {
  await sharp(marca + fonte, { density: 384 })
    .resize(lado, lado)
    .png({ compressionLevel: 9 })
    .toFile(pasta + nome);
}
// Logo dos e-mails: muitos programas não mostram SVG. Em 2x (180 × 46 no e-mail) e com o fundo
// petróleo, para o nome branco aparecer mesmo no modo escuro. Arte nova = nome novo (cache).
const emails = fileURLToPath(new URL('../public/emails/', import.meta.url));
await mkdir(emails, { recursive: true });
await sharp(fileURLToPath(new URL('../src/soweb/assets/logo-inversa.svg', import.meta.url)), {
  density: 288,
})
  .resize(360, 92, { fit: 'contain', background: '#173F46' })
  .flatten({ background: '#173F46' })
  .png({ compressionLevel: 9 })
  .toFile(emails + 'logo-v1.png');
console.info('ícones e logo dos e-mails gerados');
