/**
 * Saúde da plataforma no /super (A14). Cada parte é lida em separado: se a leitura falhar, ela
 * aparece como "sem informação", nunca como "ok". Nada de comandos, logs brutos ou Docker:
 * só o banco, o sistema de arquivos das pastas da aplicação e o sinal de vida do worker.
 */
import { statfs } from 'node:fs/promises';
import { and, count, eq, gt, inArray, lt, min, sql } from 'drizzle-orm';
import { schema } from '@kondify/db';
import type { Contexto, SaidaHandler } from '../../http/registrar.js';
import {
  copiaExternaAtrasada,
  errosPorRota,
  situacaoBackup,
  situacaoCopiaExterna,
} from '../../servicos/super.js';
import { WORKER_PARADO_MS, sinalDoWorker } from './visao.js';

const { conexoesBancarias, emailsPlataforma, estadoPlataforma, jobs, webhookAsaasEventos } = schema;
type Item = SaidaHandler<'superSaude'>['itens'][number];
type Situacao = Item['situacao'];
const MB = 1024 * 1024;
const HORA = 60 * 60_000;

const DATA_HORA = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});
const quando = (d: Date | string | null | undefined) =>
  d ? DATA_HORA.format(new Date(d)) : 'nenhum';

const linhas = <T>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];

export async function itensSaude(ctx: Contexto<'superSaude'>): Promise<Item[]> {
  const { tx, agora, deps } = ctx;
  const lidoEm = agora.toISOString();
  const itens: Item[] = [];
  /** Lê uma parte; erro vira "sem informação". */
  const ler = async (
    chave: string,
    nome: string,
    fn: () => Promise<{ situacao: Situacao; detalhe: string; acao?: string | null }>,
  ) => {
    try {
      // Savepoint: um erro de SQL numa parte não derruba a transação das outras.
      const r = await tx.transaction(() => fn());
      itens.push({ chave, nome, lidoEm, acao: null, ...r });
    } catch {
      itens.push({
        chave,
        nome,
        lidoEm,
        situacao: 'sem_informacao',
        detalhe: 'Não foi possível ler esta parte agora.',
        acao: 'Atualize em alguns minutos. Se continuar, confira os logs da VPS.',
      });
    }
  };
  const worker = await sinalDoWorker(tx).catch(() => null);
  const w = (worker?.valor ?? {}) as {
    versao?: string;
    email?: string | null;
    push?: boolean;
    bancos?: boolean;
    asaas?: string | null;
    memoriaMb?: number;
  };

  await ler('api', 'API', async () => {
    const mb = Math.round(process.memoryUsage().rss / MB);
    return {
      situacao: mb > 400 ? 'atencao' : 'ok',
      detalhe: `Versão ${deps.config.versao}. Memória do processo: ${mb} MB.`,
      acao:
        mb > 400
          ? 'A API está usando mais memória que o orçamento (plano §10). Reinicie no próximo deploy.'
          : null,
    };
  });
  await ler('banco', 'Banco de dados', async () => {
    const [r] = linhas<{ tamanho: string }>(
      await tx.execute(sql`select pg_database_size(current_database())::text as tamanho`),
    );
    // A tabela das migrações é do usuário dono; sem permissão de leitura, o painel diz isso.
    const migracoes = await tx
      .transaction(async (t2) => {
        const [m] = linhas<{ n: number; ultima: string }>(
          await t2.execute(sql`select count(*)::int as n, max(created_at)::text as ultima
            from drizzle.__drizzle_migrations`),
        );
        return `${m!.n} aplicadas`;
      })
      .catch(() => 'sem permissão de leitura para conferir');
    return {
      situacao: 'ok',
      detalhe: `Conexão ok. Tamanho: ${Math.round(Number(r!.tamanho) / MB)} MB. Migrações: ${migracoes}.`,
    };
  });
  await ler('worker', 'Worker', async () => {
    if (!worker)
      return {
        situacao: 'falha',
        detalhe: 'O worker nunca deu sinal de vida.',
        acao: 'Confira o container do worker na VPS.',
      };
    const parado = agora.getTime() - worker.atualizadoEm.getTime() > WORKER_PARADO_MS;
    return {
      situacao: parado ? 'falha' : 'ok',
      detalhe: `Último sinal: ${quando(worker.atualizadoEm)}. Versão ${w.versao ?? '?'}, memória ${w.memoriaMb ?? '?'} MB.`,
      acao: parado
        ? 'O worker parou: a fila, os e-mails e o Asaas não andam. Este aviso não sai por e-mail, porque é o worker que envia.'
        : null,
    };
  });
  for (const [chave, nome, pasta] of [
    ['disco_arquivos', 'Disco (arquivos)', deps.config.arquivosDir],
    ['disco_backups', 'Disco (backups)', deps.config.backupDir],
  ] as const)
    await ler(chave, nome, async () => {
      const s = await statfs(pasta);
      const livre = (s.bavail * s.bsize) / (s.blocks * s.bsize);
      const pct = Math.round(livre * 100);
      return {
        situacao: livre < 0.05 ? 'falha' : livre < 0.15 ? 'atencao' : 'ok',
        detalhe: `${pct}% livre (${Math.round((s.bavail * s.bsize) / MB / 1024)} GB).`,
        acao: livre < 0.15 ? 'Libere espaço na VPS sem apagar dados de outros projetos.' : null,
      };
    });
  await ler('fila', 'Fila de jobs', async () => {
    const porTipo = await tx
      .select({ tipo: jobs.tipo, n: count(), antigo: min(jobs.executarEm) })
      .from(jobs)
      .where(inArray(jobs.status, ['pendente', 'falhou']))
      .groupBy(jobs.tipo);
    const antigo = porTipo.reduce<Date | null>(
      (m, p) => (p.antigo && (!m || p.antigo < m) ? p.antigo : m),
      null,
    );
    const idade = antigo ? agora.getTime() - antigo.getTime() : 0;
    const [m] = await tx.select({ n: count() }).from(jobs).where(eq(jobs.status, 'morto'));
    return {
      situacao: idade > HORA || m!.n > 0 ? 'atencao' : 'ok',
      detalhe: `${porTipo.map((p) => `${p.tipo}: ${p.n}`).join(', ') || 'Nada esperando'}. Mais antigo: ${Math.round(idade / 60_000)} min. Mortos: ${m!.n}.`,
      acao: m!.n
        ? 'Veja os jobs mortos em Jobs e reprocesse os que puderem.'
        : idade > HORA
          ? 'A fila está atrasada: confira o worker.'
          : null,
    };
  });
  await ler('email', 'E-mail', async () => {
    const [e] = await tx
      .select({
        dia: sql<number>`count(*) filter (where ${emailsPlataforma.status} = 'enviado' and ${emailsPlataforma.enviadoEm} > ${new Date(agora.getTime() - 24 * HORA).toISOString()}::timestamptz)::int`,
        semana: sql<number>`count(*) filter (where ${emailsPlataforma.status} = 'enviado')::int`,
        falhasDia: sql<number>`count(*) filter (where ${emailsPlataforma.status} = 'falhou' and ${emailsPlataforma.criadoEm} > ${new Date(agora.getTime() - 24 * HORA).toISOString()}::timestamptz)::int`,
        falhasSemana: sql<number>`count(*) filter (where ${emailsPlataforma.status} = 'falhou')::int`,
      })
      .from(emailsPlataforma)
      .where(gt(emailsPlataforma.criadoEm, new Date(agora.getTime() - 7 * 24 * HORA)));
    const [outros] = await tx
      .select({
        enviados: sql<number>`count(*) filter (where ${jobs.status} = 'concluido')::int`,
        mortos: sql<number>`count(*) filter (where ${jobs.status} = 'morto')::int`,
      })
      .from(jobs)
      .where(
        and(
          eq(jobs.tipo, 'email.enviar'),
          gt(jobs.atualizadoEm, new Date(agora.getTime() - 7 * 24 * HORA)),
        ),
      );
    const provedor = worker ? (w.email ?? null) : undefined;
    if (provedor === undefined) throw new Error('sem sinal do worker');
    return {
      situacao: !provedor ? 'falha' : e!.falhasDia > 0 ? 'atencao' : 'ok',
      detalhe: `Provedor: ${provedor ?? 'nenhum'}. Plataforma: ${e!.dia} enviados e ${e!.falhasDia} falhas em 24 h; ${e!.semana} e ${e!.falhasSemana} em 7 dias. Contas e avisos: ${outros!.enviados} enviados e ${outros!.mortos} falhas em 7 dias.`,
      acao: !provedor
        ? 'Configure VELOMAIL_API_KEY ou SMTP no .env da VPS.'
        : e!.falhasDia
          ? 'Veja os envios com falha em Comunicação.'
          : null,
    };
  });
  await ler('asaas', 'Asaas', async () => {
    const [ev] = await tx
      .select({ n: count() })
      .from(webhookAsaasEventos)
      .where(
        and(
          sql`${webhookAsaasEventos.processadoEm} is null`,
          lt(webhookAsaasEventos.criadoEm, new Date(agora.getTime() - HORA)),
        ),
      );
    const [e] = await tx.select().from(estadoPlataforma).where(eq(estadoPlataforma.chave, 'asaas'));
    const contato = (e?.valor as { ultimoContatoEm?: string } | undefined)?.ultimoContatoEm;
    if (!deps.config.asaasConfigurado)
      return {
        situacao: 'atencao',
        detalhe: 'Asaas não configurado.',
        acao: 'Cadastre a secret ASAAS_API_KEY no GitHub e rode o deploy (D48).',
      };
    return {
      situacao: ev!.n > 0 ? 'atencao' : 'ok',
      detalhe: `Último contato com sucesso: ${quando(contato)}. Eventos parados há mais de 1 h: ${ev!.n}.`,
      acao: ev!.n ? 'Veja as pendências em Assinaturas.' : null,
    };
  });
  await ler('bancos', 'Bancos dos condomínios', async () => {
    const [c] = await tx
      .select({ n: count() })
      .from(conexoesBancarias)
      .where(eq(conexoesBancarias.status, 'erro'));
    return {
      situacao: c!.n ? 'atencao' : 'ok',
      detalhe: `${c!.n} conexão(ões) com erro.`,
      acao: c!.n ? 'O síndico do condomínio precisa revisar a credencial do banco.' : null,
    };
  });
  await ler('push', 'Notificações push', async () => {
    if (!worker) throw new Error('sem sinal do worker');
    return {
      situacao: w.push ? 'ok' : 'atencao',
      detalhe: w.push ? 'Web Push configurado.' : 'Web Push sem chaves VAPID.',
      acao: w.push ? null : 'Preencha as chaves VAPID no .env da VPS.',
    };
  });
  await ler('backup', 'Backup', async () => {
    const b = await situacaoBackup(deps.config.backupDir, agora);
    const problema = b.backupAtrasado
      ? 'falha'
      : b.cifrado === false
        ? 'falha'
        : b.cifrado === null
          ? 'atencao'
          : 'ok';
    return {
      situacao: problema,
      detalhe: `Último: ${quando(b.ultimoBackup)}. Cifrado: ${b.cifrado === null ? 'sem informação' : b.cifrado ? 'sim' : 'NÃO'}. Tamanho: ${b.tamanhoBytes === null ? 'sem informação' : `${Math.round(b.tamanhoBytes / MB)} MB`}.`,
      acao: b.backupAtrasado
        ? 'Não há backup das últimas 26 h: confira o worker e a pasta de backups.'
        : b.cifrado === false
          ? 'Preencha BACKUP_CHAVE_PUBLICA no .env: não cadastre dados reais sem cifra.'
          : null,
    };
  });
  await ler('copia_externa', 'Cópia fora da VPS', async () => {
    const c = await situacaoCopiaExterna(deps.config.backupDir, agora);
    const estado = copiaExternaAtrasada(c.idadeMs);
    const abre =
      c.decifra === 'ok' ? 'sim' : c.decifra === 'nao_testado' ? 'não testado' : 'sem informação';
    return {
      situacao: estado === 'em_dia' ? 'ok' : estado === 'muito_atrasada' ? 'falha' : 'atencao',
      detalhe:
        estado === 'sem_copia'
          ? 'Nenhuma cópia dos backups fora da VPS registrada.'
          : `Última: ${quando(c.ultimaCopia)}. Arquivos: ${c.arquivos ?? 'sem informação'}. Abre com a chave: ${abre}.`,
      acao:
        estado === 'sem_copia'
          ? 'Agende o infra/backup/copia-externa.sh numa máquina fora da VPS (docs/DEPLOY.md §3).'
          : estado === 'em_dia'
            ? null
            : 'A cópia fora da VPS parou: confira a máquina que roda o copia-externa.sh.',
    };
  });
  await ler('versoes', 'Versões', async () => ({
    situacao: worker && w.versao && w.versao !== deps.config.versao ? 'atencao' : 'ok',
    detalhe: `API ${deps.config.versao}; worker ${w.versao ?? 'sem sinal'}.`,
    acao:
      worker && w.versao && w.versao !== deps.config.versao
        ? 'API e worker em versões diferentes: o deploy pode estar pela metade.'
        : null,
  }));
  await ler('erros', 'Erros por rota', async () => {
    const e = errosPorRota(deps);
    const total = e.reduce((s, x) => s + x.erros, 0);
    return {
      situacao: total ? 'atencao' : 'ok',
      detalhe: total
        ? e
            .slice(0, 5)
            .map((x) => `${x.rota}: ${x.erros}`)
            .join('; ')
        : 'Nenhum erro 5xx desde o último deploy.',
      acao: total ? 'Confira os logs da API na VPS.' : null,
    };
  });
  return itens;
}
