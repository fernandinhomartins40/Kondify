/**
 * @kondify/shared: domínio, regras puras (dinheiro, datas, feriados, documentos) e contratos.
 * Os contratos Zod das rotas ficam em '@kondify/shared/api'.
 */
export * from './dominio.js';
export * from './papeis.js';
export * from './dinheiro.js';
export * from './datas.js';
export * from './feriados/index.js';
export * from './documentos/index.js';
export * from './financeiro/index.js';
export * from './quorum/index.js';
