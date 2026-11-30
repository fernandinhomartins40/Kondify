/** Service worker de push (endereços e textos) e inscrição do aparelho. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sair } from '../app/sair';
import { fetchFalso } from '../test/utilitarios';
import { conferirDonoDoPush, estadoPush, ligarPush, removerPush } from './push';

const ORIGEM = 'https://www.kondify.com.br';
const EU = '33333333-3333-4333-8333-333333333333';
const OUTRA = '99999999-9999-4999-8999-999999999999';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';

describe('sw-push.js', () => {
  type Ouvinte = (e: unknown) => void;
  function carregar(janelas: unknown[] = []) {
    const ouvintes: Record<string, Ouvinte> = {};
    const mostrar = vi.fn().mockResolvedValue(undefined);
    const abrir = vi.fn().mockResolvedValue(undefined);
    const self = {
      location: { origin: ORIGEM },
      registration: { showNotification: mostrar },
      clients: { matchAll: async () => janelas, openWindow: abrir },
      addEventListener: (tipo: string, fn: Ouvinte) => {
        ouvintes[tipo] = fn;
      },
    };
    const codigo = readFileSync(join(process.cwd(), 'public/sw-push.js'), 'utf8');
    new Function('self', codigo)(self);
    async function disparar(tipo: string, evento: object) {
      let fim: unknown;
      ouvintes[tipo]!({ ...evento, waitUntil: (p: unknown) => (fim = p) });
      await fim;
    }
    return {
      codigo,
      mostrar,
      abrir,
      push: async (dados: unknown) => {
        await disparar('push', { data: { json: () => dados } });
        return mostrar.mock.lastCall as [string, { body: string; data: { url: string } }];
      },
      pushInvalido: () =>
        disparar('push', {
          data: {
            json: () => {
              throw new SyntaxError('x');
            },
          },
        }),
      tocar: async (url: unknown) => {
        const close = vi.fn();
        await disparar('notificationclick', { notification: { close, data: { url } } });
        expect(close).toHaveBeenCalled();
      },
    };
  }

  const RECUSADAS = [
    'https://malicioso.test/m',
    '//malicioso.test/m',
    '\\\\malicioso.test/m',
    '/\\malicioso.test/m',
    'javascript:alert(1)',
    'data:text/html,x',
    'http://www.kondify.com.br/m',
    'https://www.kondify.com.br.malicioso.test/m',
    'https://www.kondify.com.br@malicioso.test/m',
    '/api/me/exportar',
    '/m/../api/me',
    '/mundo',
    '/super',
    '/',
    '',
    null,
    undefined,
    {},
  ];

  it.each(RECUSADAS)('não abre %s: vai para a tela inicial', async (url) => {
    const sw = carregar();
    expect((await sw.push({ titulo: 'a', corpo: 'b', url }))[1].data.url).toBe('/inicio');
    await sw.tocar(url);
    expect(sw.abrir).toHaveBeenCalledWith('/inicio');
  });

  it.each([
    ['/m/encomendas', '/m/encomendas'],
    [`${ORIGEM}/portaria`, '/portaria'],
    ['/gestao?x=1#y', '/gestao'],
  ])('abre %s, sem query nem âncora', async (url, esperado) => {
    const sw = carregar();
    await sw.tocar(url);
    expect(sw.abrir).toHaveBeenCalledWith(esperado);
  });

  it('usa texto padrão, limita o tamanho e não quebra com conteúdo inválido', async () => {
    const sw = carregar();
    await sw.pushInvalido();
    expect(sw.mostrar.mock.lastCall![0]).toBe('Kondify');
    expect(sw.mostrar.mock.lastCall![1].body).toBe('Você tem um novo aviso.');
    const [titulo, opcoes] = await sw.push({ titulo: 'x'.repeat(500), corpo: { cpf: '1' } });
    expect(titulo).toHaveLength(80);
    expect(opcoes.body).toBe('Você tem um novo aviso.');
  });

  it('reaproveita a janela do Kondify e abre outra se não puder navegar nela', async () => {
    const navigate = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
    const janela = { url: `${ORIGEM}/m`, focus: async () => ({ navigate }) };
    const sw = carregar([{ url: 'https://outro.test/' }, janela]);
    await sw.tocar('/m/reservas');
    expect(navigate).toHaveBeenCalledWith('/m/reservas');
    expect(sw.abrir).not.toHaveBeenCalled();
    await sw.tocar('/m/reservas');
    expect(sw.abrir).toHaveBeenCalledWith('/m/reservas');
  });

  it('não mexe em cache nem intercepta pedidos', () => {
    expect(carregar().codigo).not.toMatch(/caches|'fetch'|skipWaiting/);
  });
});

describe('inscrição do aparelho', () => {
  function navegadorComPush(permissao: NotificationPermission = 'granted') {
    let inscrita = false;
    const inscricao = {
      endpoint: ENDPOINT,
      toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe: vi.fn(async () => {
        inscrita = false;
        return true;
      }),
    };
    const fechar = vi.fn();
    const pushManager = {
      getSubscription: vi.fn(async () => (inscrita ? inscricao : null)),
      subscribe: vi.fn(async () => {
        inscrita = true;
        return inscricao;
      }),
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: async () => ({
          pushManager,
          getNotifications: async () => [{ close: fechar }],
        }),
      },
    });
    const pedir = vi.fn(async () => permissao);
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: pedir });
    return { inscricao, pushManager, pedir, fechar };
  }
  const rotas = {
    'GET /api/push/vapid': { corpo: { chavePublica: 'chave' } },
    'POST /api/push/inscrever': { corpo: { ok: true } },
    'DELETE /api/push/inscrever': { corpo: { ok: true } },
    'POST /api/auth/sair': { corpo: { ok: true } },
  };
  const pedidos = (fetch: ReturnType<typeof fetchFalso>) =>
    fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${String(u)}`);

  afterEach(() => Reflect.deleteProperty(navigator, 'serviceWorker'));

  it('sem suporte do navegador, só informa', async () => {
    expect(await estadoPush(EU)).toBe('sem_suporte');
    await removerPush();
  });

  it('só pede a permissão ao ligar e envia a inscrição', async () => {
    const n = navegadorComPush();
    const fetch = fetchFalso(rotas);
    expect(await estadoPush(EU)).toBe('desligado');
    expect(n.pedir).not.toHaveBeenCalled();
    await ligarPush(EU);
    expect(n.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: 'chave',
    });
    const envio = fetch.mock.calls.find(([, i]) => i?.method === 'POST');
    expect(JSON.parse(String(envio?.[1]?.body))).toEqual({
      endpoint: ENDPOINT,
      chaves: { p256dh: 'p', auth: 'a' },
    });
    expect(await estadoPush(EU)).toBe('ligado');
    expect(await estadoPush(OUTRA)).toBe('desligado');
  });

  it('recusa da pessoa, falta de chave ou erro da API não deixam inscrição', async () => {
    const negado = navegadorComPush('denied');
    fetchFalso(rotas);
    await expect(ligarPush(EU)).rejects.toThrow(/Permita as notificações/);
    expect(negado.pushManager.subscribe).not.toHaveBeenCalled();

    const n = navegadorComPush();
    fetchFalso({ ...rotas, 'GET /api/push/vapid': { corpo: { chavePublica: '' } } });
    await expect(ligarPush(EU)).rejects.toThrow(/ainda não estão disponíveis/);
    expect(n.pushManager.subscribe).not.toHaveBeenCalled();

    fetchFalso({
      ...rotas,
      'POST /api/push/inscrever': { status: 400, corpo: { erro: 'Serviço não reconhecido.' } },
    });
    await expect(ligarPush(EU)).rejects.toThrow('Serviço não reconhecido.');
    expect(n.inscricao.unsubscribe).toHaveBeenCalled();
    expect(await estadoPush(EU)).toBe('desligado');
  });

  it('ao sair, remove a inscrição antes de encerrar a sessão, mesmo se a API falhar', async () => {
    const n = navegadorComPush();
    const fetch = fetchFalso({
      ...rotas,
      'DELETE /api/push/inscrever': () => {
        throw new TypeError('sem rede');
      },
    });
    await ligarPush(EU);
    const cliente = new QueryClient();
    cliente.setQueryData(['x'], 1);
    const passos: string[] = [];
    await sair(cliente, () => passos.push(cliente.getQueryData(['x']) ? 'antes' : 'depois'));
    const feitos = pedidos(fetch);
    expect(feitos.indexOf('DELETE /api/push/inscrever')).toBeGreaterThan(-1);
    expect(feitos.indexOf('DELETE /api/push/inscrever')).toBeLessThan(
      feitos.indexOf('POST /api/auth/sair'),
    );
    expect(n.inscricao.unsubscribe).toHaveBeenCalled();
    expect(n.fechar).toHaveBeenCalled();
    // A tela logada sai antes de o cache ser limpo.
    expect(passos).toEqual(['antes']);
    expect(cliente.getQueryData(['x'])).toBeUndefined();
    expect(localStorage.length).toBe(0);
  });

  it('cancela a inscrição da conta anterior quando outra pessoa entra', async () => {
    const n = navegadorComPush();
    fetchFalso(rotas);
    await ligarPush(EU);
    await conferirDonoDoPush(EU);
    expect(n.inscricao.unsubscribe).not.toHaveBeenCalled();
    await conferirDonoDoPush(OUTRA);
    expect(n.inscricao.unsubscribe).toHaveBeenCalled();
  });
});
