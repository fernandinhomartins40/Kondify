#!/usr/bin/env node
/**
 * PRD §19: o build `app` (lojas) não pode conter cadastro de condomínio, assinatura/pagamento
 * do SaaS nem /super. Procura as rotas proibidas nos arquivos de dist-app e falha se achar.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('../dist-app', import.meta.url));
const PROIBIDAS = ['/novo-condominio', '/assinatura', '/super', '/precos'];

function arquivos(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? arquivos(p) : [p];
  });
}

const achados = [];
for (const arq of arquivos(raiz).filter((a) => /\.(js|html|css)$/.test(a))) {
  const texto = readFileSync(arq, 'utf8');
  for (const r of PROIBIDAS)
    if (texto.includes(`"${r}`) || texto.includes(`'${r}`) || texto.includes(`\`${r}`))
      achados.push(`${r} em ${arq}`);
}
if (achados.length) {
  console.error(
    'O bundle do app nativo contém rotas proibidas pelas lojas:\n' + achados.join('\n'),
  );
  process.exit(1);
}
console.info('ok: bundle do app sem rotas proibidas.');
