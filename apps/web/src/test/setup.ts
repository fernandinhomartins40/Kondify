import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { definirCondominioAtivo, marcarAssinaturaVencida } from '../api/estado';

// findBy*/waitFor esperam 1 s por padrão: pouco no CI com a suíte inteira e imports sob demanda.
configure({ asyncUtilTimeout: 5000 });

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
