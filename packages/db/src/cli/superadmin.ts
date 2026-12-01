/**
 * Superadmin pela linha de comando (docs/DEPLOY.md). Na VPS, dentro do container:
 *   docker compose --profile ferramentas run --rm migrate \
 *     node node_modules/@kondify/db/dist/cli/superadmin.js promover <email>
 *   … superadmin.js listar
 * Remover um superadmin é pelo painel (com reautenticação), que nunca deixa remover o último.
 */
import { conectar } from '../cliente.js';
import { carregarEnv } from './ambiente.js';
import { listarSuperadmins, promoverSuperadmin } from './superadminAcoes.js';

carregarEnv();
const [comando, email] = process.argv.slice(2);
if (comando !== 'promover' && comando !== 'listar') {
  console.error('Uso: superadmin.js promover <email> | superadmin.js listar');
  process.exit(2);
}
const conexao = await conectar(process.env.DATABASE_URL_MIGRACAO || process.env.DATABASE_URL, {
  max: 1,
});
let saida = 0;
try {
  if (comando === 'listar') {
    for (const s of await listarSuperadmins(conexao.db))
      console.info(`${s.nome} <${s.email}>${s.totpAtivo ? '' : ' (sem 2FA: o painel não abre)'}`);
  } else {
    const r = await promoverSuperadmin(conexao.db, email ?? '', new Date());
    if (!r.ok) {
      console.error(r.erro);
      saida = 1;
    } else {
      console.info(
        r.jaEra
          ? `${r.nome} já é superadmin. Nada mudou.`
          : `${r.nome} agora é superadmin. As sessões abertas foram encerradas.`,
      );
      if (!r.totpAtivo)
        console.info('Ative o 2FA em Minha conta: o painel /super só abre com ele.');
    }
  }
} finally {
  await conexao.fechar();
}
process.exit(saida);
