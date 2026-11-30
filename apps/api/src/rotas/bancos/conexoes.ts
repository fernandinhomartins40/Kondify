/**
 * Conexões bancárias (PRD §8.1): só o síndico, com a reautenticação que `ROTAS` exige. A credencial
 * entra, é cifrada e nunca volta: respostas e auditoria levam só os nomes dos campos.
 */
import { randomUUID } from 'node:crypto';
import { asc, eq, ne } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  cifrarCampos,
  cifrarCertificado,
  criarBanco,
  lerCampos,
  type CertificadoGuardado,
} from '@kondify/financeiro/bancosConexao';
import {
  ehCnab,
  enfileirarBanco,
  registrarPendentes,
  temBoletoAtivo,
} from '@kondify/financeiro/financeiroBanco';
import { ErroBancario, type BancoCnab } from '@kondify/bancos';
import { SO_SINDICO } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers } from '../../http/registrar.js';
import {
  certificadoDoArquivo,
  certificadoDosCampos,
  exigirProvedorDisponivel,
  exigirUsoDeCertificado,
  montarCampos,
  mudouDeConta,
  respostaConexao,
} from '../../servicos/bancosConexoes.js';
import { exigirConta } from '../../servicos/financeiroBase.js';
import { registrar, tem, type Quem } from '../financeiro/comum.js';

const { conexoesBancarias } = schema;

/** `ROTAS` deixa o subsíndico listar e testar, mas a regra do módulo é só o síndico. */
function exigirSindico(ctx: Quem): void {
  if (!tem(ctx, SO_SINDICO)) throw falha('proibido', 'Só o síndico acessa as conexões bancárias.');
}

async function travarConexao(tx: Transacao, id: string) {
  const [c] = await tx
    .select()
    .from(conexoesBancarias)
    .where(eq(conexoesBancarias.id, id))
    .for('update');
  if (!c || c.status === 'desativada') throw falha('nao_encontrado');
  return c;
}

interface Segredos {
  credenciais?: Record<string, string>;
  certificadoArquivoId?: string;
}

async function lerCertificado(
  ctx: Quem,
  provedor: string,
  { credenciais = {}, certificadoArquivoId }: Segredos,
): Promise<{ certificado: CertificadoGuardado | null; apagar?: () => Promise<void> }> {
  if (!certificadoArquivoId) return { certificado: certificadoDosCampos(provedor, credenciais) };
  exigirUsoDeCertificado(provedor);
  return certificadoDoArquivo(
    ctx.tx,
    ctx.deps.config.arquivosDir,
    certificadoArquivoId,
    ctx.usuario.id,
    credenciais.senhaCertificado?.trim(),
  );
}

/**
 * Credencial atual, ou vazia se não abre mais (ex.: a chave mestra mudou): aí tudo precisa ser
 * preenchido de novo, e vale a regra de mudança de conta.
 */
function camposAtuais(ctx: Quem, c: typeof conexoesBancarias.$inferSelect): Record<string, string> {
  try {
    return lerCampos(ctx.deps.config, c);
  } catch (e) {
    if (!(e instanceof ErroBancario)) throw e;
    return {};
  }
}

const preenchidos = (campos: Record<string, string>, comCertificado: boolean) => [
  ...Object.keys(campos).sort(),
  ...(comCertificado ? ['certificado'] : []),
];

export const handlersConexoes: Handlers = {
  async conexoesListar(ctx) {
    exigirSindico(ctx);
    const lista = await ctx.tx
      .select()
      .from(conexoesBancarias)
      .where(ne(conexoesBancarias.status, 'desativada'))
      .orderBy(asc(conexoesBancarias.criadoEm), asc(conexoesBancarias.id));
    return { itens: lista.map((c) => respostaConexao(c, ctx.deps.config.appUrl)) };
  },

  async conexaoCriar(ctx) {
    exigirSindico(ctx);
    const { contaFinanceiraId, provedor, bancoCnab, ...segredos } = ctx.corpo;
    const { config } = ctx.deps;
    exigirProvedorDisponivel(provedor, bancoCnab, config.ambiente);
    await exigirConta(ctx.tx, contaFinanceiraId);
    const { campos } = montarCampos(provedor, {}, segredos.credenciais, config.ambiente);
    const { certificado, apagar } = await lerCertificado(ctx, provedor, segredos);
    const id = randomUUID();
    const [c] = await ctx.tx
      .insert(conexoesBancarias)
      .values({
        id,
        condominioId: ctx.condominio.id,
        contaFinanceiraId,
        provedor,
        bancoCnab: bancoCnab ?? null,
        credenciaisCifradas: cifrarCampos(config, id, campos),
        certificadoCifrado: certificado && cifrarCertificado(config, id, certificado),
        chaveVersao: config.chaveMestraVersao,
        camposPreenchidos: preenchidos(campos, !!certificado),
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning();
    await registrar(ctx, 'banco.conexao_criada', 'conexao_bancaria', id, null, {
      provedor,
      bancoCnab,
      contaFinanceiraId,
      campos: c!.camposPreenchidos,
    });
    await apagar?.();
    return respostaConexao(c!, config.appUrl);
  },

  async conexaoAtualizar(ctx) {
    exigirSindico(ctx);
    const { bancoCnab, ...segredos } = ctx.corpo;
    const { config } = ctx.deps;
    const atual = await travarConexao(ctx.tx, ctx.params.id);
    const banco = bancoCnab ?? (atual.bancoCnab as BancoCnab | null);
    exigirProvedorDisponivel(atual.provedor, banco, config.ambiente);
    const antes = camposAtuais(ctx, atual);
    const { campos, alterados } = montarCampos(
      atual.provedor,
      antes,
      segredos.credenciais ?? {},
      config.ambiente,
    );
    if (
      (banco !== atual.bancoCnab || mudouDeConta(atual.provedor, antes, campos, config.ambiente)) &&
      (await temBoletoAtivo(ctx.tx, atual.id))
    )
      throw falha(
        'conflito',
        'Esta conexão tem boletos ativos nesta conta do banco. Para usar outra conta, crie outra conexão. Senhas e chaves podem ser trocadas aqui.',
      );
    const { certificado, apagar } = await lerCertificado(ctx, atual.provedor, segredos);
    const certificadoCifrado = certificado
      ? cifrarCertificado(config, atual.id, certificado)
      : atual.certificadoCifrado;
    const [c] = await ctx.tx
      .update(conexoesBancarias)
      .set({
        bancoCnab: banco,
        credenciaisCifradas: cifrarCampos(config, atual.id, campos),
        certificadoCifrado,
        chaveVersao: config.chaveMestraVersao,
        camposPreenchidos: preenchidos(campos, !!certificadoCifrado),
        status: 'pendente',
        ultimoErro: null,
        atualizadoEm: ctx.agora,
      })
      .where(eq(conexoesBancarias.id, atual.id))
      .returning();
    await registrar(ctx, 'banco.conexao_alterada', 'conexao_bancaria', atual.id, null, {
      provedor: atual.provedor,
      bancoCnab: banco,
      campos: [...alterados, ...(certificado ? ['certificado'] : [])],
    });
    await apagar?.();
    return respostaConexao(c!, config.appUrl);
  },

  async conexaoRemover(ctx) {
    exigirSindico(ctx);
    const c = await travarConexao(ctx.tx, ctx.params.id);
    if (await temBoletoAtivo(ctx.tx, c.id))
      throw falha(
        'conflito',
        'Esta conexão ainda tem boletos ativos, e sem ela não daria para acompanhar nem cancelar. Receba ou cancele esses boletos antes. Se a credencial vazou, troque-a aqui e no banco.',
      );
    await ctx.tx
      .update(conexoesBancarias)
      .set({
        status: 'desativada',
        credenciaisCifradas: '',
        certificadoCifrado: null,
        camposPreenchidos: [],
        ultimoErro: null,
        atualizadoEm: ctx.agora,
      })
      .where(eq(conexoesBancarias.id, c.id));
    await registrar(ctx, 'banco.conexao_removida', 'conexao_bancaria', c.id, null, {
      provedor: c.provedor,
    });
  },

  async conexaoTestar(ctx) {
    exigirSindico(ctx);
    const { config } = ctx.deps;
    const c = await travarConexao(ctx.tx, ctx.params.id);
    await registrar(ctx, 'banco.conexao_testada', 'conexao_bancaria', c.id, null, {
      provedor: c.provedor,
    });
    const testadoEm = ctx.agora.toISOString();
    if (c.provedor !== 'simulado' && !ehCnab(c.provedor)) {
      // Esta rota roda numa transação: quem chama o banco é o worker, e o resultado vai no status.
      await enfileirarBanco(ctx.tx, ctx.condominio.id, 'banco.testar', [c.id], ctx.agora);
      return {
        ok: false,
        mensagem:
          'Ainda sem resultado: o teste foi pedido ao banco. A situação da conexão muda em alguns segundos.',
        testadoEm,
      };
    }
    exigirProvedorDisponivel(c.provedor, c.bancoCnab as BancoCnab | null, config.ambiente);
    // Simulado e CNAB são locais, sem rede.
    const r = await criarBanco(c.provedor, config.ambiente).testarConexao({
      campos: camposAtuais(ctx, c),
    });
    await ctx.tx
      .update(conexoesBancarias)
      .set({
        status: r.ok ? 'ativa' : 'erro',
        ultimoTeste: ctx.agora,
        ultimoErro: r.ok ? null : r.erro,
        atualizadoEm: ctx.agora,
      })
      .where(eq(conexoesBancarias.id, c.id));
    if (r.ok) await registrarPendentes(ctx.tx, ctx.condominio.id, ctx.agora, config.ambiente);
    return { ok: r.ok, mensagem: r.ok ? (r.mensagem ?? 'Conexão confirmada.') : r.erro, testadoEm };
  },
};
