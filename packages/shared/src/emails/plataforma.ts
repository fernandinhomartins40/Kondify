/**
 * E-mails da plataforma (A14): assinatura do SaaS para o síndico e alertas para os superadmins.
 * Funções puras sobre `montarEmail` (D49): todo valor variável é escapado lá, e os links só
 * apontam para o próprio site. Nenhum leva dado de morador, CPF, token ou valor do condomínio.
 *
 * `CATALOGO_EMAIL_PLATAFORMA` traz cada modelo com dados FICTÍCIOS, para a prévia do /super. Para
 * incluir outro modelo na prévia, acrescente uma entrada com `id`, `nome`, `para` e `exemplo`.
 */
import { montarEmail, type BlocoEmail, type EmailMontado } from './index.js';

/** Valor em reais para o e-mail ("R$ 1.234,56"), a partir de centavos inteiros. */
export function reaisEmail(centavos: number): string {
  const s = Math.abs(centavos).toString().padStart(3, '0');
  const inteiro = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${centavos < 0 ? '-' : ''}R$ ${inteiro},${s.slice(-2)}`;
}
/** "2026-12-10" → "10/12/2026". */
export function diaEmail(dia: string): string {
  const [a, m, d] = dia.split('-');
  return `${d}/${m}/${a}`;
}

interface Base {
  appUrl: string;
  nome: string;
  condominio: string;
}
const MOTIVO_SINDICO =
  'Você recebeu este e-mail porque é responsável pela assinatura do Kondify deste condomínio.';
const MOTIVO_SUPER = 'Você recebeu este alerta porque é superadmin do Kondify.';

function paraSindico(
  d: Base,
  assunto: string,
  titulo: string,
  blocos: BlocoEmail[],
  botao = 'Abrir a assinatura',
): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: `Kondify: ${assunto}`,
    resumo: `${titulo} · ${d.condominio}`,
    titulo,
    nome: d.nome,
    blocos: [{ tipo: 'dados', itens: [['Condomínio', d.condominio]] }, ...blocos],
    botao: { rotulo: botao, url: `${d.appUrl}/assinatura` },
    motivo: MOTIVO_SINDICO,
  });
}

const fatura = (valorCentavos: number, vencimento: string): BlocoEmail => ({
  tipo: 'dados',
  itens: [
    ['Valor', reaisEmail(valorCentavos)],
    ['Vencimento', diaEmail(vencimento)],
  ],
});
const LEITURA: BlocoEmail = {
  tipo: 'texto',
  texto:
    'Nada foi apagado. Você continua vendo e exportando todos os dados, e os moradores continuam vendo e pagando as próprias cobranças.',
};

/* ------------------------------------------------------------ síndico */

export const emailsSindico = {
  boasVindas: (d: Base & { testeAte: string | null }) =>
    paraSindico(
      d,
      'bem-vindo',
      'Seu condomínio está no Kondify',
      [
        {
          tipo: 'texto',
          texto: d.testeAte
            ? `O período de teste vai até ${diaEmail(d.testeAte)}, sem cobrança. Antes do fim, escolha Pix ou boleto para continuar.`
            : 'O período de teste começou, sem cobrança. Quando quiser, escolha Pix ou boleto para contratar.',
        },
      ],
      'Ver a assinatura',
    ),
  testePertoDoFim: (d: Base & { testeAte: string }) =>
    paraSindico(d, 'o teste está acabando', 'O período de teste está acabando', [
      {
        tipo: 'texto',
        texto: `O teste termina em ${diaEmail(d.testeAte)}. Para não perder as ações de escrita, contrate a assinatura com Pix ou boleto.`,
      },
    ]),
  testeEncerrado: (d: Base) =>
    paraSindico(d, 'o teste terminou', 'O período de teste terminou', [
      {
        tipo: 'texto',
        texto:
          'Contrate a assinatura para continuar lançando e enviando. Depois da tolerância, a gestão fica só para leitura até a contratação.',
      },
      LEITURA,
    ]),
  assinaturaCriada: (
    d: Base & { valorCentavos: number; forma: 'pix' | 'boleto'; vencimento: string },
  ) =>
    paraSindico(d, 'assinatura contratada', 'Assinatura contratada', [
      {
        tipo: 'dados',
        itens: [
          ['Valor mensal', reaisEmail(d.valorCentavos)],
          ['Forma de pagamento', d.forma === 'pix' ? 'Pix' : 'Boleto'],
          ['Primeiro vencimento', diaEmail(d.vencimento)],
        ],
      },
      { tipo: 'texto', texto: 'A fatura aparece em Assinatura assim que o Asaas emitir.' },
    ]),
  faturaDisponivel: (d: Base & { valorCentavos: number; vencimento: string }) =>
    paraSindico(
      d,
      'nova fatura',
      'Sua fatura está disponível',
      [
        fatura(d.valorCentavos, d.vencimento),
        { tipo: 'texto', texto: 'O Pix e o boleto ficam em Assinatura, no site do Kondify.' },
      ],
      'Pagar a fatura',
    ),
  faturaLembrete: (d: Base & { valorCentavos: number; vencimento: string }) =>
    paraSindico(
      d,
      'a fatura vence em breve',
      'Lembrete de vencimento',
      [fatura(d.valorCentavos, d.vencimento)],
      'Pagar a fatura',
    ),
  faturaVencida: (
    d: Base & { valorCentavos: number; vencimento: string; toleranciaDias: number },
  ) =>
    paraSindico(
      d,
      'fatura vencida',
      'A fatura venceu',
      [
        fatura(d.valorCentavos, d.vencimento),
        {
          tipo: 'aviso',
          tom: 'alerta',
          texto: `Depois de ${d.toleranciaDias} dias de atraso, a gestão fica só para leitura até o pagamento.`,
        },
      ],
      'Pagar a fatura',
    ),
  pagamentoConfirmado: (d: Base & { valorCentavos: number; vencimento: string }) =>
    paraSindico(
      d,
      'pagamento confirmado',
      'Pagamento confirmado',
      [
        fatura(d.valorCentavos, d.vencimento),
        { tipo: 'aviso', tom: 'sucesso', texto: 'Obrigado. A assinatura está em dia.' },
      ],
      'Ver a assinatura',
    ),
  estorno: (d: Base & { valorCentavos: number; vencimento: string }) =>
    paraSindico(d, 'pagamento estornado', 'Um pagamento foi estornado', [
      fatura(d.valorCentavos, d.vencimento),
      {
        tipo: 'texto',
        texto:
          'Se você não pediu o estorno, fale com o suporte do Kondify. A fatura volta a constar como não paga.',
      },
    ]),
  acessoLimitado: (d: Base) =>
    paraSindico(
      d,
      'gestão só para leitura',
      'A gestão ficou só para leitura',
      [
        {
          tipo: 'aviso',
          tom: 'alerta',
          texto:
            'A assinatura está em atraso. Pague a fatura em aberto para voltar a lançar e enviar.',
        },
        LEITURA,
      ],
      'Pagar a fatura',
    ),
  suspenso: (d: Base) =>
    paraSindico(
      d,
      'assinatura suspensa',
      'A assinatura foi suspensa',
      [
        {
          tipo: 'aviso',
          tom: 'erro',
          texto: 'As ações de escrita estão suspensas até a regularização.',
        },
        LEITURA,
      ],
      'Regularizar',
    ),
  restabelecido: (d: Base) =>
    paraSindico(
      d,
      'acesso restabelecido',
      'Acesso restabelecido',
      [{ tipo: 'aviso', tom: 'sucesso', texto: 'A gestão do condomínio voltou ao normal.' }],
      'Abrir o Kondify',
    ),
  liberacaoConcedida: (d: Base & { ate: string | null }) =>
    paraSindico(d, 'acesso liberado', 'Acesso liberado pelo Kondify', [
      {
        tipo: 'texto',
        texto: d.ate
          ? `A equipe do Kondify liberou o acesso completo até ${diaEmail(d.ate)}, sem depender da fatura.`
          : 'A equipe do Kondify liberou o acesso completo, sem prazo, sem depender da fatura.',
      },
    ]),
  liberacaoPertoDoFim: (d: Base & { ate: string }) =>
    paraSindico(d, 'a liberação está acabando', 'A liberação de acesso está acabando', [
      {
        tipo: 'texto',
        texto: `A liberação termina em ${diaEmail(d.ate)}. Depois, vale a situação normal da assinatura.`,
      },
    ]),
  liberacaoEncerrada: (d: Base) =>
    paraSindico(d, 'a liberação terminou', 'A liberação de acesso terminou', [
      {
        tipo: 'texto',
        texto: 'Agora vale a situação normal da assinatura. Confira se há fatura em aberto.',
      },
    ]),
  valorAlterado: (
    d: Base & { antesCentavos: number | null; depoisCentavos: number; desde: string | null },
  ) =>
    paraSindico(d, 'valor da assinatura', 'O valor da assinatura mudou', [
      {
        tipo: 'dados',
        itens: [
          ...(d.antesCentavos !== null ? ([['Antes', reaisEmail(d.antesCentavos)]] as const) : []),
          ['Novo valor mensal', reaisEmail(d.depoisCentavos)],
          ...(d.desde ? ([['Vale a partir de', diaEmail(d.desde)]] as const) : []),
        ],
      },
    ]),
  assinaturaCancelada: (d: Base) =>
    paraSindico(d, 'assinatura cancelada', 'A assinatura foi cancelada', [
      {
        tipo: 'texto',
        texto: 'Não haverá novas cobranças. Você pode contratar de novo quando quiser.',
      },
      LEITURA,
    ]),
  suporteConcedido: (d: Base & { ate: string }) =>
    paraSindico(
      d,
      'acesso de suporte concedido',
      'Você concedeu acesso de suporte',
      [
        {
          tipo: 'texto',
          texto: `A equipe do Kondify pode ler os dados do condomínio, sem alterar nada, até ${d.ate}. Cada leitura fica na auditoria.`,
        },
      ],
      'Abrir o Kondify',
    ),
  suporteUsado: (d: Base) =>
    paraSindico(
      d,
      'o suporte abriu os dados',
      'O suporte começou a usar o acesso',
      [
        {
          tipo: 'texto',
          texto:
            'A equipe do Kondify abriu os dados do condomínio com o acesso que você concedeu. Você pode revogar a qualquer momento em Configurações.',
        },
      ],
      'Abrir o Kondify',
    ),
  suporteEncerrado: (d: Base) =>
    paraSindico(
      d,
      'acesso de suporte encerrado',
      'O acesso de suporte terminou',
      [{ tipo: 'texto', texto: 'A equipe do Kondify não lê mais os dados do condomínio.' }],
      'Abrir o Kondify',
    ),
};

/* ----------------------------------------------------------- superadmin */

export const CATEGORIAS_ALERTA = [
  { id: 'novo_cliente', nome: 'Novo cliente', critica: false },
  { id: 'pagamento_confirmado', nome: 'Pagamento confirmado', critica: false },
  { id: 'inadimplencia', nome: 'Inadimplência', critica: false },
  { id: 'cancelamento', nome: 'Cancelamento', critica: false },
  { id: 'falha_asaas', nome: 'Divergência ou falha no Asaas', critica: true },
  { id: 'job_morto', nome: 'Job com falha definitiva', critica: true },
  { id: 'worker_parado', nome: 'Worker parado', critica: true },
  { id: 'backup', nome: 'Backup atrasado ou sem cifra', critica: true },
  { id: 'superadmin', nome: 'Promoção ou remoção de superadmin', critica: true },
] as const;
export type CategoriaAlerta = (typeof CATEGORIAS_ALERTA)[number]['id'];

/** Alerta para o superadmin: só contagens e nomes de condomínio, nunca dado de morador. */
export function emailAlerta(d: {
  appUrl: string;
  nome: string;
  categoria: CategoriaAlerta;
  titulo: string;
  texto: string;
  /** Caminho do painel (ex.: /super/saude). */
  caminho: string;
}): EmailMontado {
  const cat = CATEGORIAS_ALERTA.find((c) => c.id === d.categoria)!;
  return montarEmail({
    appUrl: d.appUrl,
    assunto: `Kondify: ${d.titulo}`,
    resumo: cat.nome,
    titulo: d.titulo,
    nome: d.nome,
    blocos: [
      {
        tipo: 'aviso',
        tom: cat.critica ? 'erro' : 'info',
        texto: d.texto,
      },
      {
        tipo: 'texto',
        texto: 'Alertas repetidos do mesmo assunto são agrupados: no máximo um por dia.',
      },
    ],
    botao: { rotulo: 'Abrir o painel', url: `${d.appUrl}${d.caminho}` },
    motivo: cat.critica
      ? MOTIVO_SUPER
      : `${MOTIVO_SUPER} Você pode desligar esta categoria em Administradores, no painel.`,
  });
}

/** Comunicado do dono aos síndicos: texto puro escapado, sem HTML nem links arbitrários. */
export function emailComunicadoPlataforma(d: {
  appUrl: string;
  nome: string;
  titulo: string;
  texto: string;
}): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: `Kondify: ${d.titulo}`,
    resumo: d.titulo,
    titulo: d.titulo,
    nome: d.nome,
    blocos: [{ tipo: 'texto', texto: d.texto }],
    botao: { rotulo: 'Abrir o Kondify', url: `${d.appUrl}/entrar` },
    motivo:
      'Você recebeu este comunicado da equipe do Kondify porque é síndico de um condomínio cliente.',
  });
}

/* --------------------------------------------------------------- catálogo */

/** Só dados FICTÍCIOS: a prévia nunca usa dados reais. */
const APP = 'https://www.kondify.com.br';
const FICTICIO: Base = { appUrl: APP, nome: 'Ana Exemplo', condominio: 'Residencial Exemplo' };
const VALOR = { valorCentavos: 34_900, vencimento: '2026-12-10' };

export interface ModeloCatalogo {
  id: string;
  nome: string;
  para: 'síndico' | 'superadmin' | string;
  exemplo: (appUrl?: string) => EmailMontado;
}
const s = (id: string, nome: string, fn: (d: Base) => EmailMontado): ModeloCatalogo => ({
  id,
  nome,
  para: 'síndico',
  exemplo: (appUrl = APP) => fn({ ...FICTICIO, appUrl }),
});

export const CATALOGO_EMAIL_PLATAFORMA: ModeloCatalogo[] = [
  s('boas_vindas', 'Boas-vindas e início do teste', (b) =>
    emailsSindico.boasVindas({ ...b, testeAte: '2026-12-31' }),
  ),
  s('teste_perto_fim', 'Teste perto do fim', (b) =>
    emailsSindico.testePertoDoFim({ ...b, testeAte: '2026-12-31' }),
  ),
  s('teste_encerrado', 'Teste encerrado', emailsSindico.testeEncerrado),
  s('assinatura_criada', 'Assinatura criada', (b) =>
    emailsSindico.assinaturaCriada({ ...b, ...VALOR, forma: 'pix' }),
  ),
  s('fatura_disponivel', 'Fatura disponível', (b) =>
    emailsSindico.faturaDisponivel({ ...b, ...VALOR }),
  ),
  s('fatura_lembrete', 'Lembrete de vencimento', (b) =>
    emailsSindico.faturaLembrete({ ...b, ...VALOR }),
  ),
  s('fatura_vencida', 'Fatura vencida', (b) =>
    emailsSindico.faturaVencida({ ...b, ...VALOR, toleranciaDias: 15 }),
  ),
  s('pagamento_confirmado', 'Pagamento confirmado', (b) =>
    emailsSindico.pagamentoConfirmado({ ...b, ...VALOR }),
  ),
  s('estorno', 'Estorno', (b) => emailsSindico.estorno({ ...b, ...VALOR })),
  s('acesso_limitado', 'Acesso limitado', emailsSindico.acessoLimitado),
  s('suspenso', 'Assinatura suspensa', emailsSindico.suspenso),
  s('restabelecido', 'Acesso restabelecido', emailsSindico.restabelecido),
  s('liberacao_concedida', 'Liberação manual concedida', (b) =>
    emailsSindico.liberacaoConcedida({ ...b, ate: '2027-01-31' }),
  ),
  s('liberacao_perto_fim', 'Liberação perto do fim', (b) =>
    emailsSindico.liberacaoPertoDoFim({ ...b, ate: '2027-01-31' }),
  ),
  s('liberacao_encerrada', 'Liberação encerrada', emailsSindico.liberacaoEncerrada),
  s('valor_alterado', 'Valor alterado', (b) =>
    emailsSindico.valorAlterado({
      ...b,
      antesCentavos: 29_900,
      depoisCentavos: 34_900,
      desde: '2027-01-01',
    }),
  ),
  s('assinatura_cancelada', 'Assinatura cancelada', emailsSindico.assinaturaCancelada),
  s('suporte_concedido', 'Acesso de suporte concedido', (b) =>
    emailsSindico.suporteConcedido({ ...b, ate: '03/12/2026 às 14:00' }),
  ),
  s('suporte_usado', 'Acesso de suporte usado', emailsSindico.suporteUsado),
  s('suporte_encerrado', 'Acesso de suporte encerrado', emailsSindico.suporteEncerrado),
  {
    id: 'comunicado',
    nome: 'Comunicado do Kondify aos síndicos',
    para: 'síndico',
    exemplo: (appUrl = APP) =>
      emailComunicadoPlataforma({
        appUrl,
        nome: FICTICIO.nome,
        titulo: 'Novidade no Kondify',
        texto:
          'Agora você pode exportar a prestação de contas em PDF.\nObrigado por usar o Kondify.',
      }),
  },
  ...CATEGORIAS_ALERTA.map((c) => ({
    id: `alerta_${c.id}`,
    nome: `Alerta: ${c.nome}`,
    para: 'superadmin',
    exemplo: (appUrl = APP) =>
      emailAlerta({
        appUrl,
        nome: 'Dono Exemplo',
        categoria: c.id,
        titulo: c.nome,
        texto: 'Residencial Exemplo: exemplo de alerta com dados fictícios.',
        caminho: '/super',
      }),
  })),
];
