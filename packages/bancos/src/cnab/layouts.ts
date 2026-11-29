/**
 * Parâmetros por banco dos layouts CNAB (PRD §8.3). O CNAB 240 segue o padrão Febraban com
 * código, nome e versões de cada banco; o CNAB 400 tem layout próprio por banco e, nesta versão,
 * só Bradesco e Itaú (os demais bancos usam CNAB 240). Ver DECISOES D26.
 * Versões e campos específicos: A VALIDAR EM HOMOLOGAÇÃO com o arquivo-teste de cada banco.
 */
import type { BancoCnab } from '../tipos.js';

export interface LayoutBanco {
  codigo: string;
  nome: string;
  versaoArquivo240: string;
  versaoLote240: string;
  /** Alinhamento do nosso número no campo de 20 posições do segmento P/T. */
  nossoNumero240: 'direita' | 'esquerda';
  layout400?: 'bradesco' | 'itau';
}

export const LAYOUTS: Readonly<Record<BancoCnab, LayoutBanco>> = {
  itau: {
    codigo: '341',
    nome: 'BANCO ITAU SA',
    versaoArquivo240: '040',
    versaoLote240: '030',
    nossoNumero240: 'direita',
    layout400: 'itau',
  },
  bradesco: {
    codigo: '237',
    nome: 'BRADESCO',
    versaoArquivo240: '084',
    versaoLote240: '042',
    nossoNumero240: 'direita',
    layout400: 'bradesco',
  },
  santander: {
    codigo: '033',
    nome: 'BANCO SANTANDER',
    versaoArquivo240: '040',
    versaoLote240: '030',
    nossoNumero240: 'direita',
  },
  bb: {
    codigo: '001',
    nome: 'BANCO DO BRASIL S.A.',
    versaoArquivo240: '083',
    versaoLote240: '042',
    nossoNumero240: 'esquerda',
  },
  caixa: {
    codigo: '104',
    nome: 'CAIXA ECONOMICA FEDERAL',
    versaoArquivo240: '107',
    versaoLote240: '067',
    nossoNumero240: 'direita',
  },
  sicoob: {
    codigo: '756',
    nome: 'SICOOB',
    versaoArquivo240: '081',
    versaoLote240: '040',
    nossoNumero240: 'direita',
  },
};

export function bancoPorCodigo(codigo: string): BancoCnab | undefined {
  return (Object.keys(LAYOUTS) as BancoCnab[]).find((b) => LAYOUTS[b].codigo === codigo);
}
