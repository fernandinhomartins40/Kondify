#!/usr/bin/env node
/** Gera os PNGs da PWA a partir de public/icons/logo.svg (pnpm --filter @kondify/web icones). */
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const pasta = fileURLToPath(new URL('../public/icons/', import.meta.url));
const logo = `${pasta}logo.svg`;
const FUNDO = '#23336B';

for (const [nome, lado] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon-180.png', 180],
  ['favicon-32.png', 32],
]) {
  await sharp(logo, { density: 384 })
    .resize(lado, lado)
    .png({ compressionLevel: 9 })
    .toFile(pasta + nome);
}
// Maskable: arte dentro da zona segura (80%) sobre fundo cheio.
const miolo = await sharp(logo, { density: 384 }).resize(410, 410).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: FUNDO } })
  .composite([{ input: miolo, gravity: 'center' }])
  .png({ compressionLevel: 9 })
  .toFile(pasta + 'maskable-512.png');
console.info('ícones gerados');
