/**
 * shortcut: só o alerta de backup (tarefa A14) ainda usa isto; ele vai para
 * `@kondify/shared/emails/plataforma`. Apagar quando ele migrar. Sem HTML próprio: usa `montarEmail`.
 */
import { montarEmail } from '@kondify/shared/emails';

export function emailNotificacao(d: {
  para: string;
  nome: string;
  titulo: string;
  corpo: string;
  appUrl: string;
}) {
  const m = montarEmail({
    appUrl: d.appUrl,
    assunto: d.titulo,
    resumo: d.titulo,
    titulo: d.titulo,
    nome: d.nome,
    blocos: [{ tipo: 'texto', texto: d.corpo }],
    botao: { rotulo: 'Abrir o Kondify', url: `${new URL(d.appUrl).origin}/inicio` },
  });
  return { para: d.para, ...m };
}
