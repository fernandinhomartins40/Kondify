/**
 * WhatsApp opcional pela Evolution API do dono (PRD §12), desligado sem `EVOLUTION_*`.
 * Contrato da v2 (`POST /message/sendText/{instancia}`, header `apikey`): a validar com a
 * instância do dono antes de ligar.
 */
import { erroHttp, erroRede, ErroEnvio } from './envio.js';
import type { Log } from './log.js';

export interface EnviadorWhatsapp {
  /** Lança `ErroEnvio`. */
  enviar: (telefone: string, texto: string) => Promise<void>;
}

/** Só dígitos, com o código do Brasil; null se não for um telefone brasileiro com DDD. */
export function numeroWhatsapp(telefone: string): string | null {
  const d = telefone.replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return (d.length === 12 || d.length === 13) && d.startsWith('55') ? d : null;
}

export function criarEnviadorWhatsapp(
  env: NodeJS.ProcessEnv,
  log: Log,
  f: typeof fetch = fetch,
): EnviadorWhatsapp | null {
  const { EVOLUTION_URL, EVOLUTION_API_KEY, EVOLUTION_INSTANCIA } = env;
  if (!EVOLUTION_URL || !EVOLUTION_API_KEY || !EVOLUTION_INSTANCIA) return null;
  let base: URL;
  try {
    base = new URL(EVOLUTION_URL);
    if (base.protocol !== 'https:' || base.username || base.password) throw new Error();
  } catch {
    log.error({}, 'EVOLUTION_URL precisa ser https, sem usuário nem senha: WhatsApp desligado');
    return null;
  }
  const url = `${base.origin}${base.pathname.replace(/\/+$/, '')}/message/sendText/${encodeURIComponent(EVOLUTION_INSTANCIA)}`;
  return {
    async enviar(telefone, texto) {
      const number = numeroWhatsapp(telefone);
      if (!number) throw new ErroEnvio('telefone inválido para WhatsApp', false, false);
      let r: Response;
      try {
        r = await f(url, {
          method: 'POST',
          headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ number, text: texto }),
          redirect: 'manual',
          signal: AbortSignal.timeout(15_000),
        });
      } catch (e) {
        throw erroRede('WhatsApp', e);
      }
      await r.body?.cancel().catch(() => {});
      if (!r.ok) throw erroHttp('WhatsApp', r.status);
    },
  };
}
