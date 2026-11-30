/**
 * Eventos da assembleia em tempo real (D4). Usa `fetch` com leitura contínua porque o `EventSource`
 * do navegador não envia o cabeçalho do condomínio. Sem conexão (ou no app nativo, em que o HTTP do
 * Capacitor só entrega a resposta inteira), a tela consulta a API a cada 5 s.
 */
import { useEffect, useRef, useState } from 'react';
import { EventoAssembleia, HEADER_CONDOMINIO } from '@kondify/shared/api';
import { urlDaRota } from '../../api/cliente';
import { useCondominioArmazenado } from '../../api/estado';
import { EH_APP } from '../../nativo/plataforma';

export type Mensagem = Extract<EventoAssembleia, { tipo: 'chat' }>;

const CONSULTA_MS = 5000;
const ESPERA_MAXIMA_MS = 30_000;
const MAX_MENSAGENS = 200;

/** Separa os eventos completos do texto recebido. Devolve o que ainda está pela metade. */
export function lerEventos(texto: string): { eventos: EventoAssembleia[]; resto: string } {
  const blocos = texto.split('\n\n');
  const resto = blocos.pop() ?? '';
  const eventos = blocos.flatMap((b) => {
    if (!b.startsWith('data: ')) return [];
    try {
      const r = EventoAssembleia.safeParse(JSON.parse(b.slice(6)));
      return r.success ? [r.data] : [];
    } catch {
      return [];
    }
  });
  return { eventos, resto };
}

async function escutar(
  id: string,
  condominio: string,
  signal: AbortSignal,
  aoConectar: () => void,
  aoReceber: (e: EventoAssembleia) => void,
): Promise<'repetir' | 'parar'> {
  const res = await fetch(urlDaRota('assembleiaEventos', { id }), {
    credentials: 'include',
    headers: { accept: 'text/event-stream', [HEADER_CONDOMINIO]: condominio },
    signal,
  });
  if (!res.ok || !res.body) return [401, 403, 404].includes(res.status) ? 'parar' : 'repetir';
  aoConectar();
  const leitor = res.body.getReader();
  const decodificador = new TextDecoder();
  let pendente = '';
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) return 'repetir';
    const r = lerEventos(pendente + decodificador.decode(value, { stream: true }));
    pendente = r.resto;
    r.eventos.forEach(aoReceber);
  }
}

/** Chama `aoMudar` a cada evento (e a cada 5 s sem conexão) e guarda as mensagens do chat. */
export function useEventos(
  id: string,
  ligado: boolean,
  aoMudar: (tipo: EventoAssembleia['tipo'] | 'tudo') => void,
) {
  const condominio = useCondominioArmazenado();
  const [conectado, setConectado] = useState(false);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const ouvinte = useRef(aoMudar);
  ouvinte.current = aoMudar;

  useEffect(() => {
    if (!ligado || EH_APP || !condominio) return;
    const aborto = new AbortController();
    let espera = 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const conectar = async () => {
      const fim = await escutar(
        id,
        condominio,
        aborto.signal,
        () => {
          espera = 1000;
          setConectado(true);
        },
        (e) => {
          if (e.tipo !== 'chat') return ouvinte.current(e.tipo);
          setMensagens((m) => (m.some((x) => x.id === e.id) ? m : [...m, e].slice(-MAX_MENSAGENS)));
        },
      ).catch(() => 'repetir' as const);
      if (aborto.signal.aborted) return;
      setConectado(false);
      if (fim === 'parar') return;
      timer = setTimeout(() => void conectar(), espera);
      espera = Math.min(espera * 2, ESPERA_MAXIMA_MS);
    };
    void conectar();
    return () => {
      aborto.abort();
      clearTimeout(timer);
      setConectado(false);
      setMensagens([]);
    };
  }, [id, ligado, condominio]);

  useEffect(() => {
    if (!ligado || conectado) return;
    const timer = setInterval(() => ouvinte.current('tudo'), CONSULTA_MS);
    return () => clearInterval(timer);
  }, [ligado, conectado]);

  return { conectado, mensagens };
}
