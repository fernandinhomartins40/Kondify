/**
 * Conta (/me, LGPD), push, upload/download de arquivos, registrador (501 depois das guardas,
 * resposta validada) e logs sem segredos.
 */
import { Writable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { configTeste, criarApp, opcoesLogger } from '../src/app.js';
import { auditar } from '../src/servicos/auditoria.js';
import {
  ID,
  SENHA,
  UUID_X,
  ativarTotp,
  cookieDe,
  criarAmbiente,
  definirSenha,
  ipNovo,
  sessaoDe,
  type Ambiente,
} from './ajuda.js';

let amb: Ambiente;
let pasta: string;

beforeAll(async () => {
  pasta = await mkdtemp(join(tmpdir(), 'kondify-teste-arquivos-'));
  amb = await criarAmbiente({ config: configTeste({ versao: 'teste', arquivosDir: pasta }) });
  for (const id of Object.values(ID)) await definirSenha(amb, id);
});
afterAll(async () => {
  await amb.fechar();
  await rm(pasta, { recursive: true, force: true });
});

describe('GET /me e preferências', () => {
  it('me lista os condomínios e papéis, sem segredos', async () => {
    const cookie = await sessaoDe(amb, ID.carlos);
    const r = await amb.chamar('me', { cookie });
    expect(r.statusCode).toBe(200);
    const me = r.json();
    expect(me.membros).toHaveLength(2);
    expect(me.membros).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ condominioId: ID.jardim, papel: 'sindico', unidadeId: null }),
        expect.objectContaining({
          condominioId: ID.aurora,
          papel: 'morador',
          subtipo: 'proprietario',
        }),
      ]),
    );
    expect(Object.keys(me).sort()).toEqual(
      [
        'cpfMascarado',
        'ehPrestador',
        'email',
        'id',
        'membros',
        'nome',
        'papelPlataforma',
        'sessaoVerificada',
        'telefone',
        'totpAtivo',
      ].sort(),
    );
    expect((await amb.chamar('me')).statusCode).toBe(401);
  });

  it('atualiza nome e troca a senha (exige a atual; derruba as outras sessões)', async () => {
    const outra = await sessaoDe(amb, ID.lucas);
    const cookie = await sessaoDe(amb, ID.lucas);
    const sem = await amb.chamar('meAtualizar', {
      cookie,
      corpo: { novaSenha: 'nova frase de senha' },
    });
    expect(sem.statusCode).toBe(400);
    const errada = await amb.chamar('meAtualizar', {
      cookie,
      corpo: { senhaAtual: 'errada errada', novaSenha: 'nova frase de senha' },
    });
    expect(errada.statusCode).toBe(401);
    const ok = await amb.chamar('meAtualizar', {
      cookie,
      corpo: { nome: 'Lucas Novo', senhaAtual: SENHA, novaSenha: 'nova frase de senha' },
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().nome).toBe('Lucas Novo');
    expect((await amb.chamar('me', { cookie: outra })).statusCode).toBe(401);
    expect((await amb.chamar('me', { cookie })).statusCode).toBe(200);
    await definirSenha(amb, ID.lucas);
  });

  it('preferências de notificação com padrão 22h–7h', async () => {
    const cookie = await sessaoDe(amb, ID.julia);
    const r = await amb.chamar('meNotificacoes', { cookie });
    expect(r.json()).toEqual({ categorias: {}, silencio: { inicio: '22:00', fim: '07:00' } });
    const nova = {
      categorias: { cobranca: ['email', 'push'] },
      silencio: { inicio: '23:00', fim: '06:00' },
    };
    const up = await amb.chamar('meNotificacoesAtualizar', { cookie, corpo: nova });
    expect(up.statusCode, up.body).toBe(200);
    const c2 = await sessaoDe(amb, ID.julia);
    expect((await amb.chamar('meNotificacoes', { cookie: c2 })).json()).toEqual(nova);
  });
});

describe('LGPD', () => {
  it('exportar devolve os dados do titular sem segredos', async () => {
    const cookie = await sessaoDe(amb, ID.julia);
    const r = await amb.chamar('meExportar', { cookie });
    expect(r.statusCode, r.body).toBe(200);
    const { dados } = r.json();
    expect(dados.usuario.email).toBe('julia@kondify.test');
    expect(r.body).not.toMatch(/senhaHash|totpSegredo|cpfHash|cpfCifrado|tokenHash|\$argon2/);
  });

  it('excluir anonimiza o perfil e a auditoria (R1-09); síndico precisa transferir antes', async () => {
    const sindico = await sessaoDe(amb, ID.beatriz);
    const recusa = await amb.chamar('meExcluir', {
      cookie: sindico,
      corpo: { senha: SENHA, confirmacao: 'EXCLUIR' },
    });
    expect(recusa.statusCode).toBe(409);

    const cookie = cookieDe(
      await amb.chamar('authEntrar', {
        corpo: { email: 'pedro@kondify.test', senha: SENHA },
        ip: ipNovo(),
      }),
    );
    await comPlataforma(amb.banco.db, (tx) =>
      auditar(
        tx,
        {
          condominioId: ID.jardim,
          usuarioId: ID.carlos,
          acao: 'membro.atualizado',
          entidade: 'membro',
          depois: {
            nome: 'Pedro Inquilino',
            email: 'pedro@kondify.test',
            nota: 'Pedro Inquilino mudou',
          },
        },
        amb.relogio.agora(),
      ),
    );
    await comPlataforma(amb.banco.db, (tx) =>
      tx.insert(schema.notificacoes).values({
        condominioId: ID.jardim,
        usuarioId: ID.pedro,
        categoria: 'comunicado',
        canal: 'push',
        titulo: 'Aviso',
        corpo: 'Pedro Inquilino, sua encomenda chegou',
      }),
    );
    const senhaErrada = await amb.chamar('meExcluir', {
      cookie,
      corpo: { senha: 'errada errada', confirmacao: 'EXCLUIR' },
    });
    expect(senhaErrada.statusCode).toBe(401);
    const r = await amb.chamar('meExcluir', {
      cookie,
      corpo: { senha: SENHA, confirmacao: 'EXCLUIR' },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect((await amb.chamar('me', { cookie })).statusCode).toBe(401);
    const [u] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.usuarios).where(eq(schema.usuarios.id, ID.pedro)),
    );
    expect(u).toMatchObject({ nome: 'Usuário removido', senhaHash: null, telefone: null });
    expect(u!.anonimizadoEm).not.toBeNull();
    const avisos = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.notificacoes).where(eq(schema.notificacoes.usuarioId, ID.pedro)),
    );
    expect(avisos).toHaveLength(0);
    const linhas = await comPlataforma(amb.banco.db, (tx) => tx.select().from(schema.auditoria));
    const texto = JSON.stringify(linhas);
    expect(texto).not.toContain('pedro@kondify.test');
    expect(texto).not.toContain('"Pedro Inquilino"');
    const doPedro = linhas.filter((l) => l.usuarioId === ID.pedro);
    expect(doPedro.length).toBeGreaterThan(0);
    expect(doPedro.every((l) => l.ip === null)).toBe(true);
    const entrar = await amb.chamar('authEntrar', {
      corpo: { email: 'pedro@kondify.test', senha: SENHA },
      ip: ipNovo(),
    });
    expect(entrar.statusCode).toBe(401);
  });
});

describe('push', () => {
  it('só aceita serviços de push conhecidos (R1-06) e remove a inscrição', async () => {
    const cookie = await sessaoDe(amb, ID.julia);
    expect((await amb.chamar('pushVapid')).statusCode).toBe(200);
    const ssrf = await amb.chamar('pushInscrever', {
      cookie,
      corpo: { endpoint: 'http://169.254.169.254/latest', chaves: { p256dh: 'a', auth: 'b' } },
    });
    expect(ssrf.statusCode).toBe(400);
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    const ok = await amb.chamar('pushInscrever', {
      cookie,
      corpo: { endpoint, chaves: { p256dh: 'a', auth: 'b' } },
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const rem = await amb.chamar('pushRemover', { cookie, corpo: { endpoint } });
    expect(rem.statusCode).toBe(200);
    const linhas = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.inscricoesPush),
    );
    expect(linhas).toHaveLength(0);
  });
});

function multipart(nome: string, conteudo: Buffer) {
  const limite = '----kondify' + Date.now();
  const corpo = Buffer.concat([
    Buffer.from(
      `--${limite}\r\nContent-Disposition: form-data; name="arquivo"; filename="${nome}"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    conteudo,
    Buffer.from(`\r\n--${limite}--\r\n`),
  ]);
  return { corpo, tipo: `multipart/form-data; boundary=${limite}` };
}

describe('arquivos', () => {
  async function enviar(cookie: string, nome: string, conteudo: Buffer) {
    const m = multipart(nome, conteudo);
    return amb.app.inject({
      method: 'POST',
      url: '/api/arquivos',
      headers: {
        cookie,
        'x-condominio': ID.jardim,
        'x-requested-with': 'kondify',
        'content-type': m.tipo,
      },
      payload: m.corpo,
    });
  }
  const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

  it('upload por magic bytes (o mimetype declarado é ignorado) e download autorizado', async () => {
    const cookie = await sessaoDe(amb, ID.julia);
    const r = await enviar(cookie, '../../nota fiscal.pdf', pdf);
    expect(r.statusCode, r.body).toBe(200);
    const a = r.json();
    expect(a).toMatchObject({
      nome: 'nota fiscal.pdf',
      tipo: 'application/pdf',
      tamanho: pdf.length,
    });
    const [linha] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.arquivos).where(eq(schema.arquivos.id, a.id)),
    );
    expect(linha!.caminho).toMatch(new RegExp(`^${ID.jardim}/[0-9a-f-]{36}\\.pdf$`));

    const baixar = await amb.chamar('arquivoBaixar', {
      cookie,
      condominio: ID.jardim,
      params: { id: a.id },
    });
    expect(baixar.statusCode).toBe(200);
    expect(baixar.headers['content-type']).toBe('application/pdf');
    expect(baixar.headers['content-disposition']).toMatch(/^attachment;/);
    expect(baixar.rawPayload.equals(pdf)).toBe(true);

    // O porteiro do mesmo condomínio não vê o arquivo de Júlia (404, sem confirmar existência).
    const porteiro = await sessaoDe(amb, ID.antonio);
    const r2 = await amb.chamar('arquivoBaixar', {
      cookie: porteiro,
      condominio: ID.jardim,
      params: { id: a.id },
    });
    expect(r2.statusCode).toBe(404);
    // A gestão vê.
    await ativarTotp(amb, ID.rafael);
    const contador = await sessaoDe(amb, ID.rafael, { doisFatores: true });
    const r3 = await amb.chamar('arquivoBaixar', {
      cookie: contador,
      condominio: ID.jardim,
      params: { id: a.id },
    });
    expect(r3.statusCode).toBe(200);
  });

  it('em produção entrega por X-Accel-Redirect', async () => {
    const cookie = await sessaoDe(amb, ID.julia);
    const a = (await enviar(cookie, 'a.pdf', pdf)).json();
    const prod = await criarApp({
      db: amb.banco.db,
      config: { ...amb.config, ambiente: 'production' },
      relogio: amb.relogio,
    });
    const r = await prod.inject({
      method: 'GET',
      url: `/api/arquivos/${a.id}`,
      headers: { cookie, 'x-condominio': ID.jardim },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['x-accel-redirect']).toMatch(
      new RegExp(`^/arquivos-protegidos/${ID.jardim}/`),
    );
    expect(r.body).toBe('');
    await prod.close();
  });

  it('recusa tipo não permitido (SVG/HTML com nome .png) e arquivo acima do limite do tipo', async () => {
    const cookie = await sessaoDe(amb, ID.julia);
    const svg = await enviar(
      cookie,
      'foto.png',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
    );
    expect(svg.statusCode).toBe(415);
    expect(svg.json().codigo).toBe('arquivo_invalido');
    const grande = Buffer.alloc(5 * 1024 * 1024 + 10);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(grande);
    const r = await enviar(cookie, 'grande.png', grande);
    expect(r.statusCode).toBe(413);
    expect(r.json().codigo).toBe('arquivo_grande');
    const enorme = Buffer.alloc(15 * 1024 * 1024 + 10);
    Buffer.from('%PDF-').copy(enorme);
    const r2 = await enviar(cookie, 'enorme.pdf', enorme);
    expect(r2.statusCode).toBe(413);
  });
});

describe('registrador', () => {
  it('rota sem handler responde 501 em português depois das guardas', async () => {
    const semLogin = await amb.chamar('blocosListar', { condominio: ID.jardim });
    expect(semLogin.statusCode).toBe(401);
    const cookie = await sessaoDe(amb, ID.julia);
    // Tira o handler de uma rota pronta: o teste não depende de existir rota pendente.
    const app = await criarApp({
      db: amb.banco.db,
      config: amb.config,
      relogio: amb.relogio,
      handlers: { blocosListar: undefined },
    });
    const r = await app.inject({
      method: 'GET',
      url: '/api/blocos',
      headers: { cookie, 'x-condominio': ID.jardim },
    });
    await app.close();
    expect(r.statusCode).toBe(501);
    expect(r.json()).toEqual({
      erro: 'Esta funcionalidade ainda não está disponível.',
      codigo: 'nao_implementado',
    });
  });

  it('valida a entrada e remove da resposta o que está fora do contrato', async () => {
    const cookie = await sessaoDe(amb, ID.julia);
    const app = await criarApp({
      db: amb.banco.db,
      config: amb.config,
      relogio: amb.relogio,
      handlers: {
        async pushVapid() {
          return { chavePublica: 'pub', segredoPrivado: 'nunca' } as never;
        },
        async me() {
          return { id: 'nao-uuid' } as never;
        },
      },
    });
    const vapid = await app.inject({ method: 'GET', url: '/api/push/vapid' });
    expect(vapid.json()).toEqual({ chavePublica: 'pub' });
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(500);
    expect(me.json().codigo).toBe('interno');
    const invalido = await app.inject({
      method: 'GET',
      url: `/api/arquivos/nao-e-uuid`,
      headers: { cookie, 'x-condominio': ID.jardim },
    });
    expect(invalido.statusCode).toBe(400);
    expect(invalido.json().codigo).toBe('validacao');
    await app.close();
  });

  it('saúde pelo registrador', async () => {
    const r = await amb.chamar('saude');
    expect(r.json()).toEqual({ ok: true, versao: 'teste' });
  });
});

describe('logs sem segredos (PRD §14.10)', () => {
  it('senha, token, cookie e código não aparecem nos logs', async () => {
    const linhas: string[] = [];
    const destino = new Writable({
      write(chunk, _enc, cb) {
        linhas.push(String(chunk));
        cb();
      },
    });
    const app = await criarApp({
      db: amb.banco.db,
      config: { ...amb.config, ambiente: 'development' },
      relogio: amb.relogio,
      logger: { ...(opcoesLogger('trace') as object), stream: destino },
    });
    const entrar = await app.inject({
      method: 'POST',
      url: '/api/auth/entrar',
      headers: { 'x-requested-with': 'kondify', 'x-forwarded-for': ipNovo() },
      payload: { email: 'julia@kondify.test', senha: SENHA },
    });
    expect(entrar.statusCode).toBe(200);
    const token = entrar.cookies.find((c) => c.name === 'kondify_sessao')!.value;
    await app.inject({
      method: 'POST',
      url: '/api/auth/reautenticar',
      headers: { 'x-requested-with': 'kondify', cookie: `kondify_sessao=${token}` },
      payload: { senha: 'senha errada secreta', codigo: '123456' },
    });
    await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: `kondify_sessao=${token}` },
    });
    for (const url of [
      '/api/auth/convite/segredo-do-convite-1234567890',
      `/api/webhooks/bancos/simulado/${UUID_X}?token=segredo-do-webhook`,
      '/api/nao-existe/segredo-sem-rota',
    ])
      await app.inject({
        method: url.includes('webhooks') ? 'POST' : 'GET',
        url,
        payload: undefined,
      });
    await app.close();
    const log = linhas.join('\n');
    expect(log).toContain('/api/auth/convite/:token');
    expect(log).toContain('/api/webhooks/bancos/:provedor/:contaId');
    expect(log).not.toMatch(/segredo-(do|sem)/);
    expect(log).not.toContain(SENHA);
    expect(log).not.toContain('senha errada secreta');
    expect(log).not.toContain(token);
  });
});
