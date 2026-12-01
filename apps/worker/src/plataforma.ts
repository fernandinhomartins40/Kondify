/**
 * Vigilância da plataforma no worker (A14):
 * - sinal de vida (no máximo um por minuto) com versão e canais configurados, lido pela Saúde;
 * - avisos do dia ao síndico: teste e liberação perto do fim e encerrados, lembrete de fatura,
 *   acesso de suporte concedido e encerrado;
 * - alertas aos superadmins: jobs mortos, falhas do Asaas e backup atrasado ou sem cifra.
 *
 * Limitação: se o PRÓPRIO worker parar, o alerta "worker parado" não sai por e-mail (é o worker
 * que envia). A Saúde e a Visão geral do /super mostram o aviso a partir do sinal de vida.
 * Tudo idempotente: cada aviso tem chave única e pode rodar de novo depois de um deploy.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { and, between, eq, gt, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados } from '@kondify/db';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import { emailComunicadoPlataforma, emailsSindico } from '@kondify/shared/emails';
import { ErroJob, type HandlerJob } from './fila.js';
import type { Canais } from './canais.js';
import type { Log } from './log.js';
import {
  alertarSuperadmins,
  avisarSindicos,
  enfileirarEmailPlataforma,
} from './plataformaEmail.js';

const {
  acessosSuporte,
  assinaturasSaas,
  comunicadosPlataforma,
  condominios,
  estadoPlataforma,
  faturasSaas,
  jobs,
  usuarios,
} = schema;
const MINUTO = 60_000;
const DIAS_AVISO = 3;
const LIMITE_BACKUP_MS = 26 * 60 * MINUTO;

let ultimoSinal = 0;

/** Sinal de vida do worker (no máximo um por minuto). Sem conteúdo sensível. */
export async function sinalDeVida(db: BancoDados, canais: Canais, agora: Date, versao: string) {
  if (agora.getTime() - ultimoSinal < MINUTO) return;
  ultimoSinal = agora.getTime();
  const valor = {
    versao,
    email: canais.email?.nome ?? null,
    push: !!canais.push,
    whatsapp: !!canais.whatsapp,
    bancos: !!canais.bancos,
    asaas: canais.asaas?.ambiente ?? null,
    memoriaMb: Math.round(process.memoryUsage().rss / 1048576),
  };
  await comPlataforma(db, (tx) =>
    tx
      .insert(estadoPlataforma)
      .values({ chave: 'worker:vida', valor, atualizadoEm: agora })
      .onConflictDoUpdate({ target: estadoPlataforma.chave, set: { valor, atualizadoEm: agora } }),
  );
}
/** Só para testes. */
export const zerarSinal = () => {
  ultimoSinal = 0;
};

/** Avisos do dia ao síndico. Um por chave: rodar de hora em hora não repete. */
export async function avisosDoDia(db: BancoDados, appUrl: string, agora: Date): Promise<number> {
  const hoje = diaEmSaoPaulo(agora);
  const limite = somarDias(hoje, DIAS_AVISO);
  let n = 0;
  await comPlataforma(db, async (tx) => {
    const avisar = async (
      condominioId: string,
      tipo: string,
      chave: string,
      montar: Parameters<typeof avisarSindicos>[2]['montar'],
    ) => {
      await avisarSindicos(tx, appUrl, { condominioId, tipo, chave, montar }, agora);
      n++;
    };
    const testes = await tx
      .select({ id: condominios.id, ate: condominios.pilotoAte })
      .from(condominios)
      .where(and(eq(condominios.statusAssinatura, 'piloto'), isNotNull(condominios.pilotoAte)));
    for (const t of testes) {
      if (t.ate! >= hoje && t.ate! <= limite)
        await avisar(t.id, 'teste_perto_fim', `teste_perto:${t.id}:${t.ate}`, (b) =>
          emailsSindico.testePertoDoFim({ ...b, testeAte: t.ate! }),
        );
      if (t.ate! < hoje)
        await avisar(
          t.id,
          'teste_encerrado',
          `teste_fim:${t.id}:${t.ate}`,
          emailsSindico.testeEncerrado,
        );
    }
    const liberados = await tx
      .select({
        id: condominios.id,
        ate: condominios.acessoManualAte,
        em: condominios.acessoManualEm,
      })
      .from(condominios)
      .where(and(eq(condominios.acessoManual, 'liberado'), isNotNull(condominios.acessoManualAte)));
    for (const l of liberados) {
      // A chave inclui o momento da decisão: uma nova liberação gera novos avisos.
      const marca = `${l.id}:${l.em?.getTime() ?? 0}`;
      if (l.ate! >= hoje && l.ate! <= limite)
        await avisar(l.id, 'liberacao_perto_fim', `liberacao_perto:${marca}`, (b) =>
          emailsSindico.liberacaoPertoDoFim({ ...b, ate: l.ate! }),
        );
      if (l.ate! < hoje)
        await avisar(
          l.id,
          'liberacao_encerrada',
          `liberacao_fim:${marca}`,
          emailsSindico.liberacaoEncerrada,
        );
    }
    const abertas = await tx
      .select({ f: faturasSaas })
      .from(faturasSaas)
      .innerJoin(assinaturasSaas, eq(assinaturasSaas.id, faturasSaas.assinaturaId))
      .where(
        and(
          eq(faturasSaas.status, 'pendente'),
          isNotNull(assinaturasSaas.asaasAssinaturaId),
          between(faturasSaas.vencimento, hoje, limite),
        ),
      );
    for (const { f } of abertas)
      await avisar(f.condominioId, 'fatura_lembrete', `lembrete:${f.id}`, (b) =>
        emailsSindico.faturaLembrete({
          ...b,
          valorCentavos: f.valorCentavos,
          vencimento: f.vencimento,
        }),
      );
    // Acesso de suporte: concedido (pelo síndico, rota da A5) e encerrado.
    const acessos = await tx
      .select()
      .from(acessosSuporte)
      .where(gte(acessosSuporte.criadoEm, new Date(agora.getTime() - 4 * 24 * 60 * MINUTO)));
    for (const a of acessos) {
      const ate = new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(a.expiraEm);
      await avisar(a.condominioId, 'suporte_concedido', `suporte_concedido:${a.id}`, (b) =>
        emailsSindico.suporteConcedido({ ...b, ate }),
      );
      if (a.revogadoEm || a.expiraEm <= agora)
        await avisar(
          a.condominioId,
          'suporte_encerrado',
          `suporte_fim:${a.id}`,
          emailsSindico.suporteEncerrado,
        );
    }
  });
  return n;
}

/** Alertas de operação aos superadmins (agrupados por dia). */
export async function alertasDeOperacao(db: BancoDados, appUrl: string, agora: Date) {
  const desde = new Date(agora.getTime() - 24 * 60 * MINUTO);
  await comPlataforma(db, async (tx) => {
    const [mortos] = await tx
      .select({
        saas: sql<number>`count(*) filter (where ${jobs.tipo} like 'saas.%')::int`,
        outros: sql<number>`count(*) filter (where ${jobs.tipo} not like 'saas.%')::int`,
      })
      .from(jobs)
      .where(and(eq(jobs.status, 'morto'), gt(jobs.atualizadoEm, desde)));
    if (mortos!.saas)
      await alertarSuperadmins(
        tx,
        appUrl,
        {
          categoria: 'falha_asaas',
          chave: 'asaas',
          titulo: 'Falha ou divergência no Asaas',
          texto: `${mortos!.saas} operação(ões) do Asaas pararam nas últimas 24 horas e precisam de decisão.`,
          caminho: '/super/assinaturas?aba=pendencias',
        },
        agora,
      );
    if (mortos!.outros)
      await alertarSuperadmins(
        tx,
        appUrl,
        {
          categoria: 'job_morto',
          chave: 'jobs',
          titulo: 'Jobs com falha definitiva',
          texto: `${mortos!.outros} job(s) falharam de vez nas últimas 24 horas.`,
          caminho: '/super/jobs?status=morto',
        },
        agora,
      );
  });
}

/** Leitura do ULTIMO_BACKUP gravado pelo backup.sh: data, cifra e tamanho do dump. */
export async function lerBackup(backupDir: string) {
  const texto = await readFile(join(backupDir, 'ULTIMO_BACKUP'), 'utf8').catch(() => '');
  const [data = '', caminho = '', ...resto] = texto.trim().split(/\s+/);
  const ultimo = new Date(data);
  const cifrado = resto.includes('cifrado=sim')
    ? true
    : resto.includes('cifrado=nao')
      ? false
      : null;
  const rel = /(diario|semanal)\/[^/]+$/.exec(caminho)?.[0];
  const tamanho = rel ? ((await stat(join(backupDir, rel)).catch(() => null))?.size ?? null) : null;
  return { ultimo: Number.isNaN(ultimo.getTime()) ? null : ultimo, cifrado, tamanho };
}

/**
 * Backup atrasado (mais de 26 h) ou sem cifra: erro no log e alerta aos superadmins (um por
 * dia). Substitui o antigo jobs/alertaBackup.ts. `true` = em dia e cifrado (ou sem pasta, em dev).
 */
export async function verificarBackup(
  db: BancoDados,
  log: Log,
  agora: Date,
  d: { backupDir: string | undefined; appUrl: string },
): Promise<boolean> {
  if (!d.backupDir) return true;
  const b = await lerBackup(d.backupDir);
  const idade = b.ultimo ? agora.getTime() - b.ultimo.getTime() : NaN;
  // Data muito no futuro também é suspeita (relógio errado esconderia o atraso).
  const atrasado = !(Math.abs(idade) <= LIMITE_BACKUP_MS);
  const semCifra = b.cifrado === false;
  if (!atrasado && !semCifra) return true;
  const horas = Number.isNaN(idade) ? null : Math.floor(idade / 3_600_000);
  if (atrasado)
    log.error({ job: 'vigilancia', horas }, 'backup atrasado (mais de 26 h sem sucesso)');
  if (semCifra) log.error({ job: 'vigilancia' }, 'backup sem cifra (BACKUP_CHAVE_PUBLICA vazia)');
  const texto = [
    atrasado &&
      (horas === null
        ? 'Não há registro de backup concluído.'
        : `O último backup concluído tem ${horas} horas.`),
    semCifra && 'O último backup saiu SEM cifra: preencha BACKUP_CHAVE_PUBLICA no .env da VPS.',
  ]
    .filter(Boolean)
    .join(' ');
  await comPlataforma(db, (tx) =>
    alertarSuperadmins(
      tx,
      d.appUrl,
      {
        categoria: 'backup',
        chave: 'backup',
        titulo: atrasado ? 'Backup atrasado' : 'Backup sem cifra',
        texto: `${texto} Verifique o worker e a pasta de backups na VPS.`,
        caminho: '/super/saude',
      },
      agora,
    ),
  );
  return false;
}

const LOTE = 100;

/**
 * Comunicado do dono aos síndicos (A14): grava os e-mails em lotes, um por pessoa (chave
 * `comunicado:<id>:<usuario>`). Repetir depois de uma queda não duplica nada.
 */
export function handlerComunicado(db: BancoDados, appUrl: string): HandlerJob {
  return async (job) => {
    const id = String(job.payload.comunicadoId ?? '');
    const [c] = await comPlataforma(db, (tx) =>
      tx.select().from(comunicadosPlataforma).where(eq(comunicadosPlataforma.id, id)),
    );
    if (!c) throw new ErroJob('comunicado não encontrado', { definitivo: true });
    const ids = ((c.filtro as { usuarioIds?: unknown }).usuarioIds ?? []) as string[];
    for (let i = 0; i < ids.length; i += LOTE)
      await comPlataforma(db, async (tx) => {
        const pessoas = await tx
          .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email })
          .from(usuarios)
          .where(and(inArray(usuarios.id, ids.slice(i, i + LOTE)), isNull(usuarios.anonimizadoEm)));
        for (const p of pessoas)
          await enfileirarEmailPlataforma(
            tx,
            {
              tipo: 'comunicado',
              para: p.email,
              usuarioId: p.id,
              chave: `comunicado:${c.id}:${p.id}`,
              email: emailComunicadoPlataforma({
                appUrl,
                nome: p.nome,
                titulo: c.titulo,
                texto: c.texto,
              }),
            },
            new Date(),
          );
      });
  };
}
