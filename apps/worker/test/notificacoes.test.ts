import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateVAPIDKeys } from 'web-push';
import { schema } from '@kondify/db';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { criarHandlers, type Canais } from '../src/canais.js';
import type { MensagemEmail } from '../src/email.js';
import { ErroEnvio } from '../src/envio.js';
import { LEASE_MS, pegarJob, processarFila } from '../src/fila.js';
import {
  canaisPermitidos,
  enfileirarNotificacoes,
  fimDoSilencio,
  type Notificacao,
} from '../src/notificacoes.js';
import { criarEnviadorPush, criarEnviadorPushDoAmbiente } from '../src/push.js';
import { criarEnviadorWhatsapp, numeroWhatsapp } from '../src/whatsapp.js';
import { AGORA, criarLog, depois } from './apoio.js';

const { condominios, inscricoesPush, jobs, membros, notificacoes, usuarios } = schema;

let b: BancoTeste;
let jardim: string;
let aurora: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  b = await criarBancoTeste({ seed: true });
  for (const c of await b.db.select().from(condominios)) {
    if (c.nomeFantasia.includes('Jardim')) jardim = c.id;
    else aurora = c.id;
  }
  for (const u of await b.db.select().from(usuarios)) ids[u.email.split('@')[0]!] = u.id;
});
afterAll(() => b.fechar());

const emails: MensagemEmail[] = [];
const pushes: { endpoint: string; payload: string }[] = [];
const whats: { telefone: string; texto: string }[] = [];
let canais: Canais;

beforeEach(async () => {
  await b.db.delete(jobs);
  await b.db.delete(notificacoes);
  await b.db.delete(inscricoesPush);
  await b.db.update(membros).set({ ativo: true });
  await b.db.update(usuarios).set({ preferencias: {}, telefone: null, anonimizadoEm: null });
  emails.length = pushes.length = whats.length = 0;
  canais = {
    appUrl: 'https://app.test',
    email: { nome: 'smtp', enviar: async (m) => void emails.push(m) },
    push: {
      enviar: async (i, payload) => {
        pushes.push({ endpoint: i.endpoint, payload });
        return 'enviado';
      },
    },
    whatsapp: { enviar: async (telefone, texto) => void whats.push({ telefone, texto }) },
  };
});

const rodar = (agora = AGORA, log = criarLog()) =>
  processarFila({ db: b.db, log, handlers: criarHandlers(b.db, canais), agora: () => agora });

let sequencia = 0;
const notificar = (
  quem: string,
  extra: Partial<Notificacao> = {},
  condominioId = jardim,
  chave = `teste:${++sequencia}`,
) =>
  enfileirarNotificacoes(
    b.db,
    [
      {
        condominioId,
        chave,
        notificacao: {
          usuarioId: ids[quem]!,
          categoria: 'encomenda',
          titulo: 'Encomenda',
          corpo: 'Chegou uma encomenda.',
          ...extra,
        },
      },
    ],
    AGORA,
  );
const inscrever = async (quem: string, nome: string) => {
  const [i] = await b.db
    .insert(inscricoesPush)
    .values({
      usuarioId: ids[quem]!,
      endpoint: `https://fcm.googleapis.com/fcm/send/${nome}`,
      p256dh: `p-${nome}`,
      auth: 'a',
    })
    .returning();
  return i!;
};
const preferir = (quem: string, preferencias: object) =>
  b.db.update(usuarios).set({ preferencias }).where(eq(usuarios.id, ids[quem]!));
const jobsDoTipo = (tipo: string) => b.db.select().from(jobs).where(eq(jobs.tipo, tipo));

describe('destinatário', () => {
  it('nunca chega a quem é de outro condomínio, está inativo ou foi anonimizado', async () => {
    await notificar('julia', {}, aurora);
    await notificar('lucas', {}, jardim);
    await b.db.update(membros).set({ ativo: false }).where(eq(membros.usuarioId, ids.pedro!));
    await notificar('pedro');
    await b.db.update(usuarios).set({ anonimizadoEm: AGORA }).where(eq(usuarios.id, ids.antonio!));
    await notificar('antonio');
    for (const quem of ['julia', 'lucas', 'pedro', 'antonio']) await inscrever(quem, quem);
    await rodar();
    expect([emails, pushes, whats]).toEqual([[], [], []]);
    expect(await b.db.select().from(notificacoes)).toEqual([]);
    expect(await jobsDoTipo('notificacao.email')).toEqual([]);
  });

  it('confere de novo no envio: desativado só no condomínio do aviso também não recebe', async () => {
    const { email, push } = canais;
    Object.assign(canais, { email: null, push: null });
    await notificar('carlos', { canais: ['email'] });
    await rodar();
    expect(await jobsDoTipo('notificacao.email')).toHaveLength(1);
    // Carlos continua ativo no Aurora, mas sai do Jardim antes do envio.
    await b.db
      .update(membros)
      .set({ ativo: false })
      .where(and(eq(membros.usuarioId, ids.carlos!), eq(membros.condominioId, jardim)));
    Object.assign(canais, { email, push });
    await rodar();
    expect(emails).toEqual([]);
    expect((await jobsDoTipo('notificacao.email'))[0]!.status).toBe('concluido');
  });

  it('job apontando para a notificação de outro condomínio não envia', async () => {
    await notificar('julia', { canais: ['email'] });
    const enviador = canais.email;
    canais.email = null;
    await rodar();
    await b.db.update(jobs).set({ condominioId: aurora }).where(eq(jobs.tipo, 'notificacao.email'));
    canais.email = enviador;
    await rodar();
    expect(emails).toEqual([]);
  });

  it('aparelho que passou para outra conta não recebe o aviso da conta anterior', async () => {
    const i = await inscrever('julia', 'compartilhado');
    await notificar('julia', { canais: ['push'] });
    const enviador = canais.push!;
    canais.push = { enviar: vi.fn() };
    const handlers = criarHandlers(b.db, canais);
    await processarFila({
      db: b.db,
      log: criarLog(),
      agora: () => AGORA,
      handlers: { 'notificacao.enviar': handlers['notificacao.enviar']! },
    });
    await b.db
      .update(inscricoesPush)
      .set({ usuarioId: ids.pedro! })
      .where(eq(inscricoesPush.id, i.id));
    canais.push = enviador;
    await rodar();
    expect(pushes).toEqual([]);
  });

  it('notificação sem condomínio ou malformada vai para o dead-letter', async () => {
    await b.db.insert(jobs).values([
      { tipo: 'notificacao.enviar', payload: { usuarioId: ids.julia }, executarEm: AGORA },
      { tipo: 'notificacao.enviar', condominioId: jardim, payload: {}, executarEm: AGORA },
      { tipo: 'notificacao.email', condominioId: jardim, payload: {}, executarEm: AGORA },
    ]);
    await rodar();
    expect((await b.db.select().from(jobs)).map((j) => j.status)).toEqual(Array(3).fill('morto'));
    expect(emails).toEqual([]);
  });
});

describe('sem duplicar', () => {
  it('mesma chave, reinício do desdobramento e envio repetido geram um envio por canal', async () => {
    await inscrever('julia', 'a');
    await inscrever('julia', 'b');
    expect(await notificar('julia', {}, jardim, 'chave-1')).toBe(1);
    expect(await notificar('julia', {}, jardim, 'chave-1')).toBe(0);
    await Promise.all([rodar(), rodar()]);
    // O worker caiu depois de desdobrar e antes de concluir.
    await b.db
      .update(jobs)
      .set({
        status: 'pendente',
        payload: {
          usuarioId: ids.julia,
          categoria: 'encomenda',
          titulo: 'Encomenda',
          corpo: 'Chegou uma encomenda.',
        },
      })
      .where(eq(jobs.chaveUnica, 'chave-1'));
    await rodar();
    expect(emails).toHaveLength(1);
    expect(pushes.map((p) => p.endpoint.at(-1)).sort()).toEqual(['a', 'b']);
    const linhas = await b.db.select().from(notificacoes);
    expect(linhas.map((l) => l.canal).sort()).toEqual(['email', 'push']);
    for (const l of linhas) expect(l.enviadaEm).toEqual(AGORA);
  });

  it('a falha de um aparelho não repete os outros', async () => {
    await inscrever('julia', 'bom');
    await inscrever('julia', 'ruim');
    const enviados: string[] = [];
    let falhar = true;
    canais.push = {
      enviar: async (i) => {
        if (falhar && i.endpoint.endsWith('ruim')) throw new ErroEnvio('push 503', true, false);
        enviados.push(i.endpoint.split('/').at(-1)!);
        return 'enviado';
      },
    };
    await notificar('julia', { canais: ['push'] });
    await rodar();
    falhar = false;
    await rodar(depois(30_000));
    expect(enviados).toEqual(['bom', 'ruim']);
  });

  it('resultado incerto ou queda no meio do envio: não reenvia', async () => {
    canais.email = {
      nome: 'velomail',
      enviar: vi.fn(async () => {
        throw new ErroEnvio('Velomail não respondeu no prazo', true, true);
      }),
    };
    await notificar('julia', { canais: ['email'] });
    await rodar();
    expect((await jobsDoTipo('notificacao.email'))[0]).toMatchObject({
      status: 'morto',
      payload: {},
    });

    await b.db.delete(jobs);
    await notificar('pedro', { canais: ['email'] });
    canais.email = null;
    await rodar();
    // Outro worker marcou o envio e caiu; o lease venceu.
    const preso = (await pegarJob(b.db, ['notificacao.email'], AGORA, criarLog()))!;
    await b.db
      .update(jobs)
      .set({ payload: { ...preso.payload, envioIniciado: 'smtp' } })
      .where(eq(jobs.id, preso.id));
    canais.email = { nome: 'smtp', enviar: async (m) => void emails.push(m) };
    await rodar(depois(LEASE_MS + 1));
    expect(emails).toEqual([]);
    expect((await jobsDoTipo('notificacao.email'))[0]!.status).toBe('morto');
  });
});

describe('preferências e horário de silêncio', () => {
  const silencio = { inicio: '22:00', fim: '07:00' };

  it('respeita os canais escolhidos por categoria', async () => {
    await b.db.update(usuarios).set({ telefone: '11987654321' }).where(eq(usuarios.id, ids.julia!));
    await inscrever('julia', 'a');
    await preferir('julia', { categorias: { encomenda: ['whatsapp'], cobranca: [] }, silencio });
    await notificar('julia');
    await notificar('julia', { categoria: 'cobranca' });
    await notificar('julia', { canais: ['email'] });
    await rodar();
    expect([emails, pushes]).toEqual([[], []]);
    expect(whats).toEqual([
      { telefone: '11987654321', texto: 'Encomenda\n\nChegou uma encomenda.' },
    ]);
    const p = { categorias: {}, silencio };
    expect(canaisPermitidos(p, 'cobranca')).toEqual(['email', 'push']);
    expect(canaisPermitidos(p, 'cobranca', ['whatsapp'])).toEqual(['whatsapp']);
  });

  it('quem desligou o canal depois do desdobramento não recebe', async () => {
    const enviador = canais.email;
    canais.email = null;
    await notificar('julia');
    await rodar();
    await preferir('julia', { categorias: { encomenda: [] }, silencio });
    canais.email = enviador;
    await rodar();
    expect(emails).toEqual([]);
  });

  it('adia o não urgente para as 7h sem gastar tentativa; o urgente sai na hora', async () => {
    const noite = new Date('2026-11-14T02:30:00Z'); // 23:30 em São Paulo
    await notificar('julia', { canais: ['email'] });
    await notificar('pedro', { canais: ['email'], urgente: true });
    await notificar('antonio', { canais: ['email'], categoria: 'seguranca' });
    await rodar(noite);
    expect(emails.map((e) => e.para).sort()).toEqual([
      'antonio@kondify.test',
      'pedro@kondify.test',
    ]);
    const sete = new Date('2026-11-14T10:00:00Z');
    const [adiado] = await b.db.select().from(jobs).where(eq(jobs.status, 'pendente'));
    expect(adiado).toMatchObject({ tentativas: 0, executarEm: sete });
    await rodar(sete);
    expect(emails).toHaveLength(3);
  });

  it('calcula o fim do silêncio nas bordas, e horário inválido vale o padrão', () => {
    const as = (hora: string) => new Date(`2026-11-13T${hora}:00Z`);
    expect(fimDoSilencio(silencio, as('00:59'))).toBeNull(); // 21:59
    expect(fimDoSilencio(silencio, as('01:00'))).toEqual(as('10:00')); // 22:00 → 07:00
    expect(fimDoSilencio(silencio, as('09:59'))).toEqual(as('10:00'));
    expect(fimDoSilencio(silencio, as('10:00'))).toBeNull(); // 07:00
    expect(fimDoSilencio({ inicio: '12:00', fim: '14:00' }, as('15:30'))).toEqual(as('17:00'));
    expect(fimDoSilencio({ inicio: '08:00', fim: '08:00' }, as('11:00'))).toBeNull();
    expect(fimDoSilencio({ inicio: 'x', fim: '99:99' }, as('01:00'))).toEqual(as('10:00'));
  });

  it('aviso fora da validade é descartado', async () => {
    await notificar('julia', { validoAteDia: '2026-11-12' });
    await notificar('julia', { validoAteDia: '2026-11-13', canais: ['email'] });
    const enviador = canais.email;
    canais.email = null;
    await rodar();
    canais.email = enviador;
    await rodar(depois(86_400_000));
    expect(emails).toEqual([]);
    expect(await jobsDoTipo('notificacao.email')).toHaveLength(1);
  });
});

describe('Web Push', () => {
  const vapid = { subject: 'mailto:a@k.test', publicKey: 'x', privateKey: 'y' };

  it('inscrição expirada (404/410) ou de host desconhecido é removida', async () => {
    for (const status of [404, 410]) {
      const enviar = vi.fn(async () => {
        throw Object.assign(new Error('x'), { statusCode: status });
      });
      canais.push = criarEnviadorPush(vapid, enviar as never);
      await inscrever('julia', `expirada-${status}`);
      await notificar('julia', { canais: ['push'] });
      await rodar();
      expect(enviar).toHaveBeenCalledTimes(1);
      expect(await b.db.select().from(inscricoesPush)).toEqual([]);
    }
    const enviar = vi.fn();
    canais.push = criarEnviadorPush(vapid, enviar);
    for (const endpoint of [
      'http://fcm.googleapis.com/x',
      'https://169.254.169.254/latest/meta-data',
      'https://fcm.googleapis.com.invasor.test/x',
      'https://fcm.googleapis.com@invasor.test/x',
    ])
      await b.db
        .insert(inscricoesPush)
        .values({ usuarioId: ids.julia!, endpoint, p256dh: 'p', auth: 'a' });
    await notificar('julia', { canais: ['push'] });
    await rodar();
    expect(enviar).not.toHaveBeenCalled();
    expect(await b.db.select().from(inscricoesPush)).toEqual([]);
    const linhas = await b.db.select().from(notificacoes);
    expect(linhas.every((l) => l.enviadaEm === null)).toBe(true);
  });

  it('falha temporária mantém a inscrição e repete', async () => {
    canais.push = criarEnviadorPush(
      vapid,
      vi.fn(async () => {
        throw Object.assign(new Error('x'), { statusCode: 429 });
      }) as never,
    );
    await inscrever('julia', 'a');
    await notificar('julia', { canais: ['push'] });
    const log = criarLog();
    await rodar(AGORA, log);
    expect(await b.db.select().from(inscricoesPush)).toHaveLength(1);
    expect((await jobsDoTipo('notificacao.push'))[0]).toMatchObject({
      status: 'falhou',
      ultimoErro: 'push 429',
    });
    expect(log.linhas.join()).not.toContain('fcm.googleapis.com');
  });

  it('sem chaves ou com chaves inválidas, o push fica desligado', () => {
    const log = criarLog();
    expect(criarEnviadorPushDoAmbiente({}, log)).toBeNull();
    const env = { VAPID_PUBLIC_KEY: 'publica-ruim', VAPID_PRIVATE_KEY: 'privada-ruim' };
    expect(criarEnviadorPushDoAmbiente(env, log)).toBeNull();
    expect(log.linhas).toHaveLength(2);
    expect(log.linhas.join()).not.toContain('ruim');
    const { publicKey, privateKey } = generateVAPIDKeys();
    expect(
      criarEnviadorPushDoAmbiente(
        { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey },
        log,
      ),
    ).not.toBeNull();
    expect(log.linhas).toHaveLength(2);
  });
});

describe('WhatsApp', () => {
  const env = {
    EVOLUTION_URL: 'https://evo.test/api/',
    EVOLUTION_API_KEY: 'chave-evo',
    EVOLUTION_INSTANCIA: 'kondify/1',
  };

  it('desligado sem configuração completa ou sem https', () => {
    const log = criarLog();
    for (const chave of Object.keys(env))
      expect(criarEnviadorWhatsapp({ ...env, [chave]: '' }, log)).toBeNull();
    expect(log.linhas).toEqual([]);
    for (const url of ['http://evo.test', 'https://u:senha@evo.test', 'nada'])
      expect(criarEnviadorWhatsapp({ ...env, EVOLUTION_URL: url }, log)).toBeNull();
    expect(log.linhas).toHaveLength(3);
    expect(log.linhas.join()).not.toMatch(/evo\.test|senha@|chave-evo/);
  });

  it('envia para a instância configurada e classifica as falhas', async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response('{}', { status: 201 }));
    const w = criarEnviadorWhatsapp(env, criarLog(), f as never)!;
    await w.enviar('(11) 98765-4321', 'oi');
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://evo.test/api/message/sendText/kondify%2F1');
    expect(init).toMatchObject({ redirect: 'manual', headers: { apikey: 'chave-evo' } });
    expect(JSON.parse(init.body as string)).toEqual({ number: '5511987654321', text: 'oi' });
    f.mockResolvedValueOnce(new Response('11987654321', { status: 429 }));
    await expect(w.enviar('11987654321', 'oi')).rejects.toMatchObject({
      message: 'WhatsApp 429',
      temporaria: true,
    });
    await expect(w.enviar('123', 'oi')).rejects.toMatchObject({ temporaria: false });
    expect(numeroWhatsapp('5511987654321')).toBe('5511987654321');
    expect(numeroWhatsapp('999987654321')).toBeNull();
  });
});

describe('e-mail do aviso (A13)', () => {
  const corpoMal = '<script>alert(1)</script>\nMotivo: <img src=x onerror=1>';

  it('usa o modelo único: logo, condomínio, botão da tela certa e HTML escapado', async () => {
    await b.db.update(usuarios).set({ nome: '<b>Júlia</b>' }).where(eq(usuarios.id, ids.julia!));
    await notificar('julia', {
      canais: ['email', 'push'],
      titulo: 'Notificação <i>do</i> condomínio',
      corpo: 'Há uma notificação do condomínio.',
      corpoEmail: corpoMal,
      caminho: '/m/multas',
    });
    await inscrever('julia', 'cel');
    await rodar();
    expect(emails).toHaveLength(1);
    const m = emails[0]!;
    expect(m.para).toBe('julia@kondify.test');
    expect(m.assunto).toMatch(/^Notificação <i>do<\/i> condomínio \| .*Jardim/);
    expect(m.html).toContain('src="https://app.test/emails/logo-v1.png"');
    expect(m.html).toContain('href="https://app.test/m/multas"');
    expect(m.texto).toContain('https://app.test/m/multas');
    expect(m.html).not.toMatch(/<script|<img src=x|<b>Júlia/);
    expect(m.html).toContain('&lt;b&gt;Júlia&lt;/b&gt;');
    expect(m.texto).toContain('Perfil > Notificações');
    // O push continua curto e neutro, e abre a mesma tela.
    expect(JSON.parse(pushes[0]!.payload)).toMatchObject({
      corpo: 'Há uma notificação do condomínio.',
      url: '/m/multas',
    });
    // O payload com o texto sai depois do envio.
    expect((await jobsDoTipo('notificacao.email'))[0]!.payload).toEqual({});
    await b.db.update(usuarios).set({ nome: 'Julia' }).where(eq(usuarios.id, ids.julia!));
  });

  it('job antigo, sem caminho nem obrigatório, continua indo, com o botão do início', async () => {
    await b.db.insert(jobs).values({
      tipo: 'notificacao.enviar',
      condominioId: jardim,
      chaveUnica: 'antigo:1',
      payload: { usuarioId: ids.julia, categoria: 'comunicado', titulo: 'Aviso', corpo: 'Texto.' },
      executarEm: AGORA,
    });
    await rodar();
    expect(emails).toHaveLength(1);
    expect(emails[0]!.html).toContain('href="https://app.test/inicio"');
  });

  it('recusa caminho fora da lista ou obrigatório inválido, sem enviar', async () => {
    for (const extra of [{ caminho: 'https://mal.example/' }, { obrigatorio: 'sim' }])
      await notificar('julia', extra as Partial<Notificacao>);
    await rodar();
    expect(emails).toEqual([]);
    expect((await jobsDoTipo('notificacao.enviar')).map((j) => j.status)).toEqual([
      'morto',
      'morto',
    ]);
  });

  it('obrigatório: o e-mail vai com a preferência desligada, sem duplicar; os outros canais respeitam', async () => {
    await preferir('julia', {
      categorias: { assembleia: ['whatsapp'] },
      silencio: { inicio: '23:00', fim: '05:00' },
    });
    await b.db.update(usuarios).set({ telefone: '11987654321' }).where(eq(usuarios.id, ids.julia!));
    await inscrever('julia', 'cel');
    const convocacao = {
      categoria: 'assembleia' as const,
      titulo: 'Convocação de assembleia',
      corpo: 'Há uma convocação.',
      caminho: '/m/assembleias' as const,
      obrigatorio: true,
    };
    await notificar('julia', convocacao, jardim, 'conv:1');
    await notificar('julia', convocacao, jardim, 'conv:1');
    await rodar();
    expect(emails).toHaveLength(1);
    expect(emails[0]!.texto).toContain('mesmo com as notificações desligadas');
    expect(pushes).toEqual([]);
    expect(whats).toHaveLength(1);

    // Sem obrigatório, a mesma preferência barra o e-mail.
    await notificar('julia', { ...convocacao, obrigatorio: false });
    await rodar();
    expect(emails).toHaveLength(1);
  });
});
