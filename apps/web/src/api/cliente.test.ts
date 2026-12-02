import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ErroApi,
  MENSAGEM_SEM_CONEXAO,
  aoRedirecionar,
  chamar,
  definirReautenticador,
  mensagemDeErro,
  urlDaRota,
  type Destino,
} from './cliente';
import { condominioAtivo, definirCondominioAtivo, useAssinaturaVencida } from './estado';
import { renderHook } from '@testing-library/react';
import { COND_A, cabecalhos, criarMe, fetchFalso } from '../test/utilitarios';

const ID = '55555555-5555-4555-8555-555555555555';
let destinos: Destino[];
let remover: () => void;

beforeEach(() => {
  destinos = [];
  remover = aoRedirecionar((d) => destinos.push(d));
});
afterEach(() => remover());

describe('cabeçalhos e caminho', () => {
  it('GET de sessão: credentials include, sem CSRF e sem X-Condominio', async () => {
    const f = fetchFalso({ 'GET /api/me': { corpo: criarMe() } });
    const me = await chamar('me');
    expect(me.nome).toBe('Ana Souza');
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('/api/me');
    expect(init?.credentials).toBe('include');
    const h = cabecalhos(init);
    expect(h['x-requested-with']).toBeUndefined();
    expect(h['x-condominio']).toBeUndefined();
    expect(h['accept']).toBe('application/json');
  });

  it('mutação pública: X-Requested-With kondify e corpo JSON já validado', async () => {
    const f = fetchFalso({ 'POST /api/auth/entrar': { corpo: { etapa: 'totp' } } });
    const r = await chamar('authEntrar', { corpo: { email: '  ANA@Kondify.test ', senha: 'x' } });
    expect(r.etapa).toBe('totp');
    const init = f.mock.calls[0]![1]!;
    const h = cabecalhos(init);
    expect(h['x-requested-with']).toBe('kondify');
    expect(h['content-type']).toBe('application/json');
    expect(h['x-condominio']).toBeUndefined();
    // O schema normaliza o e-mail (trim + minúsculas) antes de enviar.
    expect(JSON.parse(String(init.body))).toEqual({ email: 'ana@kondify.test', senha: 'x' });
  });

  it('rota de condomínio leva X-Condominio com o condomínio ativo (e CSRF na mutação)', async () => {
    definirCondominioAtivo(COND_A);
    const f = fetchFalso({ [`DELETE /api/comunicados/${ID}`]: { status: 204 } });
    await expect(chamar('comunicadoRemover', { params: { id: ID } })).resolves.toBeUndefined();
    const h = cabecalhos(f.mock.calls[0]![1]);
    expect(h['x-condominio']).toBe(COND_A);
    expect(h['x-requested-with']).toBe('kondify');
    expect(f.mock.calls[0]![1]?.method).toBe('DELETE');
    expect(urlDaRota('arquivoBaixar', { id: ID })).toBe(`/api/arquivos/${ID}`);
  });

  it('sem condomínio ativo, rota de membro falha sem chamar a API', async () => {
    const f = fetchFalso({});
    const e = await chamar('mInicio').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroApi);
    expect((e as ErroApi).codigo).toBe('condominio_invalido');
    expect(f).not.toHaveBeenCalled();
  });

  it('params são validados e codificados no caminho', async () => {
    const f = fetchFalso({
      'GET /api/auth/convite/abc%2F12345678901234567890': {
        corpo: {
          condominioNome: 'Aurora',
          nome: 'Bia',
          papel: 'morador',
          expiraEm: '2026-12-01T10:00:00-03:00',
          confirmarEmail: false,
        },
      },
    });
    const r = await chamar('authConviteInfo', { params: { token: 'abc/12345678901234567890' } });
    expect(r.condominioNome).toBe('Aurora');
    expect(f.mock.calls[0]![0]).toBe('/api/auth/convite/abc%2F12345678901234567890');
    const e = await chamar('authConviteInfo', { params: { token: 'curto' } }).catch(
      (x: unknown) => x,
    );
    expect((e as ErroApi).codigo).toBe('validacao');
  });
});

describe('validação', () => {
  it('corpo inválido vira ErroApi de validação com campos, sem chamar a API', async () => {
    const f = fetchFalso({});
    const e = (await chamar('authEntrar', { corpo: { email: 'nao-e-email', senha: '' } }).catch(
      (x: unknown) => x,
    )) as ErroApi;
    expect(e.codigo).toBe('validacao');
    expect(e.campos.email).toBe('E-mail inválido.');
    expect(f).not.toHaveBeenCalled();
  });

  it('resposta fora do contrato é recusada', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchFalso({ 'GET /api/me': { corpo: { id: 'x' } } });
    const e = (await chamar('me').catch((x: unknown) => x)) as ErroApi;
    expect(e).toBeInstanceOf(ErroApi);
    expect(e.codigo).toBe('resposta_invalida');
    expect(console.error).toHaveBeenCalledWith('Resposta fora do contrato em me.');
  });

  it('campos fora do contrato são removidos da resposta', async () => {
    fetchFalso({ 'GET /api/me': { corpo: { ...criarMe(), senhaHash: 'segredo' } } });
    const me = await chamar('me');
    expect('senhaHash' in me).toBe(false);
  });
});

describe('erros e redirecionamentos', () => {
  it('erro da API vira ErroApi com mensagem, código e campos', async () => {
    fetchFalso({
      'POST /api/auth/entrar': {
        status: 401,
        corpo: { erro: 'E-mail ou senha incorretos.', codigo: 'credenciais_invalidas' },
      },
    });
    const e = (await chamar('authEntrar', { corpo: { email: 'a@b.com', senha: 'x' } }).catch(
      (x: unknown) => x,
    )) as ErroApi;
    expect(e.status).toBe(401);
    expect(e.message).toBe('E-mail ou senha incorretos.');
    expect(mensagemDeErro(e)).toBe('E-mail ou senha incorretos.');
    // 401 numa rota pública (login) não redireciona.
    expect(destinos).toEqual([]);
  });

  it('401 numa rota com sessão manda para /entrar', async () => {
    fetchFalso({
      'GET /api/me/2fa': { status: 401, corpo: { erro: 'Entre.', codigo: 'nao_autenticado' } },
    });
    await expect(chamar('me2faStatus')).rejects.toBeInstanceOf(ErroApi);
    expect(destinos).toEqual(['entrar']);
  });

  it('semRedirecionar não dispara navegação', async () => {
    fetchFalso({ 'GET /api/me': { status: 401 } });
    const e = (await chamar('me', { semRedirecionar: true }).catch((x: unknown) => x)) as ErroApi;
    expect(e.codigo).toBe('nao_autenticado');
    expect(destinos).toEqual([]);
  });

  it('403 2fa_obrigatorio manda configurar o 2FA; 2fa_pendente pede o código', async () => {
    definirCondominioAtivo(COND_A);
    fetchFalso({
      'GET /api/m': { status: 403, corpo: { erro: 'Ative.', codigo: '2fa_obrigatorio' } },
      'GET /api/me/2fa': { status: 403, corpo: { erro: 'Código.', codigo: '2fa_pendente' } },
    });
    await expect(chamar('mInicio')).rejects.toThrow('Ative.');
    await expect(chamar('me2faStatus')).rejects.toThrow('Código.');
    expect(destinos).toEqual(['2fa_configurar', '2fa_pendente']);
  });

  it('402 marca a assinatura vencida', async () => {
    definirCondominioAtivo(COND_A);
    fetchFalso({
      [`POST /api/comunicados/${ID}/leitura`]: { status: 402 },
    });
    const e = (await chamar('comunicadoLeitura', { params: { id: ID } }).catch(
      (x: unknown) => x,
    )) as ErroApi;
    expect(e.codigo).toBe('assinatura_vencida');
    const { result } = renderHook(() => useAssinaturaVencida());
    expect(result.current).toBe(true);
  });

  it('403 reautenticar abre a reautenticação e repete a chamada uma vez', async () => {
    let tentativas = 0;
    fetchFalso({
      'POST /api/auth/sair-todas': () => {
        tentativas++;
        return tentativas === 1
          ? { status: 403, corpo: { erro: 'Confirme.', codigo: 'reautenticar' } }
          : { corpo: { ok: true } };
      },
    });
    const reauth = vi.fn(async () => true);
    const desfazer = definirReautenticador(reauth);
    await expect(chamar('authSairTodas')).resolves.toEqual({ ok: true });
    expect(reauth).toHaveBeenCalledOnce();
    expect(tentativas).toBe(2);
    desfazer();
  });

  it('reautenticação cancelada devolve o erro', async () => {
    fetchFalso({
      'POST /api/auth/sair-todas': {
        status: 403,
        corpo: { erro: 'Confirme.', codigo: 'reautenticar' },
      },
    });
    const desfazer = definirReautenticador(async () => false);
    const e = (await chamar('authSairTodas').catch((x: unknown) => x)) as ErroApi;
    expect(e.codigo).toBe('reautenticar');
    desfazer();
  });

  it('sem rede vira ErroApi status 0', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const e = (await chamar('me').catch((x: unknown) => x)) as ErroApi;
    expect(e.semConexao).toBe(true);
    expect(e.message).toBe(MENSAGEM_SEM_CONEXAO);
  });

  it('resposta sem JSON de erro usa a mensagem padrão do status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('falhou', { status: 500 })),
    );
    const e = (await chamar('me').catch((x: unknown) => x)) as ErroApi;
    expect(e.status).toBe(500);
    expect(e.message).toMatch(/Algo deu errado/);
  });
});

describe('condomínio ativo', () => {
  it('só aceita UUID e persiste no aparelho', () => {
    definirCondominioAtivo('nao-uuid');
    expect(condominioAtivo()).toBeNull();
    definirCondominioAtivo(COND_A);
    expect(condominioAtivo()).toBe(COND_A);
    expect(window.localStorage.getItem('kondify:condominio')).toBe(COND_A);
    definirCondominioAtivo(null);
    expect(window.localStorage.getItem('kondify:condominio')).toBeNull();
  });
});
