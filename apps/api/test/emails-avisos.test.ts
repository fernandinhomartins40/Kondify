/**
 * Avisos do condomínio (A13): quem recebe, a tela do botão, texto curto neutro e detalhes só no
 * e-mail de quem é dono deles. O envio em si (preferência, obrigatório, modelo) é testado no worker.
 */
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { DESTINOS_AVISO } from '@kondify/shared/emails';
import { ID } from './ajuda.js';
import {
  CONTA,
  cobrancaSeed,
  criarFinanceiro,
  unidadeId,
  type Financeiro,
} from './financeiro-ajuda.js';

const { jobs } = schema;
const DA_JULIA = unidadeId(0, '201');
const FORNECEDOR = idFixo('fornecedor:jardim:limpeza');
const LIMPEZA = idFixo('plano:jardim:2.8');

let f: Financeiro;
beforeAll(async () => {
  f = await criarFinanceiro();
});
afterAll(() => f.amb.fechar());

interface Aviso {
  usuarioId: string;
  titulo: string;
  corpo: string;
  corpoEmail?: string;
  caminho?: string;
  obrigatorio?: boolean;
}
const avisos = async (prefixo: string) => {
  const linhas = await comPlataforma(f.amb.banco.db, (tx) =>
    tx
      .select({ condominioId: jobs.condominioId, payload: jobs.payload })
      .from(jobs)
      .where(and(eq(jobs.tipo, 'notificacao.enviar'), like(jobs.chaveUnica, `${prefixo}%`))),
  );
  for (const l of linhas) {
    expect(l.condominioId).toBe(ID.jardim);
    const a = l.payload as Aviso;
    expect(Object.keys(DESTINOS_AVISO)).toContain(a.caminho);
    // O texto curto (tela bloqueada e WhatsApp) nunca leva valor.
    expect(a.corpo).not.toMatch(/R\$|\d{2}\/\d{2}\/\d{4}/);
  }
  return linhas.map((l) => l.payload as Aviso);
};

describe('financeiro', () => {
  it('cobrança emitida avisa só o responsável da unidade, com valor só no e-mail', async () => {
    const r = await f.ok('cobrancaAvulsa', 'carlos', {
      corpo: {
        unidadeId: DA_JULIA,
        competencia: '2026-12',
        vencimento: '2026-12-10',
        itens: [{ tipo: 'outro', descricao: 'Chave extra', valorCentavos: 4500 }],
      },
    });
    expect(await avisos(`cobranca-emitida:${r.id}`)).toEqual([]);
    await f.ok('cobrancasAprovarLote', 'carlos', {
      corpo: { competencia: '2026-12', ids: [r.id] },
    });
    const lista = await avisos(`cobranca-emitida:${r.id}`);
    expect(lista.map((a) => a.usuarioId)).toEqual([ID.julia]);
    expect(lista[0]).toMatchObject({ titulo: 'Nova cobrança disponível', caminho: '/m/cobrancas' });
    expect(lista[0]!.corpoEmail).toContain('R$ 45,00');
    expect(lista[0]!.corpoEmail).toContain('10/12/2026');
    // Aprovar de novo não emite nem avisa outra vez.
    await f.ok('cobrancasAprovarLote', 'carlos', {
      corpo: { competencia: '2026-12', ids: [r.id] },
    });
    expect(await avisos(`cobranca-emitida:${r.id}`)).toHaveLength(1);
  });

  it('baixa manual avisa o pagamento uma vez; baixa recusada não avisa', async () => {
    const id = cobrancaSeed(2);
    const comprovante = await f.arquivo();
    const pagar = (valorPagoCentavos: number, comprovanteArquivoId = comprovante) =>
      f.chamar('cobrancaBaixaManual', 'carlos', {
        params: { id },
        corpo: {
          pagoEm: '2026-11-20',
          valorPagoCentavos,
          contaFinanceiraId: CONTA,
          comprovanteArquivoId,
        },
      });
    expect((await pagar(112_567, await f.arquivo(ID.aurora))).statusCode).toBe(400);
    expect(await avisos(`cobranca-paga:${id}`)).toEqual([]);
    expect((await pagar(112_567)).statusCode).toBe(200);
    // Repetir a baixa (já paga) não avisa de novo.
    expect((await pagar(112_567)).statusCode).toBe(409);
    const lista = await avisos(`cobranca-paga:${id}`);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ titulo: 'Pagamento confirmado', caminho: '/m/cobrancas' });
    expect(lista[0]!.corpoEmail).toContain('R$ 1.125,67');
  });

  it('conta a pagar: o conselho é avisado para aprovar e quem lançou recebe a decisão', async () => {
    const c = await f.ok('contaPagarCriar', 'carlos', {
      corpo: {
        fornecedorId: FORNECEDOR,
        descricao: 'Serviço',
        valorCentavos: 250_000,
        vencimento: '2026-11-25',
        planoContaId: LIMPEZA,
        enviarParaAprovacao: true,
      },
    });
    const aprovar = await avisos(`conta-pagar:${c.id}:aprovar`);
    expect(aprovar.map((a) => a.usuarioId)).toEqual([ID.marta]);
    expect(aprovar[0]).toMatchObject({ caminho: '/gestao/financeiro/contas-a-pagar' });
    expect(aprovar[0]!.corpoEmail).toContain('R$ 2.500,00');
    const r = await f.chamar('contaPagarReprovar', 'marta', {
      params: { id: c.id },
      corpo: { comentario: 'Falta a nota.' },
    });
    expect(r.statusCode, r.body).toBe(200);
    const decisao = await avisos(`conta-pagar:${c.id}:reprovada`);
    expect(decisao.map((a) => a.usuarioId)).toEqual([ID.carlos]);
    expect(decisao[0]!.titulo).toBe('Despesa reprovada');
  });
});

describe('portaria', () => {
  it('a entrada do visitante avisa só quem o autorizou, com o nome só no e-mail', async () => {
    const v = await f.ok('visitanteCriar', 'julia', {
      corpo: {
        unidadeId: DA_JULIA,
        nome: 'Fulano <b>Visitante</b>',
        tipo: 'visitante',
        validoDe: '2026-11-20T10:00:00-03:00',
        validoAte: '2026-11-20T18:00:00-03:00',
        gerarConvite: false,
      },
    });
    expect(
      (await f.chamar('visitanteEntrada', 'carlos', { params: { id: v.id } })).statusCode,
    ).toBe(200);
    const lista = await avisos(`visitante-entrada:${v.id}`);
    expect(lista.map((a) => a.usuarioId)).toEqual([ID.julia]);
    expect(lista[0]).toMatchObject({ caminho: '/m/visitantes' });
    expect(lista[0]!.corpo).not.toContain('Fulano');
    expect(lista[0]!.corpoEmail).toContain('Fulano <b>Visitante</b>');
  });
});
