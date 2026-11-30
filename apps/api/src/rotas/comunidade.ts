/** Handlers da comunidade e da operação (Onda 2, A9; PRD §10.1 a §10.7), em `comunidade/`. */
import type { Handlers } from '../http/registrar.js';
import { handlersComunicados } from './comunidade/comunicados.js';
import { handlersDocumentos } from './comunidade/documentos.js';
import { handlersManutencao } from './comunidade/manutencao.js';
import { handlersMultas } from './comunidade/multas.js';
import { handlersOcorrencias } from './comunidade/ocorrencias.js';
import { handlersPortaria } from './comunidade/portaria.js';
import { handlersReservas } from './comunidade/reservas.js';

export const handlersComunidade: Handlers = {
  ...handlersComunicados,
  ...handlersDocumentos,
  ...handlersManutencao,
  ...handlersMultas,
  ...handlersOcorrencias,
  ...handlersPortaria,
  ...handlersReservas,
};
