/**
 * @kondify/bancos: conector bancário (PRD §8). Adaptadores puros, HTTP com allowlist e timeout,
 * CNAB 240/400 e parser OFX. Quem persiste, cifra credenciais e enfileira eventos é a API/worker.
 */
export * from './tipos.js';
export * from './registro.js';
export {
  criarClienteHttp,
  montarUrl,
  validarUrl,
  transporteUndici,
  TIMEOUT_MS,
  type ClienteHttp,
  type OpcoesAdaptadorHttp,
  type RequisicaoHttp,
  type RespostaHttp,
  type Transporte,
} from './http.js';
export { CAMPO_TOKEN_WEBHOOK, PARAMETRO_TOKEN_WEBHOOK } from './comum.js';
export { compararConstante, hmacSha256Hex } from './util/seguranca.js';
export {
  criarProvedorSimulado,
  estadoEmMemoria,
  nossoNumeroSimulado,
  CABECALHO_ASSINATURA_SIMULADO,
  type EstadoSimulado,
  type OpcoesSimulado,
  type PagamentoSimulado,
  type ProvedorSimulado,
  type RegistroSimulado,
} from './adaptadores/simulado.js';
export { criarProvedorSicredi, HOSTS_SICREDI } from './adaptadores/sicredi.js';
export { criarProvedorPjbank, HOSTS_PJBANK } from './adaptadores/pjbank.js';
export { criarProvedorCondoconta, HOSTS_CONDOCONTA } from './adaptadores/condoconta.js';
export { criarProvedorCora, HOSTS_CORA } from './adaptadores/cora.js';
export { criarProvedorEfi, HOSTS_EFI, type ProvedorEfi } from './adaptadores/efi.js';
export { criarProvedorCnab240, criarProvedorCnab400 } from './adaptadores/cnab.js';
export { gerarRemessa240, lerRetorno240 } from './cnab/cnab240.js';
export { gerarRemessa400, lerRetorno400, dvNossoNumeroBradesco } from './cnab/cnab400.js';
export { LAYOUTS, type LayoutBanco } from './cnab/layouts.js';
export { lerOfx, LIMITE_OFX_BYTES, type ExtratoOfx, type TransacaoOfx } from './ofx.js';
export { linhaDigitavel, montarCodigoBarras, pixCopiaECola } from './util/boleto.js';
