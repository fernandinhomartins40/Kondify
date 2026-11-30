/**
 * Web Push do site e da PWA (PRD §12). O app nativo não tem push remoto. A permissão só é pedida
 * em `ligarPush`, chamada pelo toque da pessoa.
 */
import { ErroApi, chamar } from '../api/cliente';
import { EH_APP } from './plataforma';

/** De quem é a inscrição deste aparelho (só o id), para não avisar a pessoa errada. */
const CHAVE_DONO = 'kondify:push';
const PRAZO_MS = 5000;

export type EstadoPush = 'sem_suporte' | 'bloqueado' | 'ligado' | 'desligado';

/** Não usa `serviceWorker.ready`, que nunca termina se não houver service worker. */
async function registro(): Promise<ServiceWorkerRegistration | undefined> {
  if (EH_APP || !('serviceWorker' in navigator)) return undefined;
  if (!('PushManager' in window) || !('Notification' in window)) return undefined;
  return navigator.serviceWorker.getRegistration();
}

function dono(): string | null {
  try {
    return localStorage.getItem(CHAVE_DONO);
  } catch {
    return null;
  }
}

function definirDono(id: string | null) {
  try {
    if (id) localStorage.setItem(CHAVE_DONO, id);
    else localStorage.removeItem(CHAVE_DONO);
  } catch {
    /* armazenamento bloqueado */
  }
}

export async function estadoPush(usuarioId: string): Promise<EstadoPush> {
  const sw = await registro();
  if (!sw) return 'sem_suporte';
  if (Notification.permission === 'denied') return 'bloqueado';
  return (await sw.pushManager.getSubscription()) && dono() === usuarioId ? 'ligado' : 'desligado';
}

export async function ligarPush(usuarioId: string): Promise<void> {
  // Antes de qualquer espera: alguns navegadores só mostram o pedido logo depois do toque.
  if ((await Notification.requestPermission()) !== 'granted')
    throw new ErroApi('Permita as notificações do Kondify nas configurações do navegador.', 0);
  const sw = await registro();
  const { chavePublica } = await chamar('pushVapid');
  if (!sw || !chavePublica)
    throw new ErroApi('As notificações ainda não estão disponíveis. Tente mais tarde.', 0);
  // Uma inscrição antiga pode ter outra chave ou ser de outra conta.
  await (await sw.pushManager.getSubscription())?.unsubscribe();
  const inscricao = await sw.pushManager
    .subscribe({ userVisibleOnly: true, applicationServerKey: chavePublica })
    .catch(() => {
      throw new ErroApi('O navegador não conseguiu ligar as notificações. Tente de novo.', 0);
    });
  const { endpoint = '', keys } = inscricao.toJSON();
  try {
    await chamar('pushInscrever', {
      corpo: { endpoint, chaves: { p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' } },
    });
  } catch (e) {
    await inscricao.unsubscribe();
    throw e;
  }
  definirDono(usuarioId);
}

/**
 * Desliga neste aparelho. Mesmo sem rede ou sem sessão, a inscrição local é cancelada: o serviço
 * de push recusa os próximos envios e o worker apaga a inscrição. Nunca lança erro, para não
 * impedir a saída da conta.
 */
export async function removerPush(): Promise<void> {
  try {
    const sw = await registro();
    const inscricao = await sw?.pushManager.getSubscription();
    if (inscricao) {
      const naApi = chamar('pushRemover', {
        corpo: { endpoint: inscricao.endpoint },
        semRedirecionar: true,
        signal: AbortSignal.timeout(PRAZO_MS),
      }).catch(() => undefined);
      await Promise.all([naApi, inscricao.unsubscribe()]);
    }
    for (const aviso of (await sw?.getNotifications()) ?? []) aviso.close();
  } catch {
    /* navegador sem push ou com armazenamento bloqueado */
  }
  definirDono(null);
}

/** Outra pessoa entrou neste aparelho sem a anterior sair (ex.: sessão vencida). */
export async function conferirDonoDoPush(usuarioId: string): Promise<void> {
  const anterior = dono();
  if (anterior && anterior !== usuarioId) await removerPush();
}
