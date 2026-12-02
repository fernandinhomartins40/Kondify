/**
 * Ambiente de DEMONSTRAÇÃO (docs/TESTES.md): dois condomínios fictícios com dados realistas em
 * quantidade, para testar a aplicação de ponta a ponta antes de vender.
 *
 * - Tudo inventado: nomes, CNPJs (dígitos válidos), placas. E-mails `@kondify.test` (RFC 2606,
 *   nunca entregáveis): o worker descarta esses envios sem chamar o provedor.
 * - Idempotente: ids determinísticos e ON CONFLICT DO NOTHING; rodar de novo acrescenta o mês
 *   corrente e RESTAURA o acesso das contas de teste (senha padrão, sem bloqueio, 2FA desligado).
 * - Mesma sequência pseudoaleatória em toda execução (semente fixa): os dados não mudam.
 * - Roda com o usuário dono (sem RLS). Nenhuma conta de teste é superadmin.
 */
import type { BancoDados } from '../cliente.js';
import type { PapelCondominio } from '@kondify/shared';
import * as s from '../schema/tabelas.js';
import { idFixo, PLANO_CONTAS_PADRAO } from './index.js';

/** Senha das contas de teste (pública em docs/TESTES.md): Kondify@Demo2026, em argon2id. */
export const HASH_SENHA_DEMO =
  '$argon2id$v=19$m=19456,t=2,p=1$hi83ln35a1cC1hGkcbSZlg$uLPoa7dh1WdxQsRjlHaZQMk5Zzmt6BMXTQbeBK4YIxs';

export interface ResumoDemo {
  condominios: number;
  unidades: number;
  usuarios: number;
  cobrancas: number;
  lancamentos: number;
}

/* --------------------------------------------------------------- utilidades */

/** Gerador pseudoaleatório com semente (mulberry32). */
function aleatorio(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Divide `total` (inteiro) proporcionalmente aos pesos pelo maior resto: a soma bate exata. */
export function distribuir(total: number, pesos: number[]): number[] {
  const soma = pesos.reduce((a, b) => a + b, 0);
  const brutos = pesos.map((p) => (total * p) / soma);
  const partes = brutos.map(Math.floor);
  let falta = total - partes.reduce((a, b) => a + b, 0);
  const ordem = brutos.map((b, i) => [b - Math.floor(b), i] as const).sort((x, y) => y[0] - x[0]);
  for (const [, i] of ordem) {
    if (falta-- <= 0) break;
    partes[i]!++;
  }
  return partes;
}

/** CNPJ fictício com dígitos verificadores válidos a partir de 12 dígitos. */
export function cnpjValido(base12: string): string {
  const dv = (d: string) => {
    const pesos =
      d.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...d].reduce((a, c, i) => a + Number(c) * pesos[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = `${base12}${dv(base12)}`;
  return `${d1}${dv(d1)}`;
}

const dia = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Data e hora locais de São Paulo (UTC−3, sem horário de verão) como instante. */
const emSP = (data: string, hora: number, minuto = 0) =>
  new Date(`${data}T${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}:00-03:00`);
const somarDias = (data: string, n: number) =>
  iso(new Date(Date.parse(`${data}T12:00:00Z`) + n * dia));
/** Competência AAAA-MM `n` meses antes de `mes`. */
function mesAntes(mes: string, n: number): string {
  const [a, m] = mes.split('-').map(Number) as [number, number];
  const t = a * 12 + (m - 1) - n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

const NOMES = [
  'Ana',
  'Bruno',
  'Camila',
  'Daniel',
  'Eduarda',
  'Felipe',
  'Gabriela',
  'Henrique',
  'Isabela',
  'João',
  'Larissa',
  'Leonardo',
  'Mariana',
  'Mateus',
  'Natália',
  'Otávio',
  'Paula',
  'Rafael',
  'Renata',
  'Rodrigo',
  'Sabrina',
  'Thiago',
  'Vanessa',
  'Vinícius',
  'Aline',
  'André',
  'Beatriz',
  'Caio',
  'Débora',
  'Diego',
  'Fernanda',
  'Gustavo',
  'Juliana',
  'Lucas',
  'Luana',
  'Marcelo',
  'Priscila',
  'Roberto',
  'Tatiane',
  'Wagner',
  'Cláudia',
  'Sérgio',
  'Elaine',
  'Fábio',
  'Lívia',
];
const SOBRENOMES = [
  'Silva',
  'Santos',
  'Oliveira',
  'Souza',
  'Rodrigues',
  'Ferreira',
  'Alves',
  'Pereira',
  'Lima',
  'Gomes',
  'Costa',
  'Ribeiro',
  'Martins',
  'Carvalho',
  'Almeida',
  'Lopes',
  'Soares',
  'Fernandes',
  'Vieira',
  'Barbosa',
  'Rocha',
  'Dias',
  'Nascimento',
  'Andrade',
  'Moreira',
  'Nunes',
  'Marques',
  'Machado',
  'Mendes',
  'Freitas',
  'Cardoso',
  'Ramos',
  'Teixeira',
  'Araújo',
  'Pinto',
  'Correia',
];

/* ---------------------------------------------------------- os condomínios */

interface UnidadeDemo {
  id: string;
  rotulo: string; // "A-101" ou "101"
  email: string; // prefixo do e-mail do proprietário
  area: number;
}

interface CondominioDemo {
  chave: string;
  cnpjBase: string;
  nome: string;
  endereco: Record<string, string>;
  blocos: string[];
  andares: number;
  areasPorAndar: number[];
  ordinariaCentavos: number;
  /** Unidade → meses em aberto (inadimplência). */
  inadimplentes: Record<string, number>;
}

const SERENA: CondominioDemo = {
  chave: 'serena',
  cnpjBase: '415263780001',
  nome: 'Residencial Vila Serena (DEMO)',
  endereco: {
    cep: '80000-000',
    logradouro: 'Rua Exemplo das Acácias',
    numero: '450',
    bairro: 'Jardim Fictício',
    cidade: 'Curitiba',
    uf: 'PR',
  },
  blocos: ['Torre A', 'Torre B', 'Torre C'],
  andares: 8,
  areasPorAndar: [62, 62, 78, 96],
  ordinariaCentavos: 5_200_000,
  inadimplentes: { 'A-203': 3, 'B-401': 1, 'B-704': 4, 'C-102': 2, 'C-603': 1 },
};

const IPES: CondominioDemo = {
  chave: 'ipes',
  cnpjBase: '527314690001',
  nome: 'Edifício Solar dos Ipês (DEMO)',
  endereco: {
    cep: '80000-100',
    logradouro: 'Avenida Exemplo dos Ipês',
    numero: '1200',
    bairro: 'Centro Fictício',
    cidade: 'Curitiba',
    uf: 'PR',
  },
  blocos: [],
  andares: 10,
  areasPorAndar: [88, 88],
  ordinariaCentavos: 1_400_000,
  inadimplentes: { '502': 2 },
};

/** Contas de teste com papel definido: [chave, nome, [condomínio, papel, unidade?, subtipo?][]]. */
const CONTAS: [
  string,
  string,
  [string, PapelCondominio, string?, ('proprietario' | 'inquilino')?][],
][] = [
  [
    'sindico',
    'Helena Duarte',
    [
      ['serena', 'sindico'],
      ['serena', 'morador', 'A-804', 'proprietario'],
      ['ipes', 'morador', '1001', 'proprietario'],
    ],
  ],
  [
    'subsindico',
    'Ricardo Nogueira',
    [
      ['serena', 'subsindico'],
      ['serena', 'morador', 'B-302', 'proprietario'],
    ],
  ],
  [
    'conselheiro',
    'Sônia Albuquerque',
    [
      ['serena', 'conselheiro'],
      ['serena', 'morador', 'C-501', 'proprietario'],
    ],
  ],
  ['administrativo', 'Patrícia Lemos', [['serena', 'administrativo']]],
  [
    'contador',
    'Marcos Viana',
    [
      ['serena', 'contador'],
      ['ipes', 'contador'],
    ],
  ],
  ['porteiro', 'José Ferreira', [['serena', 'porteiro']]],
  [
    'sindico2',
    'Fernando Rocha',
    [
      ['ipes', 'sindico'],
      ['ipes', 'morador', '101', 'proprietario'],
    ],
  ],
];

function unidadesDe(c: CondominioDemo): UnidadeDemo[] {
  const lista: UnidadeDemo[] = [];
  const blocos = c.blocos.length ? c.blocos : [null];
  for (const b of blocos)
    for (let andar = 1; andar <= c.andares; andar++)
      c.areasPorAndar.forEach((area, i) => {
        const numero = `${andar}${String(i + 1).padStart(2, '0')}`;
        const letra = b ? b.slice(-1) : '';
        lista.push({
          id: idFixo(`demo:unidade:${c.chave}:${letra}:${numero}`),
          rotulo: b ? `${letra}-${numero}` : numero,
          email: `demo.${c.chave === 'serena' ? letra.toLowerCase() : 'ipes'}${numero}`,
          area,
        });
      });
  return lista;
}

/* ------------------------------------------------------------------ semear */

export async function semearDemo(
  db: BancoDados,
  opcoes: { agora?: Date; log?: (m: string) => void } = {},
): Promise<ResumoDemo> {
  const agora = opcoes.agora ?? new Date();
  const log = opcoes.log ?? (() => {});
  const hoje = iso(new Date(agora.getTime() - 3 * 3_600_000));
  const mesAtual = hoje.slice(0, 7);
  const resumo: ResumoDemo = {
    condominios: 0,
    unidades: 0,
    usuarios: 0,
    cobrancas: 0,
    lancamentos: 0,
  };
  const rnd = aleatorio(20261201);
  const escolher = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;

  /** Cria a conta ou restaura o acesso de teste (senha, bloqueio, 2FA). */
  async function conta(chave: string, nome: string, email: string, telefone?: string) {
    const id = idFixo(`demo:usuario:${chave}`);
    const acesso = {
      senhaHash: HASH_SENHA_DEMO,
      bloqueadoAte: null,
      totpAtivo: false,
      totpSegredoCifrado: null,
      totpAtivadoEm: null,
    };
    await db
      .insert(s.usuarios)
      .values({
        id,
        nome,
        email,
        telefone: telefone ?? null,
        papelPlataforma: 'usuario',
        termosAceitosEm: new Date('2026-06-01T12:00:00Z'),
        emailConfirmadoEm: new Date('2026-06-01T12:00:00Z'),
        ...acesso,
      })
      .onConflictDoUpdate({ target: s.usuarios.id, set: acesso });
    // 2FA desligado: os códigos de recuperação antigos deixam de valer.
    resumo.usuarios++;
    return id;
  }

  const contaIds = new Map<string, string>();
  for (const [chave, nome] of CONTAS)
    contaIds.set(chave, await conta(chave, nome, `demo.${chave}@kondify.test`));

  for (const c of [SERENA, IPES]) {
    const condominioId = idFixo(`demo:condominio:${c.chave}`);
    const sindicoId = contaIds.get(c.chave === 'serena' ? 'sindico' : 'sindico2')!;
    const diaVencimento = 10;
    await db
      .insert(s.condominios)
      .values({
        id: condominioId,
        cnpj: cnpjValido(c.cnpjBase),
        razaoSocial: `Condomínio ${c.nome}`,
        nomeFantasia: c.nome,
        tipo: 'residencial',
        endereco: c.endereco,
        configuracoes: {
          cobranca: { diaVencimento, valorOrdinariaMensal: c.ordinariaCentavos },
        },
        statusAssinatura: 'piloto',
        pilotoAte: '2027-12-31',
        requisitosAssembleiaEm: new Date('2026-06-01T12:00:00Z'),
      })
      .onConflictDoNothing();
    resumo.condominios++;

    for (const [i, b] of c.blocos.entries())
      await db
        .insert(s.blocos)
        .values({ id: idFixo(`demo:bloco:${c.chave}:${b}`), condominioId, nome: b, ordem: i })
        .onConflictDoNothing();

    // Unidades com fração ideal pela área (soma exata 1,000000).
    const unidades = unidadesDe(c);
    const micros = distribuir(
      1_000_000,
      unidades.map((u) => u.area),
    );
    for (const [i, u] of unidades.entries()) {
      const letra = u.rotulo.includes('-') ? u.rotulo[0] : null;
      await db
        .insert(s.unidades)
        .values({
          id: u.id,
          condominioId,
          blocoId: letra ? idFixo(`demo:bloco:${c.chave}:Torre ${letra}`) : null,
          numero: u.rotulo.split('-').at(-1)!,
          tipo: 'apartamento',
          fracaoIdeal: (micros[i]! / 1_000_000).toFixed(6),
          areaM2: u.area.toFixed(2),
        })
        .onConflictDoNothing();
    }
    resumo.unidades += unidades.length;
    const porRotulo = new Map(unidades.map((u) => [u.rotulo, u]));

    // Moradores: um proprietário por unidade; ~1 em 4 com inquilino.
    const moradorDa = new Map<string, string>();
    for (const [i, u] of unidades.entries()) {
      const nome = `${escolher(NOMES)} ${escolher(SOBRENOMES)} ${escolher(SOBRENOMES)}`;
      const tel = `+55419${String(90000000 + Math.floor(rnd() * 9999999)).slice(0, 8)}`;
      const uid = await conta(`${c.chave}:${u.rotulo}`, nome, `${u.email}@kondify.test`, tel);
      moradorDa.set(u.rotulo, uid);
      await db
        .insert(s.membros)
        .values({
          id: idFixo(`demo:membro:${c.chave}:${u.rotulo}:prop`),
          condominioId,
          usuarioId: uid,
          papel: 'morador',
          unidadeId: u.id,
          subtipo: 'proprietario',
        })
        .onConflictDoNothing();
      if (i % 4 === 1) {
        const nomeInq = `${escolher(NOMES)} ${escolher(SOBRENOMES)}`;
        const inq = await conta(
          `${c.chave}:${u.rotulo}:inq`,
          nomeInq,
          `${u.email}.inquilino@kondify.test`,
        );
        moradorDa.set(u.rotulo, inq);
        await db
          .insert(s.membros)
          .values({
            id: idFixo(`demo:membro:${c.chave}:${u.rotulo}:inq`),
            condominioId,
            usuarioId: inq,
            papel: 'morador',
            unidadeId: u.id,
            subtipo: 'inquilino',
          })
          .onConflictDoNothing();
      }
      if (rnd() < 0.55) {
        const placa = `${String.fromCharCode(65 + Math.floor(rnd() * 26), 65 + Math.floor(rnd() * 26), 65 + Math.floor(rnd() * 26))}${Math.floor(rnd() * 10)}${String.fromCharCode(65 + Math.floor(rnd() * 10))}${String(Math.floor(rnd() * 100)).padStart(2, '0')}`;
        await db
          .insert(s.veiculos)
          .values({
            id: idFixo(`demo:veiculo:${c.chave}:${u.rotulo}`),
            condominioId,
            unidadeId: u.id,
            placa,
            modelo: escolher([
              'Onix',
              'HB20',
              'Corolla',
              'Compass',
              'Kicks',
              'T-Cross',
              'Gol',
              'Civic',
              'Renegade',
              'Creta',
            ]),
            cor: escolher(['Prata', 'Branco', 'Preto', 'Cinza', 'Vermelho', 'Azul']),
          })
          .onConflictDoNothing();
      }
      if (rnd() < 0.2)
        await db
          .insert(s.pets)
          .values({
            id: idFixo(`demo:pet:${c.chave}:${u.rotulo}`),
            condominioId,
            unidadeId: u.id,
            nome: escolher(['Thor', 'Mel', 'Luna', 'Bob', 'Nina', 'Pipoca', 'Fred', 'Amora']),
            especie: escolher(['Cachorro', 'Cachorro', 'Gato']),
          })
          .onConflictDoNothing();
    }

    for (const [chave, , papeis] of CONTAS)
      for (const [cond, papel, rotulo, subtipo] of papeis) {
        if (cond !== c.chave) continue;
        await db
          .insert(s.membros)
          .values({
            id: idFixo(`demo:membro:${chave}:${c.chave}:${papel}:${rotulo ?? '-'}`),
            condominioId,
            usuarioId: contaIds.get(chave)!,
            papel,
            unidadeId: rotulo ? porRotulo.get(rotulo)!.id : null,
            subtipo: subtipo ?? null,
          })
          .onConflictDoNothing();
      }

    // Plano de contas, contas financeiras e fornecedores.
    const plano = new Map<string, string>();
    for (const [codigo, nome, natureza] of PLANO_CONTAS_PADRAO) {
      const id = idFixo(`demo:plano:${c.chave}:${codigo}`);
      plano.set(codigo, id);
      const pai = codigo.includes('.') ? (plano.get(codigo.split('.')[0]!) ?? null) : null;
      await db
        .insert(s.planoContas)
        .values({ id, condominioId, codigo, nome, natureza, paiId: pai, padrao: true })
        .onConflictDoNothing();
    }
    const corrente = idFixo(`demo:conta:${c.chave}:corrente`);
    await db
      .insert(s.contasFinanceiras)
      .values([
        {
          id: corrente,
          condominioId,
          nome: 'Conta corrente',
          tipo: 'bancaria',
          banco: 'Banco Demonstração',
          agencia: '0001',
          conta: '45678-9',
        },
        {
          id: idFixo(`demo:conta:${c.chave}:reserva`),
          condominioId,
          nome: 'Fundo de reserva',
          tipo: 'fundo_reserva',
        },
      ])
      .onConflictDoNothing();

    const escala = c.ordinariaCentavos / SERENA.ordinariaCentavos;
    const FORNECEDORES: [string, string, string, number, boolean][] = [
      // [chave, nome, conta do plano, valor mensal (Vila Serena), varia?]
      ['folha', 'Folha de pagamento (portaria e zeladoria)', '2.1', 1_850_000, false],
      ['encargos', 'INSS e FGTS', '2.2', 620_000, false],
      ['agua', 'Companhia de Águas Exemplo', '2.3', 980_000, true],
      ['energia', 'Distribuidora de Energia Exemplo', '2.4', 540_000, true],
      ['limpeza', 'Brilho Serviços de Limpeza Ltda', '2.8', 420_000, false],
      ['elevador', 'Elevadores Ascende Manutenção Ltda', '2.6', 310_000, false],
      ['jardim', 'Verde Vivo Jardinagem ME', '2.7', 95_000, false],
      ['admin', 'Papelaria e Despesas Administrativas', '2.10', 120_000, true],
      ['banco', 'Tarifas bancárias', '2.11', 18_000, false],
    ];
    const fornecedorIds = new Map<string, string>();
    for (const [i, [chave, nome]] of FORNECEDORES.entries()) {
      const id = idFixo(`demo:fornecedor:${c.chave}:${chave}`);
      fornecedorIds.set(chave, id);
      await db
        .insert(s.fornecedores)
        .values({
          id,
          condominioId,
          nome,
          documento: cnpjValido(
            `6${c.chave === 'serena' ? 1 : 2}${String(i).padStart(2, '0')}11220001`,
          ),
        })
        .onConflictDoNothing();
    }

    // Seis meses fechados + o mês corrente: cobranças, recebimentos e despesas.
    const ordinarias = distribuir(c.ordinariaCentavos, micros);
    // Meses já vencidos mais recentes: k = 0 (mês corrente) só conta depois do dia do vencimento.
    const atualVencido = `${mesAtual}-${String(diaVencimento).padStart(2, '0')}` < hoje;
    for (let k = 6; k >= 0; k--) {
      const mes = mesAntes(mesAtual, k);
      await db
        .insert(s.competencias)
        .values({ id: idFixo(`demo:competencia:${c.chave}:${mes}`), condominioId, mes })
        .onConflictDoNothing();
      const vencimento = `${mes}-${String(diaVencimento).padStart(2, '0')}`;
      const vencido = vencimento < hoje;
      for (const [i, u] of unidades.entries()) {
        const ordinaria = ordinarias[i]!;
        const fundo = Math.round(ordinaria / 10);
        const valor = ordinaria + fundo;
        const emAberto = vencido && k - (atualVencido ? 0 : 1) < (c.inadimplentes[u.rotulo] ?? 0);
        const sorte = rnd();
        let status: 'paga' | 'paga_em_atraso' | 'vencida' | 'registrada' = 'paga';
        let pagoEm: string | null = somarDias(vencimento, -Math.floor(sorte * 6));
        let pago = valor;
        if (emAberto) [status, pagoEm] = ['vencida', null];
        else if (!vencido && sorte > 0.3) [status, pagoEm] = ['registrada', null];
        else if (sorte > 0.9 && vencido) {
          status = 'paga_em_atraso';
          const atraso = 3 + Math.floor(rnd() * 15);
          pagoEm = somarDias(vencimento, atraso);
          pago = valor + Math.round(valor * 0.02) + Math.round((valor * 0.01 * atraso) / 30);
        }
        if (pagoEm && pagoEm > hoje) pagoEm = hoje;
        const cobrancaId = idFixo(`demo:cobranca:${c.chave}:${mes}:${u.rotulo}`);
        await db
          .insert(s.cobrancas)
          .values({
            id: cobrancaId,
            condominioId,
            unidadeId: u.id,
            competencia: mes,
            vencimento,
            valorCentavos: valor,
            status,
            provedor: 'simulado',
            nossoNumero: `DEMO${c.chave.toUpperCase()}${mes.replace('-', '')}${String(i + 1).padStart(4, '0')}`,
            linhaDigitavel: '00190.00009 01234.567890 12345.678901 1 00000000000000',
            pagoEm,
            valorPagoCentavos: pagoEm ? pago : null,
            emitidaEm: new Date(Date.parse(`${vencimento}T12:00:00Z`) - 15 * dia),
            registradaEm: new Date(Date.parse(`${vencimento}T12:00:00Z`) - 15 * dia),
          })
          .onConflictDoNothing();
        await db
          .insert(s.cobrancaItens)
          .values([
            {
              id: idFixo(`demo:item:${cobrancaId}:ord`),
              condominioId,
              cobrancaId,
              tipo: 'ordinaria',
              descricao: 'Taxa ordinária',
              valorCentavos: ordinaria,
            },
            {
              id: idFixo(`demo:item:${cobrancaId}:fr`),
              condominioId,
              cobrancaId,
              tipo: 'fundo_reserva',
              descricao: 'Fundo de reserva (10%)',
              valorCentavos: fundo,
            },
          ])
          .onConflictDoNothing();
        resumo.cobrancas++;
        if (pagoEm) {
          await db
            .insert(s.lancamentos)
            .values({
              id: idFixo(`demo:lanc:${cobrancaId}`),
              condominioId,
              contaFinanceiraId: corrente,
              planoContaId: plano.get(status === 'paga_em_atraso' ? '1.4' : '1.1')!,
              tipo: 'receita',
              valorCentavos: pago,
              data: pagoEm,
              competencia: mes,
              historico: `Recebimento ${u.rotulo} — ${mes}`,
              cobrancaId,
              criadoPor: sindicoId,
            })
            .onConflictDoNothing();
          resumo.lancamentos++;
        }
      }

      // Despesas do mês já fechado (as do mês corrente ficam em contas a pagar).
      if (k === 0) continue;
      for (const [chave, nome, conta, valorBase, varia] of FORNECEDORES) {
        const valor = Math.round(valorBase * escala * (varia ? 0.85 + rnd() * 0.3 : 1));
        await db
          .insert(s.lancamentos)
          .values({
            id: idFixo(`demo:despesa:${c.chave}:${mes}:${chave}`),
            condominioId,
            contaFinanceiraId: corrente,
            planoContaId: plano.get(conta)!,
            tipo: 'despesa',
            valorCentavos: valor,
            data: `${mes}-${chave === 'folha' ? '05' : '15'}`,
            competencia: mes,
            historico: nome,
            fornecedorId: fornecedorIds.get(chave)!,
            criadoPor: sindicoId,
          })
          .onConflictDoNothing();
        resumo.lancamentos++;
      }
    }

    // Contas a pagar do mês corrente em estágios diferentes.
    const CONTAS_PAGAR: [
      string,
      string,
      string,
      number,
      'rascunho' | 'aguardando_aprovacao' | 'aprovada',
    ][] = [
      ['folha', 'Folha de pagamento', '2.1', 1_850_000, 'aprovada'],
      ['energia', 'Conta de energia', '2.4', 562_340, 'aguardando_aprovacao'],
      ['agua', 'Conta de água', '2.3', 1_012_880, 'aguardando_aprovacao'],
      ['elevador', 'Manutenção mensal dos elevadores', '2.6', 310_000, 'rascunho'],
    ];
    for (const [chave, descricao, conta, valor, status] of CONTAS_PAGAR)
      await db
        .insert(s.contasAPagar)
        .values({
          id: idFixo(`demo:pagar:${c.chave}:${mesAtual}:${chave}`),
          condominioId,
          fornecedorId: fornecedorIds.get(chave)!,
          descricao,
          valorCentavos: Math.round(valor * escala),
          vencimento: `${mesAtual}-20`,
          planoContaId: plano.get(conta)!,
          status,
          aprovacoesNecessarias: status === 'rascunho' ? 0 : 1,
          criadoPor: sindicoId,
        })
        .onConflictDoNothing();

    if (c.chave !== 'serena') {
      log(`${c.nome}: ${unidades.length} unidades`);
      continue;
    }
    // A partir daqui, só a Vila Serena: comunidade, portaria, manutenção e assembleias.
    const morador = (r: string) => moradorDa.get(r)!;
    const unid = (r: string) => porRotulo.get(r)!.id;
    const porteiroId = contaIds.get('porteiro')!;

    const COMUNICADOS: [string, string, number, boolean, boolean][] = [
      [
        'Bem-vindos ao Kondify',
        'A partir de agora, boletos, reservas, encomendas e avisos ficam todos no app. Qualquer dúvida, fale com a administração.',
        170,
        false,
        false,
      ],
      [
        'Manutenção da caixa d’água',
        'Na próxima terça-feira, das 8h às 14h, a água será interrompida nas três torres para limpeza dos reservatórios.',
        40,
        false,
        true,
      ],
      [
        'Assembleia Geral Ordinária',
        'A AGO de prestação de contas foi convocada. O edital e a pauta estão na área de assembleias.',
        6,
        true,
        false,
      ],
      [
        'Novo horário da academia',
        'A academia passa a funcionar das 6h às 23h, todos os dias.',
        25,
        false,
        false,
      ],
      [
        'Coleta seletiva',
        'Separe o lixo reciclável e deposite nos contêineres azuis da garagem. O caminhão passa às quintas.',
        60,
        false,
        false,
      ],
      [
        'Obras na fachada da Torre B',
        'Os andaimes ficam montados por cerca de 30 dias. Mantenha as janelas fechadas durante o dia.',
        12,
        false,
        false,
      ],
      [
        'Festa de fim de ano',
        'Confraternização no salão de festas no dia 13. Traga um prato e participe!',
        3,
        false,
        false,
      ],
      [
        'Lembrete: vencimento no dia 10',
        'O boleto do condomínio vence todo dia 10. Pague pelo app com Pix ou boleto.',
        1,
        false,
        false,
      ],
    ];
    for (const [i, [titulo, corpo, diasAtras, fixado, confirma]] of COMUNICADOS.entries()) {
      const id = idFixo(`demo:comunicado:${i}`);
      const publicadoEm = new Date(agora.getTime() - diasAtras * dia);
      await db
        .insert(s.comunicados)
        .values({
          id,
          condominioId,
          titulo,
          corpo,
          publico: 'todos',
          fixado,
          exigeConfirmacao: confirma,
          publicadoEm,
          criadoPor: sindicoId,
          criadoEm: publicadoEm,
        })
        .onConflictDoNothing();
      for (const u of unidades.slice(0, 40 - i * 4))
        await db
          .insert(s.comunicadoLeituras)
          .values({
            id: idFixo(`demo:leitura:${i}:${u.rotulo}`),
            condominioId,
            comunicadoId: id,
            usuarioId: morador(u.rotulo),
            lidoEm: new Date(publicadoEm.getTime() + dia),
          })
          .onConflictDoNothing();
    }

    const regras = (r: Partial<Record<string, number | boolean>>) => ({
      antecedenciaMinimaHoras: 24,
      antecedenciaMaximaDias: 60,
      duracaoMaximaHoras: 6,
      limitePorUnidadeMes: 2,
      aprovacaoManual: false,
      bloquearInadimplente: true,
      prazoCancelamentoHoras: 48,
      ...r,
    });
    const AREAS: [string, string, number, ReturnType<typeof regras>, number, number][] = [
      // [chave, nome, taxa, regras, hora de início, duração]
      [
        'salao',
        'Salão de festas',
        25_000,
        regras({ antecedenciaMinimaHoras: 72, aprovacaoManual: true }),
        18,
        5,
      ],
      ['churrasqueira', 'Churrasqueira', 8_000, regras({}), 11, 6],
      [
        'quadra',
        'Quadra poliesportiva',
        0,
        regras({ duracaoMaximaHoras: 2, limitePorUnidadeMes: 8 }),
        19,
        1,
      ],
      ['gourmet', 'Espaço gourmet', 15_000, regras({ antecedenciaMinimaHoras: 48 }), 19, 4],
    ];
    for (const [chave, nome, taxa, r] of AREAS)
      await db
        .insert(s.areasComuns)
        .values({
          id: idFixo(`demo:area:${chave}`),
          condominioId,
          nome,
          regras: r,
          taxaCentavos: taxa,
          termoUso: 'Respeite o horário de silêncio (22h) e devolva o espaço limpo.',
        })
        .onConflictDoNothing();
    // Reservas de 30 dias atrás a 45 dias à frente, um dia diferente por área.
    for (const [a, [chave, , taxa, , hora, duracao]] of AREAS.entries())
      for (let d = -30 + a * 2; d <= 45; d += 7) {
        const data = somarDias(hoje, d);
        const u = unidades[Math.floor(rnd() * unidades.length)]!;
        if (c.inadimplentes[u.rotulo]) continue;
        const status =
          d < 0
            ? rnd() < 0.1
              ? 'cancelada'
              : 'aprovada'
            : chave === 'salao' && d > 10
              ? 'pendente'
              : 'aprovada';
        await db
          .insert(s.reservas)
          .values({
            id: idFixo(`demo:reserva:${chave}:${data}`),
            condominioId,
            areaId: idFixo(`demo:area:${chave}`),
            unidadeId: u.id,
            usuarioId: morador(u.rotulo),
            inicio: emSP(data, hora),
            fim: emSP(data, hora + duracao),
            status,
            taxaCentavos: taxa,
            observacao: escolher([
              'Aniversário',
              'Reunião de família',
              'Encontro com amigos',
              null,
              null,
            ]),
          })
          .onConflictDoNothing();
      }

    const OCORRENCIAS: [
      string,
      string,
      string,
      'aberta' | 'em_andamento' | 'resolvida' | 'arquivada',
      boolean,
      number,
    ][] = [
      [
        'A-301',
        'Barulho',
        'Som alto no apartamento de cima depois das 23h, várias noites seguidas.',
        'em_andamento',
        true,
        3,
      ],
      [
        'B-202',
        'Vazamento',
        'Infiltração no teto do banheiro, parece vir da unidade de cima.',
        'aberta',
        true,
        1,
      ],
      [
        'C-404',
        'Elevador',
        'O elevador social da Torre C está parando desnivelado no 4º andar.',
        'resolvida',
        false,
        12,
      ],
      [
        'A-104',
        'Garagem',
        'Carro estacionado na minha vaga sem autorização.',
        'resolvida',
        true,
        20,
      ],
      ['B-603', 'Iluminação', 'Lâmpada do corredor do 6º andar queimada.', 'resolvida', false, 8],
      [
        'C-201',
        'Animais',
        'Cachorro latindo o dia todo enquanto os donos estão fora.',
        'aberta',
        true,
        2,
      ],
      ['A-702', 'Limpeza', 'Lixo deixado no hall da escada.', 'arquivada', false, 35],
      [
        'B-101',
        'Segurança',
        'Portão da garagem demorando para fechar, risco de entrada de estranhos.',
        'em_andamento',
        false,
        5,
      ],
      ['C-304', 'Barulho', 'Obra fora do horário permitido no sábado.', 'resolvida', true, 15],
      ['A-204', 'Sugestão', 'Instalar bicicletário coberto na garagem.', 'aberta', false, 4],
      [
        'B-502',
        'Vazamento',
        'Água escorrendo na parede da garagem perto da vaga 32.',
        'em_andamento',
        false,
        6,
      ],
      [
        'C-103',
        'Elevador',
        'Botão do térreo do elevador de serviço não funciona.',
        'aberta',
        false,
        1,
      ],
    ];
    for (const [
      i,
      [rotulo, categoria, descricao, status, privada, diasAtras],
    ] of OCORRENCIAS.entries()) {
      const id = idFixo(`demo:ocorrencia:${i}`);
      const criadoEm = new Date(agora.getTime() - diasAtras * dia);
      await db
        .insert(s.ocorrencias)
        .values({
          id,
          condominioId,
          autorUsuarioId: morador(rotulo),
          unidadeId: unid(rotulo),
          categoria,
          descricao,
          status,
          privada,
          criadoEm,
        })
        .onConflictDoNothing();
      if (status !== 'aberta')
        await db
          .insert(s.ocorrenciaMensagens)
          .values({
            id: idFixo(`demo:ocorrencia:${i}:resp`),
            condominioId,
            ocorrenciaId: id,
            autorUsuarioId: sindicoId,
            texto:
              status === 'em_andamento'
                ? 'Recebido. Já acionamos o responsável e voltamos com uma posição em breve.'
                : 'Resolvido. Obrigado pelo aviso!',
            criadoEm: new Date(criadoEm.getTime() + dia / 2),
          })
          .onConflictDoNothing();
    }

    const MULTAS: [
      string,
      'advertencia' | 'multa',
      string,
      string,
      number,
      'notificada' | 'em_defesa' | 'mantida',
    ][] = [
      [
        'B-704',
        'multa',
        'Art. 12',
        'Barulho excessivo após as 22h, reincidente.',
        54_000,
        'notificada',
      ],
      [
        'C-102',
        'multa',
        'Art. 18',
        'Uso da vaga de visitante por mais de 48 horas.',
        27_000,
        'em_defesa',
      ],
      [
        'A-203',
        'advertencia',
        'Art. 9',
        'Animal circulando sem guia nas áreas comuns.',
        0,
        'mantida',
      ],
    ];
    for (const [i, [rotulo, tipo, artigo, descricao, valor, status]] of MULTAS.entries())
      await db
        .insert(s.multas)
        .values({
          id: idFixo(`demo:multa:${i}`),
          condominioId,
          unidadeId: unid(rotulo),
          tipo,
          artigoRegimento: artigo,
          descricao,
          valorCentavos: valor,
          status,
          prazoDefesa: somarDias(hoje, 10 - i * 8),
          defesa:
            status === 'em_defesa'
              ? 'Estava com visita de familiar internado, peço a reconsideração.'
              : null,
          criadoPor: sindicoId,
        })
        .onConflictDoNothing();

    // Portaria: encomendas dos últimos 20 dias e visitantes.
    for (let i = 0; i < 32; i++) {
      const u = unidades[Math.floor(rnd() * unidades.length)]!;
      const recebidaEm = new Date(agora.getTime() - (i * 15 + Math.floor(rnd() * 8)) * 3_600_000);
      const retirada = i >= 8;
      await db
        .insert(s.encomendas)
        .values({
          id: idFixo(`demo:encomenda:${i}`),
          condominioId,
          unidadeId: u.id,
          transportadora: escolher([
            'Correios',
            'Mercado Livre',
            'Amazon',
            'Shopee',
            'Jadlog',
            'Loggi',
          ]),
          descricao: escolher([
            'Caixa pequena',
            'Caixa média',
            'Envelope',
            'Pacote',
            'Caixa grande',
          ]),
          status: retirada ? 'retirada' : 'aguardando',
          registradaPor: porteiroId,
          recebidaEm,
          retiradaEm: retirada ? new Date(recebidaEm.getTime() + 5 * 3_600_000) : null,
          retiradaPor: retirada ? 'Próprio morador' : null,
        })
        .onConflictDoNothing();
    }
    for (let i = 0; i < 20; i++) {
      const u = unidades[Math.floor(rnd() * unidades.length)]!;
      const d = i - 12; // 12 no passado, 1 hoje, 7 no futuro
      const data = somarDias(hoje, d);
      const prestador = i % 5 === 0;
      const status = d < 0 ? 'saiu' : d === 0 ? 'dentro' : 'pre_autorizado';
      const validoDe = emSP(data, 8);
      await db
        .insert(s.visitantes)
        .values({
          id: idFixo(`demo:visitante:${i}`),
          condominioId,
          unidadeId: u.id,
          nome: prestador
            ? escolher(['Técnico da internet', 'Eletricista', 'Encanador', 'Montador de móveis'])
            : `${escolher(NOMES)} ${escolher(SOBRENOMES)}`,
          tipo: prestador ? 'prestador_servico' : 'visitante',
          status,
          validoDe,
          validoAte: emSP(data, 22),
          entradaEm: d <= 0 ? emSP(data, 14) : null,
          saidaEm: d < 0 ? emSP(data, 17) : null,
          autorizadoPor: morador(u.rotulo),
        })
        .onConflictDoNothing();
    }

    const MANUTENCAO: [string, string, string, number, string][] = [
      ['AVCB (Corpo de Bombeiros)', 'avcb', 'anual', 40, 'Renovar com o laudo dos extintores.'],
      ['Manutenção dos elevadores', 'elevador', 'mensal', 8, 'Contrato com a Elevadores Ascende.'],
      [
        'Limpeza das caixas d’água',
        'caixa_dagua',
        'semestral',
        -5,
        'Atrasada: agendar com urgência.',
      ],
      ['Dedetização das áreas comuns', 'dedetizacao', 'trimestral', 20, ''],
      ['Inspeção do para-raios (SPDA)', 'para_raios', 'anual', 150, ''],
      ['Recarga dos extintores', 'extintores', 'anual', 60, ''],
      ['Laudo de inspeção predial', 'laudo', 'quinquenal', 700, ''],
      ['Revisão das bombas de recalque', 'outro', 'mensal', 3, ''],
    ];
    for (const [i, [titulo, categoria, recorrencia, emDias, observacao]] of MANUTENCAO.entries())
      await db
        .insert(s.itensManutencao)
        .values({
          id: idFixo(`demo:manutencao:${i}`),
          condominioId,
          titulo,
          categoria,
          recorrencia,
          proximoVencimento: somarDias(hoje, emDias),
          fornecedorId: categoria === 'elevador' ? fornecedorIds.get('elevador')! : null,
          observacao: observacao || null,
        })
        .onConflictDoNothing();

    const ago = idFixo('demo:assembleia:ago');
    const dataAgo = somarDias(hoje, 20);
    await db
      .insert(s.assembleias)
      .values([
        {
          id: ago,
          condominioId,
          tipo: 'AGO',
          titulo: 'AGO: prestação de contas e previsão orçamentária',
          dataHora: emSP(dataAgo, 19, 30),
          modalidade: 'virtual',
          status: 'convocada',
          linkVideo: 'https://meet.jit.si/kondify-demo-ago',
          instrucoes: 'Entre pelo app no horário marcado. A votação abre durante a sessão.',
          convocadaEm: new Date(agora.getTime() - 6 * dia),
          requisitosConfirmadosEm: new Date(agora.getTime() - 6 * dia),
          criadoPor: sindicoId,
        },
        {
          id: idFixo('demo:assembleia:age'),
          condominioId,
          tipo: 'AGE',
          titulo: 'AGE: carregadores para veículos elétricos',
          dataHora: emSP(somarDias(hoje, 45), 20),
          modalidade: 'hibrida',
          status: 'rascunho',
          requisitosConfirmadosEm: agora,
          criadoPor: sindicoId,
        },
      ])
      .onConflictDoNothing();
    const ITENS: [string, 'maioria_simples' | 'maioria_absoluta' | 'dois_tercos'][] = [
      ['Aprovação das contas do exercício', 'maioria_simples'],
      ['Previsão orçamentária e valor da taxa ordinária', 'maioria_simples'],
      ['Eleição do conselho fiscal', 'maioria_simples'],
    ];
    for (const [i, [titulo, quorum]] of ITENS.entries())
      await db
        .insert(s.assembleiaItens)
        .values({
          id: idFixo(`demo:assembleia:ago:item:${i}`),
          condominioId,
          assembleiaId: ago,
          ordem: i + 1,
          titulo,
          quorum,
        })
        .onConflictDoNothing();

    log(`${c.nome}: ${unidades.length} unidades e a comunidade completa`);
  }
  return resumo;
}
