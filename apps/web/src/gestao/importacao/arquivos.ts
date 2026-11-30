/** Envio e download de arquivos (multipart e CSV): o cliente `chamar` só trata JSON. */
import {
  ErroApi as ErroDaApi,
  HEADER_CONDOMINIO,
  HEADER_CSRF,
  MENSAGENS_ERRO,
  ROTAS,
  VALOR_HEADER_CSRF,
} from '@kondify/shared/api';
import { ErroApi, MENSAGEM_SEM_CONEXAO, urlDaRota } from '../../api/cliente';
import { condominioAtivo } from '../../api/estado';
import type { RespostaDe } from '../../api/tipos';

async function buscar(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      credentials: 'include',
      headers: { ...init.headers, [HEADER_CONDOMINIO]: condominioAtivo() ?? '' },
    });
  } catch {
    throw new ErroApi(MENSAGEM_SEM_CONEXAO, 0, 'sem_conexao');
  }
  if (res.ok) return res;
  const r = ErroDaApi.safeParse(await res.json().catch(() => null));
  if (!r.success) throw new ErroApi(MENSAGENS_ERRO.interno, res.status, 'interno');
  throw new ErroApi(r.data.erro, res.status, r.data.codigo, r.data.campos);
}

export async function enviarArquivo(arquivo: File): Promise<RespostaDe<'arquivoEnviar'>> {
  const corpo = new FormData();
  corpo.append('arquivo', arquivo);
  const res = await buscar(urlDaRota('arquivoEnviar'), {
    method: 'POST',
    headers: { [HEADER_CSRF]: VALOR_HEADER_CSRF },
    body: corpo,
  });
  const r = ROTAS.arquivoEnviar.resposta.safeParse(await res.json().catch(() => null));
  if (!r.success) throw new ErroApi(MENSAGENS_ERRO.interno, res.status, 'resposta_invalida');
  return r.data;
}

export async function baixarModelo(tipo: string): Promise<void> {
  const res = await buscar(urlDaRota('importacaoModelo', { tipo }), {});
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `modelo-${tipo}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
