/**
 * Catálogo de todos os e-mails com dados FICTÍCIOS, para a prévia no /super e para os testes.
 * Cada exemplo é uma função: nada é montado ao carregar o módulo.
 */
import type { EmailMontado } from './index.js';
import {
  email2faAtivado,
  email2faDesativado,
  emailCadastro,
  emailCadastroExistente,
  emailCodigosNovos,
  emailContaExcluida,
  emailConvite,
  emailConviteCotacao,
  emailRecuperacao,
  emailSenhaAlterada,
} from './contas.js';
import { emailCodigoAssinatura } from './assembleia.js';
import { emailAviso, type DadosAviso } from './condominio.js';

const APP = 'https://www.kondify.com.br';
const NOME = 'Ana Souza';
const CONDOMINIO = 'Residencial Jardim das Flores';
const QUANDO = new Date('2026-12-01T17:30:00Z');
const TOKEN = 'exemplo-0000000000000000000000000000000000';

export interface ExemploEmail {
  grupo: 'Conta' | 'Condomínio' | 'Assembleia';
  descricao: string;
  montar: () => EmailMontado;
}

const aviso = (d: Omit<DadosAviso, 'appUrl' | 'nome' | 'condominio'>) => () =>
  emailAviso({ appUrl: APP, nome: NOME, condominio: CONDOMINIO, ...d });

export const EXEMPLOS_EMAIL = {
  recuperacao: {
    grupo: 'Conta',
    descricao: 'Recuperação de senha',
    montar: () => emailRecuperacao({ appUrl: APP, nome: NOME, link: `${APP}/recuperar/${TOKEN}` }),
  },
  cadastro: {
    grupo: 'Conta',
    descricao: 'Confirmação de e-mail no cadastro',
    montar: () => emailCadastro({ appUrl: APP, link: `${APP}/cadastro/${TOKEN}` }),
  },
  cadastroExistente: {
    grupo: 'Conta',
    descricao: 'Cadastro pedido com e-mail que já tem conta',
    montar: () => emailCadastroExistente({ appUrl: APP }),
  },
  senhaAlterada: {
    grupo: 'Conta',
    descricao: 'Senha alterada',
    montar: () => emailSenhaAlterada({ appUrl: APP, nome: NOME, quando: QUANDO }),
  },
  doisFatoresAtivado: {
    grupo: 'Conta',
    descricao: 'Verificação em duas etapas ativada',
    montar: () => email2faAtivado({ appUrl: APP, nome: NOME, quando: QUANDO }),
  },
  doisFatoresDesativado: {
    grupo: 'Conta',
    descricao: 'Verificação em duas etapas desativada',
    montar: () => email2faDesativado({ appUrl: APP, nome: NOME, quando: QUANDO }),
  },
  codigosNovos: {
    grupo: 'Conta',
    descricao: 'Novos códigos de recuperação',
    montar: () => emailCodigosNovos({ appUrl: APP, nome: NOME, quando: QUANDO }),
  },
  contaExcluida: {
    grupo: 'Conta',
    descricao: 'Conta excluída',
    montar: () => emailContaExcluida({ appUrl: APP, nome: NOME, quando: QUANDO }),
  },
  conviteMorador: {
    grupo: 'Conta',
    descricao: 'Convite de morador',
    montar: () =>
      emailConvite({
        appUrl: APP,
        nome: NOME,
        condominio: CONDOMINIO,
        papel: 'morador',
        link: `${APP}/convite/${TOKEN}`,
      }),
  },
  conviteGestao: {
    grupo: 'Conta',
    descricao: 'Convite da gestão (conselheiro)',
    montar: () =>
      emailConvite({
        appUrl: APP,
        nome: NOME,
        condominio: CONDOMINIO,
        papel: 'conselheiro',
        link: `${APP}/convite/${TOKEN}`,
      }),
  },
  convitePrestador: {
    grupo: 'Conta',
    descricao: 'Convite de prestador para cotação',
    montar: () =>
      emailConviteCotacao({
        appUrl: APP,
        condominio: CONDOMINIO,
        titulo: 'Pintura da fachada',
        prazo: '2026-12-15',
        link: `${APP}/prestador/convite/${TOKEN}`,
        temConta: false,
      }),
  },
  convitePrestadorComConta: {
    grupo: 'Conta',
    descricao: 'Convite para cotação (prestador que já tem conta)',
    montar: () =>
      emailConviteCotacao({
        appUrl: APP,
        condominio: CONDOMINIO,
        titulo: 'Pintura da fachada',
        prazo: '2026-12-15',
        link: `${APP}/p`,
        temConta: true,
      }),
  },
  codigoAssinatura: {
    grupo: 'Assembleia',
    descricao: 'Código de assinatura',
    montar: () =>
      emailCodigoAssinatura({
        appUrl: APP,
        nome: NOME,
        documento: 'Ata da AGO: prestação de contas de 2026',
        codigo: '482913',
      }),
  },
  cobranca: {
    grupo: 'Condomínio',
    descricao: 'Cobrança disponível',
    montar: aviso({
      titulo: 'Nova cobrança disponível',
      texto:
        'A cobrança de 12/2026 da unidade A-101 está disponível.\nValor: R$ 650,00. Vencimento: 10/12/2026.\nO Pix e o boleto estão no Kondify.',
      caminho: '/m/cobrancas',
    }),
  },
  regua: {
    grupo: 'Condomínio',
    descricao: 'Régua de cobrança (atraso)',
    montar: aviso({
      titulo: 'Aviso do condomínio',
      texto:
        'A cobrança de 11/2026 da unidade A-101 venceu em 10/11/2026 e ainda não consta como paga.\nValor atualizado: R$ 672,15.\nSe você já pagou, desconsidere este aviso.',
      caminho: '/m/cobrancas',
    }),
  },
  pagamento: {
    grupo: 'Condomínio',
    descricao: 'Pagamento confirmado',
    montar: aviso({
      titulo: 'Pagamento confirmado',
      texto:
        'Recebemos o pagamento da cobrança de 12/2026 da unidade A-101: R$ 650,00, em 08/12/2026.',
      caminho: '/m/cobrancas',
    }),
  },
  acordo: {
    grupo: 'Condomínio',
    descricao: 'Acordo criado',
    montar: aviso({
      titulo: 'Acordo registrado',
      texto:
        'O condomínio registrou um acordo para a unidade A-101: entrada e 5 parcelas, no total de R$ 3.240,00.\nAs cobranças do acordo já estão no Kondify.',
      caminho: '/m/cobrancas',
    }),
  },
  contaAprovar: {
    grupo: 'Condomínio',
    descricao: 'Conta a pagar aguardando aprovação',
    montar: aviso({
      titulo: 'Despesa aguardando sua aprovação',
      texto:
        'Uma conta a pagar precisa da aprovação do conselho.\nFornecedor: Elevadores Alfa. Valor: R$ 2.480,00. Vencimento: 20/12/2026.',
      caminho: '/gestao/financeiro/contas-a-pagar',
    }),
  },
  contaDecidida: {
    grupo: 'Condomínio',
    descricao: 'Decisão sobre conta a pagar',
    montar: aviso({
      titulo: 'Despesa aprovada',
      texto: 'A conta a pagar de Elevadores Alfa (R$ 2.480,00) foi aprovada e pode ser paga.',
      caminho: '/gestao/financeiro/contas-a-pagar',
    }),
  },
  prestacao: {
    grupo: 'Condomínio',
    descricao: 'Prestação de contas',
    montar: aviso({
      titulo: 'Prestação de contas publicada',
      texto: 'A prestação de contas de 11/2026 foi aprovada pelo conselho e já está publicada.',
      caminho: '/m/transparencia',
    }),
  },
  comunicado: {
    grupo: 'Condomínio',
    descricao: 'Comunicado',
    montar: aviso({
      titulo: 'Novo comunicado do condomínio',
      texto: 'Manutenção da caixa d’água no sábado\nA água será desligada das 8h às 12h.',
      caminho: '/m/comunicados',
    }),
  },
  reserva: {
    grupo: 'Condomínio',
    descricao: 'Reserva aprovada',
    montar: aviso({
      titulo: 'Reserva aprovada',
      texto: 'Sua reserva de Salão de festas para 20/12/2026, das 14:00 às 22:00, foi aprovada.',
      caminho: '/m/reservas',
    }),
  },
  ocorrencia: {
    grupo: 'Condomínio',
    descricao: 'Resposta em ocorrência',
    montar: aviso({
      titulo: 'Nova resposta em uma ocorrência',
      texto: 'A ocorrência "Lâmpada queimada na garagem" recebeu uma resposta.',
      caminho: '/m/ocorrencias',
    }),
  },
  multa: {
    grupo: 'Condomínio',
    descricao: 'Multa ou advertência',
    montar: aviso({
      titulo: 'Notificação do condomínio',
      texto:
        'A unidade A-101 recebeu uma advertência com base no regimento interno, art. 12.\nVocê pode apresentar defesa até 10/12/2026.',
      caminho: '/m/multas',
    }),
  },
  encomenda: {
    grupo: 'Condomínio',
    descricao: 'Encomenda na portaria',
    montar: aviso({
      titulo: 'Chegou uma encomenda',
      texto: 'Chegou uma encomenda para a unidade A-101 (Correios). Retire na portaria.',
      caminho: '/m/encomendas',
    }),
  },
  visitante: {
    grupo: 'Condomínio',
    descricao: 'Visitante chegou',
    montar: aviso({
      titulo: 'Seu visitante chegou',
      texto: 'A portaria registrou a entrada de Carlos Lima em 01/12/2026 às 14:30.',
      caminho: '/m/visitantes',
    }),
  },
  manutencao: {
    grupo: 'Condomínio',
    descricao: 'Manutenção a vencer',
    montar: aviso({
      titulo: 'Manutenção perto do vencimento',
      texto: 'Limpeza da caixa d’água vence em 15/12/2026 (faltam 15 dias).',
      caminho: '/gestao/manutencao',
    }),
  },
  convocacao: {
    grupo: 'Assembleia',
    descricao: 'Convocação (edital)',
    montar: aviso({
      titulo: 'Convocação de assembleia',
      texto:
        'Prestação de contas de 2026 (AGO)\nInício: 15/12/2026 às 19:00, modalidade virtual.\nO edital completo, com o link de acesso, está no Kondify. Pauta:\n1. Aprovação das contas\n2. Previsão orçamentária de 2027',
      caminho: '/m/assembleias',
      obrigatorio: true,
    }),
  },
  ata: {
    grupo: 'Assembleia',
    descricao: 'Ata para assinar',
    montar: aviso({
      titulo: 'Ata para assinar',
      texto: 'A ata da assembleia "Prestação de contas de 2026" está pronta para a sua assinatura.',
      caminho: '/m/assembleias',
    }),
  },
  cotacao: {
    grupo: 'Condomínio',
    descricao: 'Proposta recebida em cotação',
    montar: aviso({
      titulo: 'Nova proposta em cotação',
      texto: 'A cotação "Pintura da fachada" recebeu uma proposta.',
      caminho: '/gestao/cotacoes',
    }),
  },
} satisfies Record<string, ExemploEmail>;
