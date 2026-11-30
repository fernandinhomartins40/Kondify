/** Handlers do financeiro (Onda 2, A6; PRD §7), divididos em `financeiro/`. */
import type { Handlers } from '../http/registrar.js';
import { handlersCadastros } from './financeiro/cadastros.js';
import { handlersCobrancas } from './financeiro/cobrancas.js';
import { handlersCompetencias } from './financeiro/competencias.js';
import { handlersInadimplencia } from './financeiro/inadimplencia.js';
import { handlersLancamentos } from './financeiro/lancamentos.js';
import { handlersMorador } from './financeiro/morador.js';
import { handlersRateios } from './financeiro/rateios.js';

export { verificadorAnexoPublico } from './financeiro/morador.js';

export const handlersFinanceiro: Handlers = {
  ...handlersCadastros,
  ...handlersCobrancas,
  ...handlersCompetencias,
  ...handlersInadimplencia,
  ...handlersLancamentos,
  ...handlersMorador,
  ...handlersRateios,
};
