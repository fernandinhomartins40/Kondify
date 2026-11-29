/** Apoio aos testes: transporte HTTP de fixtures (sem rede) e dados de exemplo. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { RequisicaoHttp, RespostaHttp, Transporte } from '../src/http.js';
import type { CobrancaParaRegistro } from '../src/tipos.js';

export function fixture(caminho: string): string {
  return readFileSync(fileURLToPath(new URL(`../fixtures/${caminho}`, import.meta.url)), 'utf8');
}
export function fixtureBytes(caminho: string): Uint8Array {
  return readFileSync(fileURLToPath(new URL(`../fixtures/${caminho}`, import.meta.url)));
}

export interface Rota {
  metodo: RequisicaoHttp['metodo'];
  /** Início da URL (sem a query) ou expressão regular sobre a URL inteira. */
  url: string | RegExp;
  status?: number;
  corpo?: string;
}

export type Chamada = RequisicaoHttp & { timeoutMs: number };

/** Transporte que responde por fixtures e grava as chamadas. Rota não prevista: 599. */
export function transporteFixture(rotas: Rota[]): { transporte: Transporte; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const transporte: Transporte = async (req) => {
    chamadas.push(req);
    const semQuery = req.url.split('?')[0]!;
    const rota = rotas.find(
      (r) =>
        r.metodo === req.metodo &&
        (typeof r.url === 'string' ? semQuery === r.url : r.url.test(req.url)),
    );
    const resposta: RespostaHttp = rota
      ? {
          status: rota.status ?? 200,
          cabecalhos: { 'content-type': 'application/json' },
          corpo: rota.corpo ?? '',
        }
      : { status: 599, cabecalhos: {}, corpo: '' };
    return resposta;
  };
  return { transporte, chamadas };
}

export const TOKEN_WEBHOOK = 'tk_'.padEnd(48, 'a1b2c3');

export const cobrancaExemplo: CobrancaParaRegistro = {
  id: '6f1c1d3e-5a7b-4c2d-9e8f-0a1b2c3d4e5f',
  seuNumero: '2026120001',
  valorCentavos: 35075,
  vencimento: '2026-12-05',
  emissao: '2026-11-25',
  descricao: 'Taxa condominial 12/2026 - Apto 101',
  multaPontosBase: 200,
  jurosMensalPontosBase: 100,
  pagador: {
    nome: 'Maria da Conceição Teste',
    documento: '529.982.247-25',
    email: 'maria@kondify.test',
    endereco: {
      logradouro: 'Rua das Flores',
      numero: '100',
      complemento: 'Apto 101',
      bairro: 'Jardim',
      cidade: 'São Paulo',
      uf: 'SP',
      cep: '01001-000',
    },
  },
};
