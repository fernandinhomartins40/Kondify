/** Campos de `ConfiguracoesCondominio` na tela e a conversão entre texto e valor gravado. */
import { CRITERIOS_RATEIO, PESOS_VOTO, formatarReais, lerReais } from '@kondify/shared';
import type { ConfiguracoesCondominio } from '@kondify/shared/api';

type Tipo = 'inteiro' | 'reais' | 'percentual' | 'sim_nao' | 'dias' | 'opcao';

export interface CampoConfig {
  /** Caminho no objeto: "cobranca.multaPontosBase". */
  caminho: string;
  rotulo: string;
  tipo: Tipo;
  ajuda?: string;
  opcoes?: { valor: string; rotulo: string }[];
}

const ROTULO_CRITERIO: Record<(typeof CRITERIOS_RATEIO)[number], string> = {
  fracao: 'Por fração ideal',
  igual: 'Igual para todas as unidades',
  tipo_unidade: 'Por tipo de unidade',
};
const ROTULO_PESO: Record<(typeof PESOS_VOTO)[number], string> = {
  fracao: 'Fração ideal',
  unidade: 'Um voto por unidade',
};

const campo = (
  caminho: string,
  rotulo: string,
  tipo: Tipo,
  extra: Partial<CampoConfig> = {},
): CampoConfig => ({ caminho, rotulo, tipo, ...extra });

export const SECOES: { titulo: string; campos: CampoConfig[] }[] = [
  {
    titulo: 'Cobrança',
    campos: [
      campo('cobranca.diaVencimento', 'Dia de vencimento', 'inteiro', { ajuda: 'De 1 a 28' }),
      campo('cobranca.diasAntecedenciaGeracao', 'Gerar quantos dias antes', 'inteiro'),
      campo('cobranca.valorOrdinariaMensal', 'Taxa ordinária total por mês (R$)', 'reais'),
      campo('cobranca.criterioOrdinaria', 'Divisão da taxa ordinária', 'opcao', {
        opcoes: CRITERIOS_RATEIO.map((c) => ({ valor: c, rotulo: ROTULO_CRITERIO[c] })),
      }),
      campo('cobranca.fundoReservaPontosBase', 'Fundo de reserva (%)', 'percentual'),
      campo('cobranca.multaPontosBase', 'Multa por atraso (%)', 'percentual', {
        ajuda: 'Limite legal: 2%',
      }),
      campo('cobranca.jurosMensalPontosBase', 'Juros ao mês (%)', 'percentual'),
      campo(
        'cobranca.descontoPontualidadePontosBase',
        'Desconto de pontualidade (%)',
        'percentual',
        { ajuda: 'O tema é discutido na Justiça: confirme com o jurídico antes de usar.' },
      ),
      campo('cobranca.correcaoMonetaria', 'Aplicar correção monetária', 'sim_nao'),
      campo('cobranca.aprovacaoAutomatica', 'Emitir sem aprovação do síndico', 'sim_nao'),
    ],
  },
  {
    titulo: 'Régua de cobrança',
    campos: [
      campo('regua.ativa', 'Enviar lembretes de cobrança', 'sim_nao'),
      campo('regua.dias', 'Dias em relação ao vencimento', 'dias', {
        ajuda: 'Separe com vírgula. Negativo é antes: -3, 0, 3',
      }),
      campo('whatsapp', 'Usar WhatsApp quando estiver configurado', 'sim_nao'),
    ],
  },
  {
    titulo: 'Aprovação de despesas',
    campos: [
      campo('aprovacao.valorLimiteCentavos', 'Exigir o conselho acima de (R$)', 'reais'),
      campo('aprovacao.aprovacoesNecessarias', 'Aprovações necessárias', 'inteiro'),
      campo('aprovacao.maioriaDoConselho', 'Exigir a maioria do conselho', 'sim_nao'),
    ],
  },
  {
    titulo: 'Assembleias e voto',
    campos: [
      campo('voto.peso', 'Peso do voto', 'opcao', {
        opcoes: PESOS_VOTO.map((p) => ({ valor: p, rotulo: ROTULO_PESO[p] })),
      }),
      campo('voto.limiteProcuracoesPorProcurador', 'Procurações por pessoa', 'inteiro'),
      campo('voto.antecedenciaEditalDias', 'Antecedência do edital em dias', 'inteiro'),
      campo('voto.bloquearInadimplente', 'Bloquear o voto do inadimplente', 'sim_nao'),
    ],
  },
  {
    titulo: 'Acordos, IA e economia',
    campos: [
      campo('acordos.parcelasMaximas', 'Máximo de parcelas em acordos', 'inteiro'),
      campo(
        'economia.custoAdministradoraMensalCentavos',
        'Custo mensal da administradora antiga (R$)',
        'reais',
      ),
      campo('ia.limiteDiario', 'Usos da IA por dia', 'inteiro'),
      campo('ia.ligada', 'Ligar o assistente de IA', 'sim_nao'),
    ],
  },
];

const TODOS = SECOES.flatMap((s) => s.campos);

function ler(config: ConfiguracoesCondominio, caminho: string): unknown {
  return caminho
    .split('.')
    .reduce<unknown>((v, chave) => (v as Record<string, unknown>)[chave], config);
}

/** 1234 → "12,34" (centavos em reais e pontos-base em %), sem float. */
const duasCasas = (n: number) => formatarReais(n).replace('R$ ', '');

/** Valores em texto, como aparecem nos campos. */
export function paraTextos(config: ConfiguracoesCondominio): Record<string, string> {
  return Object.fromEntries(
    TODOS.map(({ caminho, tipo }) => {
      const v = ler(config, caminho);
      if (tipo === 'reais' || tipo === 'percentual') return [caminho, duasCasas(v as number)];
      if (tipo === 'dias') return [caminho, (v as number[]).join(', ')];
      return [caminho, String(v)];
    }),
  );
}

const inteiro = (t: string) => (/^-?\d{1,9}$/.test(t.trim()) ? Number(t) : null);

function converter(tipo: Tipo, texto: string): unknown {
  switch (tipo) {
    case 'inteiro':
      return inteiro(texto);
    case 'reais':
    case 'percentual':
      return lerReais(texto);
    case 'sim_nao':
      return texto === 'true';
    case 'dias': {
      const dias = texto.trim() ? texto.split(',').map(inteiro) : [];
      return dias.includes(null) ? null : dias;
    }
    case 'opcao':
      return texto;
  }
}

/** Só o que mudou vai para a API, para não desfazer a mudança de outra pessoa. */
export function mudancas(
  antes: Record<string, string>,
  depois: Record<string, string>,
): { configuracoes: Record<string, unknown>; campos: Record<string, string> } {
  const configuracoes: Record<string, unknown> = {};
  const campos: Record<string, string> = {};
  for (const { caminho, tipo } of TODOS) {
    const texto = depois[caminho] ?? '';
    if (texto === antes[caminho]) continue;
    const valor = converter(tipo, texto);
    if (valor === null) {
      campos[caminho] = 'Valor inválido.';
      continue;
    }
    const [secao, chave] = caminho.split('.') as [string, string | undefined];
    if (!chave) configuracoes[secao] = valor;
    else configuracoes[secao] = { ...(configuracoes[secao] as object), [chave]: valor };
  }
  return { configuracoes, campos };
}
