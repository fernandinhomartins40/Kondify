/** E-mails da assinatura eletrônica (PRD §9.5). Os avisos da assembleia usam `emailAviso`. */
import { montarEmail, type EmailMontado } from './index.js';

export function emailCodigoAssinatura(d: {
  appUrl: string;
  nome: string;
  documento: string;
  codigo: string;
}): EmailMontado {
  return montarEmail({
    appUrl: d.appUrl,
    assunto: 'Seu código de assinatura do Kondify',
    resumo: 'O código vale por 10 minutos.',
    titulo: 'Código de assinatura',
    nome: d.nome,
    blocos: [
      { tipo: 'texto', texto: 'Use este código para assinar o documento:' },
      { tipo: 'dados', itens: [['Documento', d.documento]] },
      { tipo: 'codigo', codigo: d.codigo },
      {
        tipo: 'aviso',
        tom: 'alerta',
        texto:
          'O código vale por 10 minutos e só pode ser usado uma vez. Não passe este código para ninguém, nem para o síndico.',
      },
    ],
    nota: 'Se você não pediu este código, ignore este e-mail e troque sua senha.',
    motivo:
      'Você recebeu este e-mail porque pediu um código para assinar um documento no Kondify. Ele é enviado sempre, mesmo com as notificações desligadas.',
  });
}
