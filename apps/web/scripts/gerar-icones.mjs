#!/usr/bin/env node
/** Gera os PNGs da PWA a partir das matrizes em marca/ (pnpm --filter @kondify/web icones). */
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
console.info('ícones gerados');
