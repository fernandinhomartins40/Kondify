/** Log JSON de uma linha (o Docker guarda com json-file, rotação 10m×3). */
export interface Log {
  info(dados: Record<string, unknown>, msg: string): void;
  warn(dados: Record<string, unknown>, msg: string): void;
  error(dados: Record<string, unknown>, msg: string): void;
}

function escrever(nivel: string, dados: Record<string, unknown>, msg: string) {
  const linha = JSON.stringify({ nivel, hora: new Date().toISOString(), msg, ...dados });
  if (nivel === 'error') console.error(linha);
  else console.info(linha);
}

export const logConsole: Log = {
  info: (d, m) => escrever('info', d, m),
  warn: (d, m) => escrever('warn', d, m),
  error: (d, m) => escrever('error', d, m),
};
