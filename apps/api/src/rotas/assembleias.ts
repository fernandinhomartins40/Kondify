/** Handlers do módulo assembleias (Onda 2, A8). Cada chave é um nome de rota de ROTAS. */
import type { Handlers } from '../http/registrar.js';
import { handlersAssinatura } from './assembleias/assinatura.js';
import { handlersAta } from './assembleias/ata.js';
import { handlersEdital } from './assembleias/edital.js';
export { verificadorAnexoAssembleia } from './assembleias/edital.js';
import { handlersEventos } from './assembleias/eventos.js';
import { handlersProcuracoes } from './assembleias/procuracoes.js';
import { handlersSessao } from './assembleias/sessao.js';
import { handlersVotacao } from './assembleias/votacao.js';

export const handlersAssembleias: Handlers = {
  ...handlersEdital,
  ...handlersSessao,
  ...handlersProcuracoes,
  ...handlersVotacao,
  ...handlersEventos,
  ...handlersAta,
  ...handlersAssinatura,
};
