/**
 * E-mails da conta (PRD §5.1, §6.4, §13.1): cadastro, senha, 2FA, convites e exclusão. Os avisos de
 * segurança são sempre enviados, sem depender das preferências de notificação.
 */
import type { PapelCondominio } from '../dominio.js';
import { formatarDia, type Dia } from '../datas.js';
import { dataHoraEmail, montarEmail, type EmailMontado } from './index.js';

const MOTIVO_SEGURANCA =
  'Este é um aviso de segurança da sua conta no Kondify. Ele é enviado sempre, mesmo com as notificações desligadas.';
const NAO_FOI_VOCE =
  'Se não foi você, peça agora um link para criar uma nova senha em "Esqueci minha senha" e avise o síndico do seu condomínio.';

interface Pessoa {
  appUrl: string;
  nome: string;
}

/** Aviso de segurança de uma mudança feita na conta. */
function avisoSeguranca(
  d: Pessoa & { quando: Date },
  t: { assunto: string; resumo: string; titulo: string; texto: string },
): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    ...t,
    nome: d.nome,
    blocos: [
      { tipo: 'texto', texto: t.texto },
      { tipo: 'texto', texto: `Quando: ${dataHoraEmail(d.quando)} (horário de Brasília).` },
      { tipo: 'aviso', tom: 'alerta', texto: NAO_FOI_VOCE },
    ],
    botao: { rotulo: 'Proteger minha conta', url: `${d.appUrl}/recuperar` },
    motivo: MOTIVO_SEGURANCA,
  });
}

export function emailRecuperacao(d: Pessoa & { link: string }): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: 'Crie uma nova senha no Kondify',
    resumo: 'Use o link em até 1 hora para criar uma nova senha.',
    titulo: 'Crie uma nova senha',
    nome: d.nome,
    blocos: [
      {
        tipo: 'texto',
        texto:
          'Recebemos um pedido para criar uma nova senha para a sua conta.\nO link vale por 1 hora e só pode ser usado uma vez.',
      },
    ],
    botao: { rotulo: 'Criar nova senha', url: d.link },
    nota: 'Se você não fez este pedido, ignore este e-mail: a sua senha continua a mesma.',
    motivo: MOTIVO_SEGURANCA,
  });
}

/** Sem o nome digitado: quem cadastra pode não ser o dono do e-mail. */
export function emailCadastro(d: { appUrl: string; link: string }): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: 'Confirme seu e-mail no Kondify',
    resumo: 'Crie sua senha em até 24 horas para ativar a conta.',
    titulo: 'Confirme seu e-mail',
    blocos: [
      {
        tipo: 'texto',
        texto:
          'Recebemos um pedido de cadastro no Kondify com este e-mail.\nPara confirmar o endereço e ativar a conta, crie sua senha pelo botão abaixo. O link vale por 24 horas e só pode ser usado uma vez.',
      },
      {
        tipo: 'aviso',
        tom: 'info',
        texto:
          'Ao criar a senha, você confirma que aceita os termos de uso e a política de privacidade.',
      },
    ],
    botao: { rotulo: 'Criar minha senha', url: d.link },
    nota: 'Se você não fez este cadastro, ignore este e-mail. Sem a senha, ninguém entra na conta.',
    motivo:
      'Você recebeu este e-mail porque alguém pediu um cadastro no Kondify com este endereço.',
  });
}

/** Pedido de cadastro para um e-mail que já tem conta. Nada muda na conta. */
export function emailCadastroExistente(d: { appUrl: string }): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: 'Pedido de cadastro no Kondify',
    resumo: 'Este e-mail já tem uma conta no Kondify.',
    titulo: 'Você já tem uma conta',
    blocos: [
      {
        tipo: 'texto',
        texto:
          'Recebemos um pedido de cadastro com este e-mail, mas ele já tem uma conta no Kondify. Nada foi alterado.\nSe você esqueceu a senha ou ainda não criou uma, peça um link para criar uma nova.',
      },
    ],
    botao: { rotulo: 'Criar nova senha', url: `${d.appUrl}/recuperar` },
    nota: 'Se você não fez este pedido, ignore este e-mail.',
    motivo: MOTIVO_SEGURANCA,
  });
}

export function emailSenhaAlterada(d: Pessoa & { quando: Date }): EmailMontado {
  return avisoSeguranca(d, {
    assunto: 'Sua senha do Kondify foi alterada',
    resumo: 'A senha da sua conta foi trocada e as outras sessões foram encerradas.',
    titulo: 'Sua senha foi alterada',
    texto: 'A senha da sua conta foi alterada. Por segurança, as outras sessões foram encerradas.',
  });
}

export function email2faAtivado(d: Pessoa & { quando: Date }): EmailMontado {
  return avisoSeguranca(d, {
    assunto: 'Verificação em duas etapas ativada',
    resumo: 'A partir de agora, o Kondify pede um código ao entrar.',
    titulo: 'Verificação em duas etapas ativada',
    texto:
      'A verificação em duas etapas foi ativada na sua conta. A partir de agora, além da senha, o Kondify pede o código do aplicativo autenticador.\nGuarde os códigos de recuperação em lugar seguro.',
  });
}

export function email2faDesativado(d: Pessoa & { quando: Date }): EmailMontado {
  return avisoSeguranca(d, {
    assunto: 'Verificação em duas etapas desativada',
    resumo: 'Sua conta voltou a pedir só a senha ao entrar.',
    titulo: 'Verificação em duas etapas desativada',
    texto:
      'A verificação em duas etapas foi desativada na sua conta. Agora o Kondify pede só a senha ao entrar, e os códigos de recuperação antigos deixaram de valer.',
  });
}

export function emailCodigosNovos(d: Pessoa & { quando: Date }): EmailMontado {
  return avisoSeguranca(d, {
    assunto: 'Novos códigos de recuperação',
    resumo: 'Os códigos de recuperação antigos deixaram de valer.',
    titulo: 'Novos códigos de recuperação',
    texto:
      'Foram gerados novos códigos de recuperação para a sua conta. Os códigos antigos deixaram de valer.',
  });
}

export function emailContaExcluida(d: Pessoa & { quando: Date }): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: 'Sua conta no Kondify foi excluída',
    resumo: 'Seus dados pessoais foram removidos da conta.',
    titulo: 'Sua conta foi excluída',
    nome: d.nome,
    blocos: [
      {
        tipo: 'texto',
        texto:
          'Como você pediu, sua conta no Kondify foi excluída. Seu nome, e-mail, telefone e CPF foram removidos, e você saiu de todos os condomínios.\nOs registros financeiros e de assembleias continuam com o condomínio, que é obrigado por lei a guardá-los.',
      },
      { tipo: 'texto', texto: `Quando: ${dataHoraEmail(d.quando)} (horário de Brasília).` },
      {
        tipo: 'aviso',
        tom: 'alerta',
        texto:
          'Se não foi você, fale com o síndico do seu condomínio. Este é o último e-mail que enviamos para este endereço.',
      },
    ],
    motivo: MOTIVO_SEGURANCA,
  });
}

/** O que cada papel faz no Kondify, em uma frase. */
const FAZ_NO_KONDIFY: Record<PapelCondominio, string> = {
  sindico: 'administrar o condomínio',
  subsindico: 'ajudar a administrar o condomínio como subsíndico',
  conselheiro: 'acompanhar as contas e aprovar despesas como conselheiro',
  administrativo: 'cuidar da rotina administrativa do condomínio',
  contador: 'acompanhar o financeiro e enviar documentos como contador',
  porteiro: 'registrar encomendas e visitantes na portaria',
  morador: 'ver suas cobranças, reservar áreas comuns, receber avisos e votar nas assembleias',
};

const COM_2FA: readonly PapelCondominio[] = [
  'sindico',
  'subsindico',
  'conselheiro',
  'administrativo',
  'contador',
];

export function emailConvite(
  d: Pessoa & { condominio: string; papel: PapelCondominio; link: string },
): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: `Convite do ${d.condominio} no Kondify`,
    resumo: 'Aceite o convite em até 7 dias.',
    titulo: 'Você recebeu um convite',
    nome: d.nome,
    blocos: [
      {
        tipo: 'texto',
        texto: `O condomínio ${d.condominio} convidou você para ${FAZ_NO_KONDIFY[d.papel]} no Kondify.\nPara aceitar, abra o convite e crie sua senha. Se você já tem conta, entre com a senha que já usa.`,
      },
      { tipo: 'dados', itens: [['Validade', '7 dias, uso único']] },
      ...(COM_2FA.includes(d.papel)
        ? [
            {
              tipo: 'aviso' as const,
              tom: 'info' as const,
              texto:
                'Para proteger os dados do condomínio, esta função pede a verificação em duas etapas. Tenha um aplicativo autenticador à mão.',
            },
          ]
        : []),
    ],
    botao: { rotulo: 'Aceitar convite', url: d.link },
    nota: 'Se você não conhece este condomínio, ignore este e-mail.',
    motivo: `Você recebeu este e-mail porque o condomínio ${d.condominio} informou este endereço ao convidar você.`,
  });
}

export function emailConviteCotacao(d: {
  appUrl: string;
  condominio: string;
  titulo: string;
  prazo: Dia;
  link: string;
  temConta: boolean;
}): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: `Pedido de cotação: ${d.titulo}`,
    resumo: `Envie sua proposta até ${formatarDia(d.prazo)}.`,
    titulo: 'Pedido de cotação',
    blocos: [
      {
        tipo: 'texto',
        texto: `O condomínio ${d.condominio} convidou você para enviar uma proposta no Kondify.`,
      },
      {
        tipo: 'dados',
        itens: [
          ['Cotação', d.titulo],
          ['Responder até', formatarDia(d.prazo)],
        ],
      },
      {
        tipo: 'texto',
        texto: d.temConta
          ? 'Entre com a sua conta de prestador para ver os detalhes e enviar a proposta.'
          : 'Crie seu acesso de prestador pelo botão abaixo para ver os detalhes e enviar a proposta. O link só pode ser usado uma vez.',
      },
    ],
    botao: { rotulo: d.temConta ? 'Ver a cotação' : 'Criar acesso e responder', url: d.link },
    nota: 'Se você não presta serviços a este condomínio, ignore este e-mail.',
    motivo: `Você recebeu este e-mail porque o condomínio ${d.condominio} informou este endereço ao pedir a cotação.`,
  });
}
