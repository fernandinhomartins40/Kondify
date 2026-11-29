/** Erro HTTP com o corpo padrão `{ erro, codigo?, campos? }` (mensagens em português). */
import { CODIGOS_ERRO, erroApi, type CodigoErro, type ErroApi } from '@kondify/shared/api';

export class ErroHttp extends Error {
  readonly status: number;
  constructor(
    readonly codigo: CodigoErro,
    mensagem?: string,
    readonly campos?: Record<string, string>,
  ) {
    super(mensagem ?? codigo);
    this.status = CODIGOS_ERRO[codigo];
  }
  corpo(): ErroApi {
    return erroApi(
      this.codigo,
      this.message === this.codigo ? undefined : this.message,
      this.campos,
    );
  }
}

export const falha = (codigo: CodigoErro, mensagem?: string, campos?: Record<string, string>) =>
  new ErroHttp(codigo, mensagem, campos);
