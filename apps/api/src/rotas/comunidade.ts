/** Handlers da comunidade e da operação (Onda 2, A9; PRD §10.1 a §10.7), em `comunidade/`. */
import type { Handlers } from '../http/registrar.js';
import { handlersDocumentos } from './comunidade/documentos.js';

export const handlersComunidade: Handlers = {
  ...handlersDocumentos,
};
