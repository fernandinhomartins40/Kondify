#!/usr/bin/env node
/**
 * PRD §19: o build `app` (lojas) não pode conter cadastro de condomínio, assinatura/pagamento
 * do SaaS nem /super. Procura as rotas proibidas nos arquivos de dist-app e falha se achar.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('../dist-app', import.meta.url));
const PROIBIDAS = [
  '/novo-condominio',
  '/assinatura',
  '/super',
  '/precos',
  '/cadastro',
  '/prestador/convite',
];

function arquivos(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? arquivos(p) : [p];
  });
}

/**
 * O registro `ROTAS` de @kondify/shared/api (contratos da API, usado pelo cliente HTTP) entra
 * inteiro no bundle, com os caminhos da API como `caminho:"/super/..."`. Isso não é tela nem
 * rota da interface (D31): só essas ocorrências são ignoradas; qualquer outra (path, to,
 * Navigate, href) reprova o build.
 */
const CONTRATO_API = /caminho:\s*$/;

const achados = [];
for (const arq of arquivos(raiz).filter((a) => /\.(js|html|css)$/.test(a))) {
  const texto = readFileSync(arq, 'utf8');
  for (const r of PROIBIDAS) {
    for (const aspas of ['"', "'", '`']) {
      let i = texto.indexOf(aspas + r);
      while (i !== -1) {
        if (!CONTRATO_API.test(texto.slice(Math.max(0, i - 20), i))) {
          achados.push(`${r} em ${arq}: …${texto.slice(Math.max(0, i - 40), i + 40)}…`);
        }
        i = texto.indexOf(aspas + r, i + 1);
      }
    }
  }
}
if (achados.length) {
  console.error(
    'O bundle do app nativo contém rotas proibidas pelas lojas:\n' + achados.join('\n'),
  );
  process.exit(1);
}
console.info('ok: bundle do app sem rotas proibidas.');
