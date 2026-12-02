import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '@kondify/db';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { IDS_CONDOMINIOS_DEMO } from '@kondify/db/seed';
import { avisarEmailsPendentes, criarCanais, criarHandlers } from '../src/canais.js';
import {
  criarEnviadorSmtp,
  criarEnviadorVelomail,
  erroSmtp,
  separarRemetente,
  URL_VELOMAIL,
  type EnviadorEmail,
} from '../src/email.js';
import { processarFila } from '../src/fila.js';
import { limparPayloadsMortos } from '../src/jobs/limpeza.js';
import { AGORA, criarLog, depois, inserirJob, lerJob, semCanais } from './apoio.js';

const LINK = 'https://www.kondify.com.br/recuperar/token-muito-secreto';
const PARA = 'julia@kondify.test';
const mensagem = { para: PARA, assunto: 'Redefinir senha', html: `<a>${LINK}</a>`, texto: LINK };
const CHAVE = 'chave-falsa-de-teste';

let b: BancoTeste;
beforeAll(async () => {
  b = await criarBancoTeste();
});
afterAll(() => b.fechar());
beforeEach(async () => {
  await b.db.delete(schema.jobs);
});

const resposta = (status: number, corpo: unknown = {}) =>
  new Response(JSON.stringify(corpo), { status });
const velomail = (f: () => Promise<Response>) =>
  criarEnviadorVelomail({
    apiKey: CHAVE,
    remetente: 'Kondify <n@k.test>',
    fetch: f as typeof fetch,
  });
const enviar = async (email: EnviadorEmail, log = criarLog(), agora = AGORA) => {
  await processarFila({
    db: b.db,
    log,
    handlers: criarHandlers(b.db, { ...semCanais, email }),
    agora: () => agora,
  });
  return log;
};
const novo = (extra = {}) =>
  inserirJob(b.db, { tipo: 'email.enviar', payload: { ...mensagem, ...extra } });
const semDadosSensiveis = (texto: string) => {
  for (const s of [LINK, 'token-muito-secreto', PARA, 'julia', CHAVE])
    expect(texto).not.toContain(s);
};

describe('Velomail', () => {
  it('envia sem rastreio, sem seguir redirecionamento, e apaga o payload', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => resposta(201, { message_id: 'm' }));
    const id = await novo();
    const log = await enviar(velomail(f as never));
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(URL_VELOMAIL);
    expect(new URL(url).protocol).toBe('https:');
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect((init.headers as Record<string, string>)['x-api-key']).toBe(CHAVE);
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'n@k.test',
      from_name: 'Kondify',
      to: PARA,
      subject: mensagem.assunto,
      html: mensagem.html,
      text: LINK,
      tracking_enabled: false,
    });
    expect(await lerJob(b.db, id)).toMatchObject({ status: 'concluido', payload: {} });
    semDadosSensiveis(log.linhas.join());
  });

  it('4xx que recusa a mensagem não repete e apaga o payload', async () => {
    for (const status of [400, 413, 422]) {
      const id = await novo();
      const log = await enviar(
        velomail(async () => resposta(status, { error: `inválido: ${PARA} ${LINK}` })),
      );
      const j = await lerJob(b.db, id);
      expect(j).toMatchObject({ status: 'morto', tentativas: 1, payload: {} });
      expect(j.ultimoErro).toBe(`Velomail ${status}`);
      semDadosSensiveis(log.linhas.join() + j.ultimoErro);
    }
  });

  it('chave, limite, indisponibilidade, erro do servidor e redirecionamento são temporários', async () => {
    for (const status of [302, 401, 403, 429, 500, 502, 503]) {
      const id = await novo();
      const log = await enviar(
        velomail(async () =>
          status === 302
            ? new Response(null, { status, headers: { location: 'https://outro.test' } })
            : resposta(status, { code: 'RATE_LIMIT_EXCEEDED', error: PARA }),
        ),
      );
      const j = await lerJob(b.db, id);
      expect(j).toMatchObject({ status: 'falhou', tentativas: 1, executarEm: depois(30_000) });
      expect(j.payload).toMatchObject(mensagem);
      // Só o resultado incerto (5xx que não seja 503) prende o job ao provedor.
      expect('envioIniciado' in (j.payload as object)).toBe([500, 502].includes(status));
      semDadosSensiveis(log.linhas.join() + j.ultimoErro);
    }
  });

  it('código de erro fora do formato esperado não vai para o banco', async () => {
    const id = await novo();
    await enviar(velomail(async () => resposta(429, { code: `limite de ${PARA}` })));
    expect((await lerJob(b.db, id)).ultimoErro).toBe('Velomail 429');
  });

  it('estoura o prazo de verdade quando o servidor não responde', async () => {
    const lento = criarEnviadorVelomail({
      apiKey: CHAVE,
      remetente: 'n@k.test',
      prazoMs: 5,
      fetch: ((_u: string, init: RequestInit) =>
        new Promise((_r, rejeitar) => {
          init.signal!.addEventListener('abort', () => rejeitar(init.signal!.reason));
        })) as never,
    });
    await expect(lento.enviar(mensagem)).rejects.toMatchObject({
      message: 'Velomail não respondeu no prazo',
      temporaria: true,
      incerto: true,
    });
  });

  it('prazo estourado: repete só pelo Velomail, nunca pelo SMTP', async () => {
    const estourou = vi.fn(async () => {
      throw new DOMException('prazo', 'TimeoutError');
    });
    const smtp = { nome: 'smtp' as const, enviar: vi.fn(async () => {}) };
    const id = await novo();
    const ok = await novo();
    await enviar(velomail(estourou));
    expect(await lerJob(b.db, id)).toMatchObject({
      status: 'falhou',
      payload: { envioIniciado: 'velomail' },
    });

    // Mesmo provedor: repete. Uma recusa agora não torna certa a tentativa anterior.
    const t2 = depois(30_000);
    const recusou = vi.fn(async () => resposta(429));
    await enviar(velomail(recusou), criarLog(), t2);
    expect(recusou).toHaveBeenCalledTimes(2);
    expect((await lerJob(b.db, id)).payload).toMatchObject({ envioIniciado: 'velomail' });

    // A configuração mudou para SMTP: não reenvia e apaga o conteúdo.
    const t3 = depois(60_000, t2);
    await enviar(smtp, criarLog(), t3);
    expect(smtp.enviar).not.toHaveBeenCalled();
    for (const j of [id, ok])
      expect(await lerJob(b.db, j)).toMatchObject({ status: 'morto', payload: {} });
  });

  it('falha certa (sem conexão) pode sair depois por outro provedor configurado', async () => {
    const id = await novo();
    await enviar(
      velomail(async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      }),
    );
    expect(await lerJob(b.db, id)).toMatchObject({ status: 'falhou', payload: mensagem });
    const smtp = { nome: 'smtp' as const, enviar: vi.fn(async () => {}) };
    await enviar(smtp, criarLog(), depois(30_000));
    expect(smtp.enviar).toHaveBeenCalledTimes(1);
    expect((await lerJob(b.db, id)).status).toBe('concluido');
  });

  it('mais de um destinatário ou payload incompleto: nem chega ao provedor', async () => {
    const f = vi.fn(async () => resposta(200));
    const ids = [
      await novo({ para: 'a@k.test,b@k.test' }),
      await novo({ para: 'a@k.test\r\nBcc: b@k.test' }),
      await novo({ html: 1 }),
    ];
    await enviar(velomail(f));
    expect(f).not.toHaveBeenCalled();
    for (const id of ids)
      expect(await lerJob(b.db, id)).toMatchObject({ status: 'morto', payload: {} });
  });
});

describe('SMTP', () => {
  const smtp = { host: 'x', porta: 587, usuario: '', senha: '', remetente: 'n@k.test' };

  it('classifica as falhas sem levar a mensagem do servidor', async () => {
    const casos: [object, boolean, boolean][] = [
      [{ code: 'EAUTH', responseCode: 535 }, true, false],
      [{ code: 'EENVELOPE', responseCode: 550 }, false, false],
      [{ code: 'EENVELOPE', responseCode: 451 }, true, false],
      [{ code: 'EMESSAGE', responseCode: 554 }, false, false],
      [{ code: 'EENVELOPE' }, false, false],
      [{ code: 'ESOCKET', syscall: 'connect' }, true, false],
      [{ code: 'ECONNECTION' }, true, true],
      [{ code: 'ETIMEDOUT' }, true, true],
    ];
    for (const [erro, temporaria, incerto] of casos)
      expect(erroSmtp(erro)).toMatchObject({ temporaria, incerto });
    const sendMail = vi.fn(async () => {
      throw Object.assign(new Error(`550 ${PARA}`), { responseCode: 550 });
    });
    await expect(
      criarEnviadorSmtp(smtp, { sendMail } as never).enviar(mensagem),
    ).rejects.toMatchObject({ message: 'SMTP 550', temporaria: false });
  });
});

describe('configuração do e-mail', () => {
  it('Velomail, senão SMTP, senão nenhum', () => {
    const log = criarLog();
    const env = { VELOMAIL_API_KEY: CHAVE, SMTP_HOST: 'smtp.exemplo.test' };
    expect(criarCanais(env, log).email?.nome).toBe('velomail');
    expect(criarCanais({ SMTP_HOST: 'smtp.exemplo.test' }, log).email?.nome).toBe('smtp');
    expect(criarCanais({ VELOMAIL_API_KEY: '', SMTP_HOST: '' }, log).email).toBeNull();
    semDadosSensiveis(log.linhas.join());
  });

  it('separa o remetente', () => {
    expect(separarRemetente('"Kondify" <n@k.test>')).toEqual({
      email: 'n@k.test',
      nome: 'Kondify',
    });
    expect(separarRemetente(' n@k.test ')).toEqual({ email: 'n@k.test', nome: null });
    expect(separarRemetente('<n@k.test>')).toEqual({ email: 'n@k.test', nome: null });
  });

  it('sem provedor: e-mails ficam pendentes, sem gastar tentativa, e o log só traz o total', async () => {
    const id = await novo();
    const log = criarLog();
    const canais = criarCanais({}, log);
    const deps = { db: b.db, log, handlers: criarHandlers(b.db, canais), agora: () => AGORA };
    expect(await processarFila(deps)).toBe(0);
    await avisarEmailsPendentes(b.db, canais, log);
    expect(await lerJob(b.db, id)).toMatchObject({
      status: 'pendente',
      tentativas: 0,
      payload: mensagem,
    });
    expect(log.linhas.at(-1)).toContain('"pendentes":1');
    semDadosSensiveis(log.linhas.join());
  });
});

describe('retenção do dead-letter', () => {
  it('apaga o payload de e-mails e notificações mortos há mais de 24 h, e só deles', async () => {
    const dia = 86_400_000;
    const morto = (tipo: string, horas: number, status: 'morto' | 'falhou' = 'morto') =>
      inserirJob(b.db, {
        tipo,
        status,
        payload: mensagem,
        atualizadoEm: depois(-horas * 3_600_000),
      });
    const apagados = [await morto('email.enviar', 25), await morto('notificacao.enviar', 25)];
    const mantidos = [
      await morto('email.enviar', 23),
      await morto('email.enviar', 25, 'falhou'),
      await morto('bancos.registrar', 25),
    ];
    expect(await limparPayloadsMortos(b.db, AGORA)).toBe(2);
    expect(await limparPayloadsMortos(b.db, AGORA)).toBe(0);
    for (const id of apagados)
      expect(await lerJob(b.db, id)).toMatchObject({
        payload: {},
        atualizadoEm: depois(-dia - 3_600_000),
      });
    for (const id of mantidos) expect((await lerJob(b.db, id)).payload).toEqual(mensagem);
  });
});

describe('contas de demonstração', () => {
  it('descarta e-mails para endereços .test sem chamar o provedor', async () => {
    const { ignorarDominioTeste } = await import('../src/email.js');
    const enviar = vi.fn(async () => {});
    const e = ignorarDominioTeste({ nome: 'velomail', enviar });
    await e.enviar({ ...mensagem, para: 'demo.a101@kondify.test' });
    expect(enviar).not.toHaveBeenCalled();
    await e.enviar({ ...mensagem, para: 'alguem@exemplo.com.br' });
    expect(enviar).toHaveBeenCalledOnce();
  });

  it('descarta e-mail de condomínio da demonstração para endereço real (D58)', async () => {
    const { bloqueadoNaDemo, handlerEmail } = await import('../src/email.js');
    const enviar = vi.fn(async () => {});
    const job = {
      id: 'x',
      tipo: 'email.enviar',
      payload: { ...mensagem, para: 'alguem@exemplo.com.br' },
      condominioId: IDS_CONDOMINIOS_DEMO[0]!,
      tentativas: 0,
      maxTentativas: 8,
      bloqueadoAte: AGORA,
    };
    await handlerEmail({ nome: 'velomail', enviar })(job, {} as never);
    expect(enviar).not.toHaveBeenCalled();
    expect(bloqueadoNaDemo(job, 'demo.a101@kondify.test')).toBe(false);
    expect(bloqueadoNaDemo({ ...job, condominioId: null }, 'alguem@exemplo.com.br')).toBe(false);
  });
});
