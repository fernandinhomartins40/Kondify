/** Fábrica de provedores por id (PRD §8.2). */
import { criarProvedorCnab240, criarProvedorCnab400 } from './adaptadores/cnab.js';
import { criarProvedorCondoconta } from './adaptadores/condoconta.js';
import { criarProvedorCora } from './adaptadores/cora.js';
import { criarProvedorEfi } from './adaptadores/efi.js';
import { criarProvedorPjbank } from './adaptadores/pjbank.js';
import { criarProvedorSicredi } from './adaptadores/sicredi.js';
import { criarProvedorSimulado, type OpcoesSimulado } from './adaptadores/simulado.js';
import type { Transporte } from './http.js';
import type { IdProvedorBancario, ProvedorBancario } from './tipos.js';

export interface OpcoesProvedor {
  transporte?: Transporte;
  simulado?: OpcoesSimulado;
}

export function criarProvedor(
  id: IdProvedorBancario,
  opcoes: OpcoesProvedor = {},
): ProvedorBancario {
  const http = opcoes.transporte ? { transporte: opcoes.transporte } : {};
  switch (id) {
    case 'simulado':
      return criarProvedorSimulado(opcoes.simulado);
    case 'sicredi':
      return criarProvedorSicredi(http);
    case 'pjbank':
      return criarProvedorPjbank(http);
    case 'condoconta':
      return criarProvedorCondoconta();
    case 'cora':
      return criarProvedorCora(http);
    case 'efi':
      return criarProvedorEfi(http);
    case 'cnab240':
      return criarProvedorCnab240();
    case 'cnab400':
      return criarProvedorCnab400();
  }
}
