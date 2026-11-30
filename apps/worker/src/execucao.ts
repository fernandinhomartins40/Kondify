/** Execuções em andamento, para o desligamento esperar o que já começou (SIGTERM do deploy). */
export function criarExecucao() {
  const emAndamento = new Set<Promise<unknown>>();
  let ativa = true;
  return {
    continuar: () => ativa,
    /** Roda `fn`, ou nada se o worker já está desligando. */
    async rodar(fn: () => Promise<unknown>): Promise<void> {
      if (!ativa) return;
      const p = fn();
      emAndamento.add(p);
      try {
        await p;
      } finally {
        emAndamento.delete(p);
      }
    },
    /** Para de aceitar trabalho e espera o atual por até `limiteMs` (depois, o lease recupera). */
    async encerrar(limiteMs: number): Promise<void> {
      ativa = false;
      let relogio: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.allSettled(emAndamento),
        new Promise((r) => (relogio = setTimeout(r, limiteMs))),
      ]);
      clearTimeout(relogio);
    },
  };
}
