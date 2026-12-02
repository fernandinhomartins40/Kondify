/**
 * Seed de DESENVOLVIMENTO (plano §5, Onda 0): 2 condomínios fictícios com blocos, unidades
 * (frações somando 1,000000), usuários com papéis, cobranças, lançamentos, assembleia,
 * comunicado e área comum. Dados inventados; CNPJs com dígito válido e e-mails `@kondify.test`.
 *
 * Idempotente (como no Fuse Aprova, D5): ids determinísticos (UUID v5 a partir de chaves
 * legíveis) e ON CONFLICT DO NOTHING. Roda com o usuário dono (sem RLS).
 * Senha: os usuários nascem sem senha; com `senhaHash` (SEED_SENHA_HASH no CLI, argon2id),
 * todos recebem esse hash para login em dev.
 */
import { createHash } from 'node:crypto';
import type { BancoDados } from '../cliente.js';
import type { PapelCondominio } from '@kondify/shared';
import * as s from '../schema/tabelas.js';

const NAMESPACE = 'kondify:seed:v1';

/** UUID determinístico (formato v5, SHA-1) a partir de uma chave legível. */
export function idFixo(chave: string): string {
  const h = createHash('sha1').update(`${NAMESPACE}:${chave}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/** Condomínios da demonstração (`demo.ts`, D51): pelo id, que o síndico demo não muda. */
export const IDS_CONDOMINIOS_DEMO: readonly string[] = ['serena', 'ipes'].map((c) =>
  idFixo(`demo:condominio:${c}`),
);

export interface OpcoesSeed {
  log?: (m: string) => void;
  senhaHash?: string;
  /** Competência das cobranças de exemplo (padrão 2026-11). */
  competencia?: string;
}

export interface ResumoSeed {
  condominios: number;
  unidades: number;
  usuarios: number;
  cobrancas: number;
}

/** Plano de contas padrão (PRD §7.1). */
export const PLANO_CONTAS_PADRAO: readonly [string, string, 'receita' | 'despesa'][] = [
  ['1', 'Receitas', 'receita'],
  ['1.1', 'Taxa ordinária', 'receita'],
  ['1.2', 'Fundo de reserva', 'receita'],
  ['1.3', 'Rateio extra', 'receita'],
  ['1.4', 'Multas e juros', 'receita'],
  ['1.5', 'Reservas de áreas comuns', 'receita'],
  ['1.6', 'Consumo (água e gás)', 'receita'],
  ['2', 'Despesas', 'despesa'],
  ['2.1', 'Pessoal', 'despesa'],
  ['2.2', 'Encargos', 'despesa'],
  ['2.3', 'Água', 'despesa'],
  ['2.4', 'Energia', 'despesa'],
  ['2.5', 'Gás', 'despesa'],
  ['2.6', 'Manutenção', 'despesa'],
  ['2.7', 'Conservação', 'despesa'],
  ['2.8', 'Limpeza', 'despesa'],
  ['2.9', 'Segurança', 'despesa'],
  ['2.10', 'Administrativas', 'despesa'],
  ['2.11', 'Bancárias', 'despesa'],
  ['2.12', 'Impostos', 'despesa'],
  ['2.13', 'Seguros', 'despesa'],
  ['2.14', 'Obras', 'despesa'],
];

interface CondominioSeed {
  chave: string;
  cnpj: string;
  nome: string;
  blocos: string[];
  /** [bloco (índice) ou null, número, fração] */
  unidades: [number | null, string, string][];
  ordinariaMensalCentavos: number;
}

const CONDOMINIOS: CondominioSeed[] = [
  {
    chave: 'jardim',
    cnpj: '12345678000195',
    nome: 'Residencial Jardim das Flores',
    blocos: ['Bloco A', 'Bloco B'],
    unidades: [
      [0, '101', '0.125000'],
      [0, '102', '0.125000'],
      [0, '201', '0.125000'],
      [0, '202', '0.125000'],
      [1, '101', '0.125000'],
      [1, '102', '0.125000'],
      [1, '201', '0.125000'],
      [1, '202', '0.125000'],
    ],
    ordinariaMensalCentavos: 800_000,
  },
  {
    chave: 'aurora',
    cnpj: '98765432000198',
    nome: 'Edifício Aurora',
    blocos: [],
    unidades: [
      [null, '11', '0.150000'],
      [null, '12', '0.150000'],
      [null, '21', '0.150000'],
      [null, '22', '0.150000'],
      [null, '31', '0.200000'],
      [null, '32', '0.200000'],
    ],
    ordinariaMensalCentavos: 600_000,
  },
];

/** [chave, nome, papéis: [condomínio, papel, índice da unidade?, subtipo?]] */
const USUARIOS: [
  string,
  string,
  [string, PapelCondominio, number?, ('proprietario' | 'inquilino')?][],
][] = [
  [
    'carlos',
    'Carlos Síndico',
    [
      ['jardim', 'sindico'],
      ['aurora', 'morador', 0, 'proprietario'],
    ],
  ],
  [
    'marta',
    'Marta Conselheira',
    [
      ['jardim', 'conselheiro'],
      ['jardim', 'morador', 1, 'proprietario'],
    ],
  ],
  [
    'rafael',
    'Rafael Contador',
    [
      ['jardim', 'contador'],
      ['aurora', 'contador'],
    ],
  ],
  ['julia', 'Júlia Moradora', [['jardim', 'morador', 2, 'proprietario']]],
  ['pedro', 'Pedro Inquilino', [['jardim', 'morador', 3, 'inquilino']]],
  ['antonio', 'Antônio Porteiro', [['jardim', 'porteiro']]],
  ['beatriz', 'Beatriz Síndica', [['aurora', 'sindico']]],
  ['lucas', 'Lucas Morador', [['aurora', 'morador', 1, 'proprietario']]],
  ['super', 'Superadmin Kondify', []],
];

export async function semear(db: BancoDados, opcoes: OpcoesSeed = {}): Promise<ResumoSeed> {
  const log = opcoes.log ?? (() => {});
  const competencia = opcoes.competencia ?? '2026-11';
  const [ano, mes] = competencia.split('-');
  let totalUnidades = 0;
  let totalCobrancas = 0;

  for (const [chave, nome] of USUARIOS) {
    await db
      .insert(s.usuarios)
      .values({
        id: idFixo(`usuario:${chave}`),
        nome,
        email: `${chave}@kondify.test`,
        senhaHash: opcoes.senhaHash ?? null,
        papelPlataforma: chave === 'super' ? 'superadmin' : 'usuario',
        termosAceitosEm: new Date('2026-11-01T12:00:00Z'),
      })
      .onConflictDoNothing();
  }
  log(`${USUARIOS.length} usuários`);

  for (const c of CONDOMINIOS) {
    const condominioId = idFixo(`condominio:${c.chave}`);
    await db
      .insert(s.condominios)
      .values({
        id: condominioId,
        cnpj: c.cnpj,
        razaoSocial: `Condomínio ${c.nome}`,
        nomeFantasia: c.nome,
        tipo: 'residencial',
        endereco: {
          cep: '01000-000',
          logradouro: 'Rua Fictícia',
          numero: '100',
          bairro: 'Centro',
          cidade: 'São Paulo',
          uf: 'SP',
        },
        configuracoes: {
          cobranca: { diaVencimento: 10, valorOrdinariaMensal: c.ordinariaMensalCentavos },
        },
        statusAssinatura: 'piloto',
        pilotoAte: '2027-02-28',
      })
      .onConflictDoNothing();

    const blocoIds = c.blocos.map((b) => idFixo(`bloco:${c.chave}:${b}`));
    for (const [i, b] of c.blocos.entries()) {
      await db
        .insert(s.blocos)
        .values({ id: blocoIds[i]!, condominioId, nome: b, ordem: i })
        .onConflictDoNothing();
    }

    const unidadeIds: string[] = [];
    for (const [bloco, numero, fracao] of c.unidades) {
      const unidadeId = idFixo(`unidade:${c.chave}:${bloco ?? '-'}:${numero}`);
      unidadeIds.push(unidadeId);
      await db
        .insert(s.unidades)
        .values({
          id: unidadeId,
          condominioId,
          blocoId: bloco === null ? null : blocoIds[bloco]!,
          numero,
          tipo: 'apartamento',
          fracaoIdeal: fracao,
        })
        .onConflictDoNothing();
    }
    totalUnidades += unidadeIds.length;

    for (const [chave, , papeis] of USUARIOS) {
      for (const [cond, papel, unidade, subtipo] of papeis) {
        if (cond !== c.chave) continue;
        await db
          .insert(s.membros)
          .values({
            id: idFixo(`membro:${chave}:${c.chave}:${papel}:${unidade ?? '-'}`),
            condominioId,
            usuarioId: idFixo(`usuario:${chave}`),
            papel,
            unidadeId: unidade === undefined ? null : unidadeIds[unidade]!,
            subtipo: subtipo ?? null,
          })
          .onConflictDoNothing();
      }
    }

    const planoIds = new Map<string, string>();
    for (const [codigo, nomeConta, natureza] of PLANO_CONTAS_PADRAO) {
      const id = idFixo(`plano:${c.chave}:${codigo}`);
      planoIds.set(codigo, id);
      const pai = codigo.includes('.') ? (planoIds.get(codigo.split('.')[0]!) ?? null) : null;
      await db
        .insert(s.planoContas)
        .values({ id, condominioId, codigo, nome: nomeConta, natureza, paiId: pai, padrao: true })
        .onConflictDoNothing();
    }

    const contaId = idFixo(`conta:${c.chave}:corrente`);
    await db
      .insert(s.contasFinanceiras)
      .values([
        {
          id: contaId,
          condominioId,
          nome: 'Conta corrente',
          tipo: 'bancaria',
          banco: 'Banco Simulado',
          agencia: '0001',
          conta: '12345-6',
        },
        {
          id: idFixo(`conta:${c.chave}:reserva`),
          condominioId,
          nome: 'Fundo de reserva',
          tipo: 'fundo_reserva',
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(s.competencias)
      .values({
        id: idFixo(`competencia:${c.chave}:${competencia}`),
        condominioId,
        mes: competencia,
      })
      .onConflictDoNothing();

    // Cobranças da competência: ordinária por fração (frações exatas aqui) + fundo de reserva 10%.
    const vencimento = `${ano}-${mes}-10`;
    const sindico = c.chave === 'jardim' ? 'carlos' : 'beatriz';
    for (const [i, [, , fracao]] of c.unidades.entries()) {
      // Frações do seed dividem o total sem resto; o rateio de verdade (maior resto) é da tarefa A1.
      const micro = BigInt(fracao.replace('.', ''));
      const ordinaria = Number((BigInt(c.ordinariaMensalCentavos) * micro) / 1_000_000n);
      const fundo = Number(BigInt(ordinaria) / 10n);
      const cobrancaId = idFixo(`cobranca:${c.chave}:${competencia}:${i}`);
      const paga = i < 2;
      await db
        .insert(s.cobrancas)
        .values({
          id: cobrancaId,
          condominioId,
          unidadeId: unidadeIds[i]!,
          competencia,
          vencimento,
          valorCentavos: ordinaria + fundo,
          status: paga ? 'paga' : 'registrada',
          provedor: 'simulado',
          nossoNumero: `SIM${c.chave.toUpperCase()}${String(i + 1).padStart(6, '0')}`,
          linhaDigitavel: '00190.00009 01234.567890 12345.678901 1 00000000000000',
          pagoEm: paga ? `${ano}-${mes}-08` : null,
          valorPagoCentavos: paga ? ordinaria + fundo : null,
        })
        .onConflictDoNothing();
      await db
        .insert(s.cobrancaItens)
        .values([
          {
            id: idFixo(`item:${cobrancaId}:ord`),
            condominioId,
            cobrancaId,
            tipo: 'ordinaria',
            descricao: 'Taxa ordinária',
            valorCentavos: ordinaria,
          },
          {
            id: idFixo(`item:${cobrancaId}:fr`),
            condominioId,
            cobrancaId,
            tipo: 'fundo_reserva',
            descricao: 'Fundo de reserva (10%)',
            valorCentavos: fundo,
          },
        ])
        .onConflictDoNothing();
      if (paga) {
        await db
          .insert(s.lancamentos)
          .values({
            id: idFixo(`lanc:${cobrancaId}`),
            condominioId,
            contaFinanceiraId: contaId,
            planoContaId: planoIds.get('1.1')!,
            tipo: 'receita',
            valorCentavos: ordinaria + fundo,
            data: `${ano}-${mes}-08`,
            competencia,
            historico: `Recebimento da cobrança ${competencia}`,
            cobrancaId,
            criadoPor: idFixo(`usuario:${sindico}`),
          })
          .onConflictDoNothing();
      }
      totalCobrancas++;
    }

    const fornecedorId = idFixo(`fornecedor:${c.chave}:limpeza`);
    await db
      .insert(s.fornecedores)
      .values({
        id: fornecedorId,
        condominioId,
        nome: 'Limpeza Fictícia Ltda',
        documento: '11222333000181',
      })
      .onConflictDoNothing();
    await db
      .insert(s.lancamentos)
      .values({
        id: idFixo(`lanc:${c.chave}:limpeza:${competencia}`),
        condominioId,
        contaFinanceiraId: contaId,
        planoContaId: planoIds.get('2.8')!,
        tipo: 'despesa',
        valorCentavos: 180_000,
        data: `${ano}-${mes}-05`,
        competencia,
        historico: 'Serviço de limpeza',
        fornecedorId,
        criadoPor: idFixo(`usuario:${sindico}`),
      })
      .onConflictDoNothing();

    await db
      .insert(s.comunicados)
      .values({
        id: idFixo(`comunicado:${c.chave}:boas-vindas`),
        condominioId,
        titulo: 'Bem-vindos ao Kondify',
        corpo: 'A partir deste mês, cobranças, reservas e avisos ficam todos aqui no app.',
        publico: 'todos',
        publicadoEm: new Date('2026-11-01T12:00:00Z'),
        criadoPor: idFixo(`usuario:${sindico}`),
      })
      .onConflictDoNothing();

    await db
      .insert(s.areasComuns)
      .values({
        id: idFixo(`area:${c.chave}:salao`),
        condominioId,
        nome: 'Salão de festas',
        regras: { antecedenciaMinimaHoras: 48, limitePorUnidadeMes: 2 },
        taxaCentavos: 15_000,
      })
      .onConflictDoNothing();

    if (c.chave === 'jardim') {
      const assembleiaId = idFixo('assembleia:jardim:age-fachada');
      await db
        .insert(s.assembleias)
        .values({
          id: assembleiaId,
          condominioId,
          tipo: 'AGE',
          titulo: 'AGE: reforma da fachada',
          dataHora: new Date('2026-12-15T22:00:00Z'),
          modalidade: 'virtual',
          status: 'convocada',
          linkVideo: 'https://meet.jit.si/kondify-exemplo',
          convocadaEm: new Date('2026-11-20T12:00:00Z'),
          requisitosConfirmadosEm: new Date('2026-11-20T12:00:00Z'),
          criadoPor: idFixo('usuario:carlos'),
        })
        .onConflictDoNothing();
      await db
        .insert(s.assembleiaItens)
        .values([
          {
            id: idFixo('item:jardim:fachada:1'),
            condominioId,
            assembleiaId,
            ordem: 1,
            titulo: 'Aprovação do orçamento da fachada',
            quorum: 'maioria_simples',
          },
          {
            id: idFixo('item:jardim:fachada:2'),
            condominioId,
            assembleiaId,
            ordem: 2,
            titulo: 'Rateio extra em 10 parcelas',
            quorum: 'maioria_absoluta',
          },
        ])
        .onConflictDoNothing();
    }
    log(`${c.nome}: ${c.unidades.length} unidades`);
  }

  return {
    condominios: CONDOMINIOS.length,
    unidades: totalUnidades,
    usuarios: USUARIOS.length,
    cobrancas: totalCobrancas,
  };
}
export { semearDemo, HASH_SENHA_DEMO } from './demo.js';
