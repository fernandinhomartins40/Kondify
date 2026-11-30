/** Envio e download de arquivos (o `chamar` só trata JSON). A API decide quem pode. */
import {
  HEADER_CONDOMINIO,
  HEADER_CSRF,
  ROTAS,
  VALOR_HEADER_CSRF,
  type NomeRota,
} from '@kondify/shared/api';
import { ErroApi, MENSAGEM_SEM_CONEXAO, urlDaRota } from '../../api/cliente';
import { condominioAtivo } from '../../api/estado';

async function pedir(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = {
    ...(init.headers as Record<string, string> | undefined),
    [HEADER_CONDOMINIO]: condominioAtivo() ?? '',
  };
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, credentials: 'include' });
  } catch {
    throw new ErroApi(MENSAGEM_SEM_CONEXAO, 0, 'sem_conexao');
  }
  if (res.ok) return res;
  const corpo = (await res.json().catch(() => null)) as { erro?: unknown; codigo?: unknown } | null;
  throw new ErroApi(
    typeof corpo?.erro === 'string' ? corpo.erro : 'Não foi possível concluir. Tente de novo.',
    res.status,
    typeof corpo?.codigo === 'string' ? corpo.codigo : undefined,
  );
}

/** Envia o arquivo e devolve o id para usar nas outras rotas. */
export async function enviarArquivo(arquivo: File): Promise<string> {
  const corpo = new FormData();
  corpo.append('arquivo', arquivo);
  const res = await pedir(urlDaRota('arquivoEnviar'), {
    method: 'POST',
    body: corpo,
    headers: { [HEADER_CSRF]: VALOR_HEADER_CSRF },
  });
  return ROTAS.arquivoEnviar.resposta.parse(await res.json()).id;
}

/** Baixa um arquivo autorizado. Um link comum não serve: a rota exige o cabeçalho do condomínio. */
export async function baixarArquivo(
  rota: NomeRota,
  params: Record<string, string>,
  nome: string,
  query = '',
): Promise<void> {
  const res = await pedir(urlDaRota(rota, params) + query);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
