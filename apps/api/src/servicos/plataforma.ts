/**
 * Plataforma (A14): preço e prazos vigentes, regra de acesso e e-mails da plataforma na fila.
 * O worker tem as mesmas funções de e-mail em apps/worker/src/plataformaEmail.ts (ele não importa
 * a API): os dois gravam `emails_plataforma` + job `plataforma.email` na transação da mudança.
 */
import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { dataSql, schema, type Transacao } from '@kondify/db';
import { PLANO_CONTAS_PADRAO } from '@kondify/db/seed';
import {
  diaEmSaoPaulo,
  decidirAcesso,
  somarDias,
  TOLERANCIA_MAXIMA_DIAS,
  type EntradaAcesso,
} from '@kondify/shared';
import {
  CATEGORIAS_ALERTA,
  emailAlerta,
  emailsSindico,
  type CategoriaAlerta,
  type EmailMontado,
} from '@kondify/shared/emails';
import type { Config } from '../config.js';
import { comErroDoBanco } from '../http/erros.js';

const {
  condominios,
  configuracoesPlataforma,
  emailsPlataforma,
  estadoPlataforma,
  jobs,
  membros,
  planoContas,
  precosClientes,
  usuarios,
} = schema;

/** "ana@exemplo.com" → "a***@exemplo.com". O histórico nunca guarda o endereço inteiro. */
export function mascararEmail(email: string): string {
  const [u = '', d = ''] = email.split('@');
  return `${u.slice(0, 1)}***@${d}`;
}

/**
 * As tabelas da plataforma não abrem para o papel `kondify_aplicacao`. A assinatura do síndico
 * (rota de condomínio) precisa só do preço e do prazo vigentes: esta leitura curta troca para o
 * papel da plataforma na mesma transação e volta ao papel anterior, com o RLS do condomínio
 * ainda configurado. Só para código da plataforma (preço, prazo e e-mails da assinatura); nunca
 * chame código que dependa de entrada do usuário além de ids já conferidos.
 */
export async function comoPlataforma<T>(tx: Transacao, fn: () => Promise<T>): Promise<T> {
  const r = await tx.execute<{ papel: string }>(sql`select current_user as papel`);
  const papel = ((r as unknown as { rows?: { papel: string }[] }).rows ??
    (r as unknown as { papel: string }[]))[0]?.papel;
  if (papel === 'kondify_plataforma') return fn();
  if (papel !== 'kondify_aplicacao') throw new Error('papel inesperado na transação');
  await tx.execute(sql`set local role kondify_plataforma`);
  try {
    return await fn();
  } finally {
    await tx.execute(sql`set local role kondify_aplicacao`);
  }
}

export interface PlanoVigente {
  origem: 'banco' | 'ambiente' | 'nenhuma';
  precoBaseCentavos: number | null;
  precoPorUnidadeCentavos: number | null;
  /** Nulo: sem configuração no banco, o teste nasce sem prazo (comportamento anterior). */
  diasTeste: number | null;
  diasTolerancia: number;
}

/** A configuração do banco vale assim que existir; antes, as variáveis de ambiente. */
export async function lerPlanoVigente(
  tx: Transacao,
  config: Config,
  agora: Date,
): Promise<PlanoVigente> {
  const [c] = await tx
    .select()
    .from(configuracoesPlataforma)
    .where(lte(configuracoesPlataforma.vigenteDesde, agora))
    .orderBy(desc(configuracoesPlataforma.vigenteDesde), desc(configuracoesPlataforma.id))
    .limit(1);
  if (c)
    return {
      origem: 'banco',
      precoBaseCentavos: c.precoBaseCentavos,
      precoPorUnidadeCentavos: c.precoPorUnidadeCentavos,
      diasTeste: c.diasTeste,
      diasTolerancia: c.diasTolerancia,
    };
  const { precoBaseCentavos: base, precoPorUnidadeCentavos: unidade } = config;
  const temPreco = base !== null && unidade !== null && base + unidade > 0;
  return {
    origem: temPreco ? 'ambiente' : 'nenhuma',
    precoBaseCentavos: temPreco ? base : null,
    precoPorUnidadeCentavos: temPreco ? unidade : null,
    diasTeste: null,
    diasTolerancia: TOLERANCIA_MAXIMA_DIAS,
  };
}

/** Só a tolerância: o que a guarda precisa em cada mutação. */
export async function lerTolerancia(tx: Transacao, agora: Date): Promise<number> {
  const [c] = await tx
    .select({ dias: configuracoesPlataforma.diasTolerancia })
    .from(configuracoesPlataforma)
    .where(lte(configuracoesPlataforma.vigenteDesde, agora))
    .orderBy(desc(configuracoesPlataforma.vigenteDesde), desc(configuracoesPlataforma.id))
    .limit(1);
  return c?.dias ?? TOLERANCIA_MAXIMA_DIAS;
}

export const acessoDe = (e: EntradaAcesso, agora: Date, tolerancia: number) =>
  decidirAcesso(e, diaEmSaoPaulo(agora), tolerancia);

export interface EmailPlataforma {
  tipo: string;
  para: string;
  usuarioId?: string | null;
  condominioId?: string | null;
  /** Idempotência: a mesma chave nunca gera outro envio. */
  chave: string;
  email: EmailMontado;
}

/** Grava o histórico e o job na transação de quem chama. Devolve se era novo. */
export async function enfileirarEmailPlataforma(
  tx: Transacao,
  e: EmailPlataforma,
  agora: Date,
): Promise<boolean> {
  const [r] = await tx
    .insert(emailsPlataforma)
    .values({
      tipo: e.tipo,
      usuarioId: e.usuarioId ?? null,
      condominioId: e.condominioId ?? null,
      destinatarioMascarado: mascararEmail(e.para),
      chaveUnica: e.chave,
      criadoEm: agora,
    })
    .onConflictDoNothing({ target: emailsPlataforma.chaveUnica })
    .returning({ id: emailsPlataforma.id });
  if (!r) return false;
  await tx.insert(jobs).values({
    tipo: 'plataforma.email',
    condominioId: e.condominioId ?? null,
    chaveUnica: `plataforma.email:${r.id}`,
    payload: { registroId: r.id, para: e.para, ...e.email },
    executarEm: agora,
  });
  return true;
}

/** Síndicos ativos do condomínio (quem responde pela assinatura). */
export function sindicosDe(tx: Transacao, condominioId: string) {
  return tx
    .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .where(
      and(
        eq(membros.condominioId, condominioId),
        eq(membros.papel, 'sindico'),
        eq(membros.ativo, true),
        isNull(usuarios.anonimizadoEm),
      ),
    );
}

/** Um e-mail por síndico; a chave recebe o id de cada um. */
export async function avisarSindicos(
  tx: Transacao,
  config: Config,
  d: {
    condominioId: string;
    condominio: string;
    tipo: string;
    chave: string;
    montar: (b: { appUrl: string; nome: string; condominio: string }) => EmailMontado;
  },
  agora: Date,
): Promise<void> {
  for (const s of await sindicosDe(tx, d.condominioId))
    await enfileirarEmailPlataforma(
      tx,
      {
        tipo: d.tipo,
        para: s.email,
        usuarioId: s.id,
        condominioId: d.condominioId,
        chave: `${d.chave}:${s.id}`,
        email: d.montar({ appUrl: config.appUrl, nome: s.nome, condominio: d.condominio }),
      },
      agora,
    );
}

/** Preço próprio ou desconto vigente do cliente (o mais novo). */
export async function precoClienteVigente(tx: Transacao, condominioId: string, agora: Date) {
  const hoje = diaEmSaoPaulo(agora);
  const [p] = await tx
    .select()
    .from(precosClientes)
    .where(
      and(
        eq(precosClientes.condominioId, condominioId),
        isNull(precosClientes.revogadoEm),
        sql`(${precosClientes.validoAte} is null or ${precosClientes.validoAte} >= ${hoje}::date)`,
      ),
    )
    .orderBy(desc(precosClientes.criadoEm), desc(precosClientes.id))
    .limit(1);
  return p ?? null;
}

/**
 * Valor mensal pela configuração vigente e pelo preço do cliente. Nulo: sem preço definido
 * (nunca zero). Desconto em inteiros: arredonda para o centavo mais próximo.
 */
export function aplicarPrecoCliente(
  calculado: number,
  p: { valorMensalCentavos: number | null; descontoPercentual: number | null } | null,
): number {
  if (p?.valorMensalCentavos) return p.valorMensalCentavos;
  if (p?.descontoPercentual)
    return Math.floor((calculado * (100 - p.descontoPercentual) + 50) / 100);
  return calculado;
}

export async function valorCalculado(
  tx: Transacao,
  config: Config,
  condominioId: string,
  unidades: number,
  agora: Date,
): Promise<number | null> {
  const plano = await lerPlanoVigente(tx, config, agora);
  if (plano.precoBaseCentavos === null || plano.precoPorUnidadeCentavos === null) return null;
  const calculado = plano.precoBaseCentavos + plano.precoPorUnidadeCentavos * unidades;
  return aplicarPrecoCliente(calculado, await precoClienteVigente(tx, condominioId, agora));
}

/**
 * Cria o condomínio com o plano de contas padrão. O teste (`piloto_ate`) segue os dias da
 * configuração; sem configuração no banco, nasce sem prazo, como antes da A14.
 */
export async function criarCondominioBase(
  tx: Transacao,
  config: Config,
  dados: Omit<typeof condominios.$inferInsert, 'id' | 'pilotoAte' | 'statusAssinatura'>,
  agora: Date,
) {
  const plano = await lerPlanoVigente(tx, config, agora);
  const [c] = await comErroDoBanco(
    tx
      .insert(condominios)
      .values({
        ...dados,
        pilotoAte:
          plano.diasTeste === null ? null : somarDias(diaEmSaoPaulo(agora), plano.diasTeste),
        criadoEm: agora,
      })
      .returning(),
    { '23505': 'Este CNPJ já está cadastrado no Kondify.' },
  );
  const condominioId = c!.id;
  const grupos = new Map<string, string>();
  for (const filhas of [false, true]) {
    const linhas = PLANO_CONTAS_PADRAO.filter(([codigo]) => codigo.includes('.') === filhas);
    const criadas = await tx
      .insert(planoContas)
      .values(
        linhas.map(([codigo, nome, natureza]) => ({
          condominioId,
          codigo,
          nome,
          natureza,
          paiId: grupos.get(codigo.split('.')[0]!) ?? null,
          padrao: true,
        })),
      )
      .returning({ id: planoContas.id, codigo: planoContas.codigo });
    for (const g of criadas) grupos.set(g.codigo, g.id);
  }
  await alertarSuperadmins(
    tx,
    config,
    {
      categoria: 'novo_cliente',
      chave: 'novo',
      titulo: 'Novo cliente',
      texto: `${c!.nomeFantasia} entrou no Kondify. Os novos clientes do dia ficam em Clientes.`,
      caminho: '/super/clientes',
    },
    agora,
  );
  return c!;
}

const LIMITA = ['inadimplente', 'suspensa', 'cancelada'];

/** E-mails da mudança de situação (síndico e, no cancelamento, superadmins). */
export async function avisarMudancaSituacao(
  tx: Transacao,
  config: Config,
  c: { id: string; nome: string },
  de: string,
  para: string,
  agora: Date,
): Promise<void> {
  if (de === para) return;
  const montar =
    para === 'suspensa'
      ? emailsSindico.suspenso
      : para === 'inadimplente'
        ? emailsSindico.acessoLimitado
        : para === 'cancelada'
          ? emailsSindico.assinaturaCancelada
          : LIMITA.includes(de)
            ? emailsSindico.restabelecido
            : null;
  if (montar)
    await avisarSindicos(
      tx,
      config,
      {
        condominioId: c.id,
        condominio: c.nome,
        tipo: `situacao_${para}`,
        chave: `situacao:${c.id}:${para}:${agora.getTime()}`,
        montar,
      },
      agora,
    );
  if (para === 'cancelada' || para === 'inadimplente')
    await alertarSuperadmins(
      tx,
      config,
      {
        categoria: para === 'cancelada' ? 'cancelamento' : 'inadimplencia',
        chave: c.id,
        titulo: para === 'cancelada' ? 'Assinatura cancelada' : 'Cliente inadimplente',
        texto: `${c.nome}: a assinatura passou para "${para}".`,
        caminho: `/super/clientes/${c.id}`,
      },
      agora,
    );
}

export const chavePreferenciaAlertas = (usuarioId: string) => `alertas:${usuarioId}`;

/** Categorias não críticas desligadas pelo superadmin. */
export async function alertasDesligados(tx: Transacao, ids: string[]) {
  if (!ids.length) return new Map<string, string[]>();
  const linhas = await tx
    .select()
    .from(estadoPlataforma)
    .where(inArray(estadoPlataforma.chave, ids.map(chavePreferenciaAlertas)));
  return new Map(
    linhas.map((l) => [
      l.chave.slice('alertas:'.length),
      ((l.valor as { desligadas?: string[] }).desligadas ?? []).filter((c) =>
        CATEGORIAS_ALERTA.some((x) => x.id === c && !x.critica),
      ),
    ]),
  );
}

/**
 * Alerta para os superadmins ativos. Agrupado: um por dia para a mesma categoria e `chave`.
 * Críticos não podem ser desligados.
 */
export async function alertarSuperadmins(
  tx: Transacao,
  config: Config,
  a: { categoria: CategoriaAlerta; chave: string; titulo: string; texto: string; caminho: string },
  agora: Date,
): Promise<void> {
  const admins = await tx
    .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email })
    .from(usuarios)
    .where(
      and(
        eq(usuarios.papelPlataforma, 'superadmin'),
        isNull(usuarios.anonimizadoEm),
        sql`(${usuarios.bloqueadoAte} is null or ${usuarios.bloqueadoAte} <= ${dataSql(agora)}::timestamptz)`,
      ),
    );
  const desligadas = await alertasDesligados(
    tx,
    admins.map((u) => u.id),
  );
  const dia = diaEmSaoPaulo(agora);
  for (const u of admins) {
    if (desligadas.get(u.id)?.includes(a.categoria)) continue;
    await enfileirarEmailPlataforma(
      tx,
      {
        tipo: `alerta_${a.categoria}`,
        para: u.email,
        usuarioId: u.id,
        chave: `alerta:${a.categoria}:${a.chave}:${dia}:${u.id}`,
        email: emailAlerta({ appUrl: config.appUrl, nome: u.nome, ...a }),
      },
      agora,
    );
  }
}
