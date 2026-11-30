/** Handlers do financeiro (Onda 2, A6; PRD §7), divididos em `financeiro/`. */
import type { Handlers } from '../http/registrar.js';
import { handlersCadastros } from './financeiro/cadastros.js';
import { handlersCompetencias } from './financeiro/competencias.js';
import { handlersLancamentos } from './financeiro/lancamentos.js';

export const handlersFinanceiro: Handlers = {
  ...handlersCadastros,
  ...handlersCompetencias,
  ...handlersLancamentos,
};
