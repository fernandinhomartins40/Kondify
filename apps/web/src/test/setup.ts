import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { definirCondominioAtivo, marcarAssinaturaVencida } from '../api/estado';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  definirCondominioAtivo(null);
  marcarAssinaturaVencida(false);
  try {
    window.localStorage.clear();
  } catch {
    /* sem armazenamento */
  }
});
