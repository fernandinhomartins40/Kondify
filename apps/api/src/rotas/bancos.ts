/** Handlers do módulo bancos (PRD §8). Cada chave é um nome de rota de ROTAS (@kondify/shared/api). */
import type { Handlers } from '../http/registrar.js';
import { handlersCnab } from './bancos/cnab.js';
import { handlersConexoes } from './bancos/conexoes.js';
import { handlersWebhook } from './bancos/webhook.js';

export const handlersBancos: Handlers = {
  ...handlersConexoes,
  ...handlersWebhook,
  ...handlersCnab,
};
