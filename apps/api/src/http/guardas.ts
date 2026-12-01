/**
 * Guardas declaradas no registro `ROTAS` (PRD §3, plano §9.1.1, D7). Ordem da guarda `membro`:
 * login completo (401 / 403 2fa_pendente) → X-Condominio validado contra `membros`
 * (403 condominio_invalido) → papel da rota (403 proibido) → 2FA para papéis de gestão
 * (403 2fa_obrigatorio) → reautenticação (403 reautenticar) → assinatura ativa nas mutações
 * (402 assinatura_vencida).
 *
 * Superadmin que não é membro só entra com um acesso de suporte vigente (PRD §3): apenas leitura,
 * com a visão do conselho, 2FA ativo e cada requisição na auditoria do condomínio.
 */
import type { FastifyRequest } from 'fastify';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { comPlataforma, schema, type Transacao } from '@kondify/db';
import { PAPEIS_COM_2FA, TOLERANCIA_MAXIMA_DIAS, type PapelCondominio } from '@kondify/shared';
import {
  HEADER_CONDOMINIO,
  HEADER_WEBHOOK_ASAAS,
  exigeAssinaturaAtiva,
  type DefinicaoRota,
} from '@kondify/shared/api';
import type { ContextoCondominio, Deps, UsuarioSessao } from '../contexto.js';
import { auditar, origemDe } from '../servicos/auditoria.js';
import { iguaisSeguro } from '../servicos/cripto.js';
import { emailsSindico } from '@kondify/shared/emails';
import { acessoDe, avisarSindicos, lerTolerancia } from '../servicos/plataforma.js';
import { reautenticacaoValida } from '../servicos/sessao.js';
import { falha } from './erros.js';

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Dias de tolerância depois do vencimento da assinatura do SaaS (PRD §3, §15). */
export const TOLERANCIA_ASSINATURA_DIAS = TOLERANCIA_MAXIMA_DIAS;

export interface ResultadoGuarda {
  usuario: UsuarioSessao | null;
  condominio: ContextoCondominio | null;
  prestadorId: string | null;
}

/** exigirLogin: sessão com o TOTP confirmado quando o 2FA está ativo. */
export function exigirLoginCompleto(u: UsuarioSessao | null): asserts u is UsuarioSessao {
  if (!u) throw falha('nao_autenticado');
  if (u.totpAtivo && !u.sessaoDoisFatoresEm) throw falha('2fa_pendente');
}

/** exigir2fa: 2FA ativo (e, por exigirLoginCompleto, confirmado nesta sessão). */
export function exigir2fa(u: UsuarioSessao): void {
  if (!u.totpAtivo) throw falha('2fa_obrigatorio');
}

export function exigirReautenticacao(u: UsuarioSessao, agora: Date): void {
  if (!reautenticacaoValida(u, agora)) throw falha('reautenticar');
}

/**
 * Escrita bloqueada pela regra única de acesso (`decidirAcesso`, A14): bloqueio manual vence tudo;
 * a liberação manual vigente vence a falta de pagamento; `inadimplente`, `suspensa` e `cancelada`
 * bloqueiam; `piloto` vale até `piloto_ate` e `ativa` até `proximo_vencimento`, mais a tolerância
 * configurada (15 dias sem configuração).
 */
export async function assinaturaVencida(
  tx: Transacao,
  condominioId: string,
  agora: Date,
): Promise<boolean> {
  const [c] = await tx
    .select({
      status: schema.condominios.statusAssinatura,
      pilotoAte: schema.condominios.pilotoAte,
      proximoVencimento: schema.assinaturasSaas.proximoVencimento,
      acessoManual: schema.condominios.acessoManual,
      acessoManualAte: schema.condominios.acessoManualAte,
    })
    .from(schema.condominios)
    .leftJoin(
      schema.assinaturasSaas,
      eq(schema.assinaturasSaas.condominioId, schema.condominios.id),
    )
    .where(eq(schema.condominios.id, condominioId))
    .limit(1);
  if (!c) return true;
  return !acessoDe(c, agora, await lerTolerancia(tx, agora)).escrita;
}

/** Papel com que o suporte lê os dados do condomínio. */
const PAPEL_SUPORTE: PapelCondominio = 'conselheiro';

async function guardaSuporte(
  def: DefinicaoRota & { guarda: { tipo: 'membro' } },
  req: FastifyRequest,
  u: UsuarioSessao,
  condominioId: string,
  deps: Deps,
  agora: Date,
): Promise<ContextoCondominio> {
  if (u.papelPlataforma !== 'superadmin') throw falha('condominio_invalido');
  const a = schema.acessosSuporte;
  const [acesso] = await comPlataforma(deps.db, (tx) =>
    tx
      .select({ id: a.id })
      .from(a)
      .where(and(eq(a.condominioId, condominioId), isNull(a.revogadoEm), gt(a.expiraEm, agora)))
      .limit(1),
  );
  if (!acesso) throw falha('condominio_invalido');
  exigir2fa(u);
  // SSE fica de fora: a conexão aberta sobreviveria ao fim do acesso.
  if (def.metodo !== 'GET' || def.resposta === 'sse' || !def.guarda.papeis.includes(PAPEL_SUPORTE))
    throw falha('proibido', 'O acesso de suporte é só de leitura.');
  if (def.guarda.reautenticacao) exigirReautenticacao(u, agora);
  await comPlataforma(deps.db, async (tx) => {
    await auditar(
      tx,
      {
        condominioId,
        usuarioId: u.id,
        acao: 'suporte.leitura',
        entidade: 'acesso_suporte',
        entidadeId: acesso.id,
        depois: { caminho: req.url.split('?')[0] },
        origem: origemDe(req),
      },
      agora,
    );
    // A14: o síndico sabe quando o suporte começou a usar o acesso (uma vez por acesso).
    const [c] = await tx
      .select({ nome: schema.condominios.nomeFantasia })
      .from(schema.condominios)
      .where(eq(schema.condominios.id, condominioId));
    await avisarSindicos(
      tx,
      deps.config,
      {
        condominioId,
        condominio: c?.nome ?? '',
        tipo: 'suporte_usado',
        chave: `suporte_usado:${acesso.id}`,
        montar: emailsSindico.suporteUsado,
      },
      agora,
    );
  });
  return { id: condominioId, papeis: [PAPEL_SUPORTE], unidadeIds: [] };
}

async function guardaMembro(
  def: DefinicaoRota & { guarda: { tipo: 'membro' } },
  req: FastifyRequest,
  deps: Deps,
  agora: Date,
): Promise<ContextoCondominio> {
  const u = req.usuario;
  exigirLoginCompleto(u);
  const cab = req.headers[HEADER_CONDOMINIO];
  if (typeof cab !== 'string' || !RE_UUID.test(cab)) throw falha('condominio_invalido');
  const condominioId = cab.toLowerCase();
  const { linhas, vencida } = await comPlataforma(deps.db, async (tx) => {
    const linhas = await tx
      .select({ papel: schema.membros.papel, unidadeId: schema.membros.unidadeId })
      .from(schema.membros)
      .where(
        and(
          eq(schema.membros.usuarioId, u.id),
          eq(schema.membros.condominioId, condominioId),
          eq(schema.membros.ativo, true),
        ),
      );
    const vencida =
      linhas.length > 0 && exigeAssinaturaAtiva(def)
        ? await assinaturaVencida(tx, condominioId, agora)
        : false;
    return { linhas, vencida };
  });
  if (linhas.length === 0) return guardaSuporte(def, req, u, condominioId, deps, agora);
  const papeis = [...new Set(linhas.map((l) => l.papel as PapelCondominio))];
  if (!papeis.some((p) => def.guarda.papeis.includes(p))) throw falha('proibido');
  // D7: qualquer papel de gestão neste condomínio exige 2FA em todas as rotas dele.
  if (papeis.some((p) => PAPEIS_COM_2FA.includes(p))) exigir2fa(u);
  if (def.guarda.reautenticacao) exigirReautenticacao(u, agora);
  if (vencida) throw falha('assinatura_vencida');
  const unidadeIds = linhas
    .filter((l) => l.papel === 'morador' && l.unidadeId)
    .map((l) => l.unidadeId as string);
  return { id: condominioId, papeis, unidadeIds: [...new Set(unidadeIds)] };
}

/** Aplica a guarda da rota; lança ErroHttp (401/402/403) se não passar. */
export async function aplicarGuarda(
  def: DefinicaoRota,
  req: FastifyRequest,
  deps: Deps,
  agora: Date,
): Promise<ResultadoGuarda> {
  const g = def.guarda;
  const u = req.usuario;
  switch (g.tipo) {
    case 'publica':
      return { usuario: u, condominio: null, prestadorId: null };
    case 'webhook': {
      if (g.provedor === 'asaas') {
        const recebido = req.headers[HEADER_WEBHOOK_ASAAS];
        const esperado = deps.config.asaasWebhookToken;
        if (!esperado || typeof recebido !== 'string' || !iguaisSeguro(recebido, esperado))
          throw falha('webhook_invalido');
      }
      // Banco: a assinatura depende da conexão (:contaId) e é validada pelo handler (tarefa A7)
      // com o corpo bruto (`req.corpoBruto`), em tempo constante.
      return { usuario: null, condominio: null, prestadorId: null };
    }
    case 'sessao':
      if (!u) throw falha('nao_autenticado');
      return { usuario: u, condominio: null, prestadorId: null };
    case 'login':
      exigirLoginCompleto(u);
      if (g.doisFatores) exigir2fa(u);
      if (g.reautenticacao) exigirReautenticacao(u, agora);
      return { usuario: u, condominio: null, prestadorId: null };
    case 'membro': {
      const condominio = await guardaMembro(
        def as DefinicaoRota & { guarda: { tipo: 'membro' } },
        req,
        deps,
        agora,
      );
      return { usuario: u, condominio, prestadorId: null };
    }
    case 'prestador': {
      exigirLoginCompleto(u);
      const [p] = await comPlataforma(deps.db, (tx) =>
        tx
          .select({ id: schema.prestadores.id })
          .from(schema.prestadores)
          .where(eq(schema.prestadores.usuarioId, u.id))
          .limit(1),
      );
      if (!p) throw falha('proibido');
      return { usuario: u, condominio: null, prestadorId: p.id };
    }
    case 'superadmin':
      exigirLoginCompleto(u);
      if (u.papelPlataforma !== 'superadmin') throw falha('proibido');
      exigir2fa(u);
      if (g.reautenticacao) exigirReautenticacao(u, agora);
      return { usuario: u, condominio: null, prestadorId: null };
  }
}
