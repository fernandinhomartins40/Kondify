/** O `saxen` não publica tipos: só o que a leitura de XLSX usa. */
declare module 'saxen' {
  type Decodificar = (texto: string) => string;

  export class Parser {
    on(
      evento: 'openTag',
      fn: (
        nome: string,
        atributos: () => Record<string, unknown>,
        decodificar: Decodificar,
      ) => void,
    ): this;
    on(evento: 'closeTag' | 'cdata', fn: (valor: string) => void): this;
    on(evento: 'text', fn: (valor: string, decodificar: Decodificar) => void): this;
    on(evento: 'error', fn: (erro: Error) => void): this;
    parse(xml: string): void;
  }
}
