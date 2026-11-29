// Condições de resolução usadas pelo Vite/Vitest para que os pacotes do monorepo
// importem o código-fonte TypeScript de @kondify/* (condição "@kondify/source") sem build.
// Repetimos os padrões do Vite 6+, porque definir `conditions` substitui os padrões.
export const condicoesCliente = ['@kondify/source', 'module', 'browser', 'development|production'];
export const condicoesServidor = ['@kondify/source', 'module', 'node', 'development|production'];

export const resolveKondifyNode = {
  resolve: { conditions: condicoesServidor },
  ssr: { resolve: { conditions: condicoesServidor, externalConditions: ['@kondify/source'] } },
};
