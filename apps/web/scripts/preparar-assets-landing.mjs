/** Exportação local do kit aprovado. Não é executada no build ou no deploy. */
import { createRequire } from 'node:module';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const sharp = createRequire(import.meta.url)('sharp');
const kit = new URL('../../../output/kit-kondify-v2/', import.meta.url);
const destino = new URL('../src/soweb/assets/', import.meta.url);
await mkdir(destino, { recursive: true });
for (const [origem, nome] of [
  ['logos/svg/kondify-horizontal-principal.svg', 'logo.svg'],
  ['logos/svg/kondify-horizontal-inversa.svg', 'logo-inversa.svg'],
  ['assets/svg/simbolo-contorno.svg', 'simbolo.svg'],
])
  await copyFile(new URL(origem, kit), new URL(nome, destino));
for (const [origem, nome, tamanhos] of [
  ['foto-hero-moradores-master.png', 'moradores', [768, 1536]],
  ['foto-moradora-aplicativo-master.png', 'moradora', [640, 1200]],
  ['foto-condominio-cta-master.png', 'condominio', [960]],
])
  for (const largura of tamanhos) {
    await sharp(fileURLToPath(new URL(`fotos/${origem}`, kit)))
      .resize({ width: largura, withoutEnlargement: true })
      .webp({ quality: 82, effort: 6 })
      .toFile(fileURLToPath(new URL(`${nome}-${largura}.webp`, destino)));
  }
console.info('Assets exportados sem alterar os mestres do kit.');
