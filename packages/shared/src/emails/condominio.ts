/**
 * E-mail dos avisos do condomínio (PRD §12): cobrança, régua, comunicado, reserva, ocorrência,
 * multa, portaria, manutenção, assembleia, aprovação e cotação. O título e o texto vêm do servidor;
 * o botão leva a uma tela fixa da lista abaixo, nunca a uma URL vinda de usuário.
 */
import { montarEmail, type EmailMontado } from './index.js';

/** Telas para onde o botão de um aviso pode levar, com o rótulo do botão. */
export const DESTINOS_AVISO = {
  '/inicio': 'Abrir o Kondify',
  '/m/cobrancas': 'Ver minhas cobranças',
  '/m/transparencia': 'Ver a prestação de contas',
  '/m/comunicados': 'Ler o comunicado',
  '/m/reservas': 'Ver minhas reservas',
  '/m/ocorrencias': 'Ver minhas ocorrências',
  '/m/multas': 'Ver a notificação',
  '/m/encomendas': 'Ver minhas encomendas',
  '/m/visitantes': 'Ver meus visitantes',
  '/m/assembleias': 'Ver a assembleia',
  '/m/documentos': 'Ver os documentos',
  '/gestao/financeiro/contas-a-pagar': 'Ver as contas a pagar',
  '/gestao/financeiro/prestacao-de-contas': 'Ver a prestação de contas',
  '/gestao/reservas': 'Ver as reservas',
  '/gestao/ocorrencias': 'Ver as ocorrências',
  '/gestao/multas': 'Ver as notificações',
  '/gestao/manutencao': 'Ver a manutenção',
  '/gestao/contratos': 'Ver os contratos',
  '/gestao/assembleias': 'Ver a assembleia',
  '/gestao/cotacoes': 'Ver as cotações',
} as const;

export type CaminhoAviso = keyof typeof DESTINOS_AVISO;

export const ehCaminhoAviso = (v: unknown): v is CaminhoAviso =>
  typeof v === 'string' && Object.hasOwn(DESTINOS_AVISO, v);

export interface DadosAviso {
  appUrl: string;
  nome: string;
  condominio: string;
  titulo: string;
  /** Texto do e-mail; cada linha vira um parágrafo. */
  texto: string;
  /** Sem caminho (jobs antigos), o botão abre o Kondify. */
  caminho?: CaminhoAviso | undefined;
  /** Enviado mesmo com a preferência desligada (ex.: convocação de assembleia). */
  obrigatorio?: boolean | undefined;
}

export function emailAviso(d: DadosAviso): EmailMontado {
  const caminho = d.caminho ?? '/inicio';
  return montarEmail({
    appUrl: d.appUrl,
    assunto: `${d.titulo} | ${d.condominio}`,
    resumo: `Novo aviso do ${d.condominio} no Kondify.`,
    titulo: d.titulo,
    nome: d.nome,
    blocos: [{ tipo: 'texto', texto: d.texto }],
    botao: { rotulo: DESTINOS_AVISO[caminho], url: `${d.appUrl}${caminho}` },
    motivo: d.obrigatorio
      ? `Você recebeu este e-mail porque participa do condomínio ${d.condominio} no Kondify. Esta mensagem é enviada mesmo com as notificações desligadas.`
      : `Você recebeu este aviso porque participa do condomínio ${d.condominio} no Kondify. Para escolher quais avisos recebe e por onde, abra Perfil > Notificações, na área do morador.`,
  });
}
