/**
 * Envio para fora (e-mail, push, WhatsApp): classifica a falha e evita envio duplicado.
 * Nenhuma mensagem de erro daqui leva o texto do provedor, que pode citar o destinatário.
 */
import { ErroJob, type ContextoJob, type JobFila } from './fila.js';

export class ErroEnvio extends Error {
  constructor(
    message: string,
    /** Vale tentar de novo. */
    readonly temporaria: boolean,
    /** O provedor pode ter aceitado a mensagem. */
    readonly incerto: boolean,
  ) {
    super(message);
    this.name = 'ErroEnvio';
  }
}

/** Recusa da própria mensagem. O resto (chave, limite, domínio, serviço) pode se resolver. */
const RECUSA_DA_MENSAGEM = [400, 413, 422];

export function erroHttp(provedor: string, status: number, codigo?: unknown): ErroEnvio {
  const sufixo = typeof codigo === 'string' && /^[A-Z0-9_]{1,60}$/.test(codigo) ? ` ${codigo}` : '';
  return new ErroEnvio(
    `${provedor} ${status}${sufixo}`,
    !RECUSA_DA_MENSAGEM.includes(status),
    // 503 e 4xx: não processou. Outro 5xx pode ter vindo depois de o provedor aceitar.
    status >= 500 && status !== 503,
  );
}

/** Falhas antes de a requisição sair: com certeza nada foi enviado. */
const SEM_CONEXAO = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
];

export function erroRede(provedor: string, e: unknown): ErroEnvio {
  const o = e as { name?: string; code?: unknown; cause?: { code?: unknown } };
  const codigo = o.cause?.code ?? o.code;
  if (typeof codigo === 'string' && SEM_CONEXAO.includes(codigo))
    return new ErroEnvio(`${provedor} sem conexão (${codigo})`, true, false);
  return new ErroEnvio(
    o.name === 'TimeoutError' ? `${provedor} não respondeu no prazo` : `${provedor} não respondeu`,
    true,
    true,
  );
}

/**
 * Envia marcando ANTES, no payload, por qual provedor (a gravação também confere o lease). Se o
 * resultado ficar incerto (prazo, queda do worker), a marca fica: outro provedor nunca reenvia.
 * `repetirIncerto`: o mesmo provedor pode repetir (e-mail transacional: perder um link de acesso
 * é pior que repeti-lo); notificação não repete, para não duplicar.
 */
export async function enviarMarcado(
  job: JobFila,
  ctx: ContextoJob,
  provedor: string,
  repetirIncerto: boolean,
  enviar: () => Promise<void>,
): Promise<void> {
  const anterior = job.payload.envioIniciado;
  if (anterior !== undefined && !(repetirIncerto && anterior === provedor))
    throw new ErroJob('resultado do envio anterior incerto: não foi reenviado', {
      definitivo: true,
      limparPayload: true,
    });
  await ctx.gravarPayload({ ...job.payload, envioIniciado: provedor });
  try {
    await enviar();
  } catch (e) {
    if (!(e instanceof ErroEnvio)) throw e;
    // Uma tentativa anterior incerta continua incerta, mesmo que esta tenha sido recusada.
    if (!e.incerto && anterior === undefined) await ctx.gravarPayload(job.payload);
    const definitivo = !e.temporaria || (e.incerto && !repetirIncerto);
    throw new ErroJob(e.message, { definitivo, limparPayload: definitivo });
  }
}
