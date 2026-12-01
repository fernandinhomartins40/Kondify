/** E-mails, comunicados, alertas e auditoria da plataforma no /super (A14). */
import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';

const { acessosSuporte, auditoria, emailsPlataforma, jobs, usuarios } = schema;
let amb: Ambiente;
let admin: string;
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.super);
  admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
});
afterAll(() => amb.fechar());

const comunicado = {
  titulo: 'Novidade',
  texto: 'Linha 1 <b>sem html</b>\nhttps://mal.example',
  publico: { tipo: 'todos' },
};

describe('modelos de e-mail', () => {
  it('prévia com CSP própria, sandbox e dados fictícios; texto e lista', async () => {
    const lista = (await amb.chamar('superModelos', { cookie: admin })).json().itens;
    expect(lista.length).toBeGreaterThanOrEqual(29);
    const r = await amb.chamar('superModeloPrevia', {
      cookie: admin,
      params: { modelo: 'fatura_vencida' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/html/);
    const csp = String(r.headers['content-security-policy']);
    expect(csp).toContain('sandbox');
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('script-src');
    expect(r.body).toContain('Residencial Exemplo');
    expect(r.body).not.toMatch(/<script/i);
    const t = await amb.chamar('superModeloTexto', {
      cookie: admin,
      params: { modelo: 'fatura_vencida' },
    });
    expect(t.json().assunto).toMatch(/^Kondify: /);
    expect(
      (await amb.chamar('superModeloTexto', { cookie: admin, params: { modelo: 'nao_existe' } }))
        .statusCode,
    ).toBe(404);
  });

  it('teste vai só para o e-mail do próprio superadmin', async () => {
    const r = await amb.chamar('superModeloTeste', {
      cookie: admin,
      params: { modelo: 'boas_vindas' },
    });
    expect(r.statusCode).toBe(200);
    const [eu] = await db((tx) => tx.select().from(usuarios).where(eq(usuarios.id, ID.super)));
    const [j] = await db((tx) => tx.select().from(jobs).where(eq(jobs.tipo, 'plataforma.email')));
    expect((j!.payload as { para: string }).para).toBe(eu!.email);
    // O histórico mostra o destinatário mascarado, sem conteúdo nem link.
    const h = (await amb.chamar('superEmails', { cookie: admin })).json().itens;
    expect(h[0].destinatario).toMatch(/^.\*\*\*@/);
    expect(JSON.stringify(h)).not.toMatch(/https?:|<p/);
  });
});

describe('comunicado aos síndicos', () => {
  it('prévia com a quantidade, reautenticação, envio idempotente e só texto escapado', async () => {
    const p = (
      await amb.chamar('superComunicadoPrever', { cookie: admin, corpo: comunicado })
    ).json();
    expect(p.destinatarios).toBeGreaterThanOrEqual(1);
    const semReauth = await sessaoDe(amb, ID.super, { doisFatores: true });
    const corpo = { ...comunicado, destinatariosConfirmados: p.destinatarios, chave: randomUUID() };
    expect(
      (await amb.chamar('superComunicadoEnviar', { cookie: semReauth, corpo })).json().codigo,
    ).toBe('reautenticar');
    // Quantidade diferente da prévia: recusa.
    expect(
      (
        await amb.chamar('superComunicadoEnviar', {
          cookie: admin,
          corpo: { ...corpo, destinatariosConfirmados: p.destinatarios + 1 },
        })
      ).statusCode,
    ).toBe(409);
    const [a, b] = await Promise.all([
      amb.chamar('superComunicadoEnviar', { cookie: admin, corpo }),
      amb.chamar('superComunicadoEnviar', { cookie: admin, corpo }),
    ]);
    expect(a.statusCode, a.body).toBe(200);
    expect(b.json().id).toBe(a.json().id);
    const fila = await db((tx) =>
      tx.select().from(jobs).where(eq(jobs.tipo, 'plataforma.comunicado')),
    );
    expect(fila).toHaveLength(1);
    expect((await amb.chamar('superComunicados', { cookie: admin })).json().itens).toHaveLength(1);
  });
});

describe('alertas e auditoria', () => {
  it('só as categorias não críticas desligam', async () => {
    expect(
      (await amb.chamar('superAlertasSalvar', { cookie: admin, corpo: { desligadas: ['backup'] } }))
        .statusCode,
    ).toBe(400);
    const r = await amb.chamar('superAlertasSalvar', {
      cookie: admin,
      corpo: { desligadas: ['novo_cliente'] },
    });
    const cats = Object.fromEntries(
      r.json().categorias.map((c: { id: string; ativa: boolean }) => [c.id, c.ativa]),
    );
    expect(cats).toMatchObject({ novo_cliente: false, backup: true });
  });

  it('CSV da auditoria só com a plataforma e protegido contra fórmula', async () => {
    await db((tx) =>
      tx.insert(auditoria).values([
        {
          usuarioId: ID.super,
          acao: 'super.teste',
          entidade: 'x',
          entidadeId: '=1+1',
          depois: { motivo: '@cmd' },
        },
        {
          condominioId: ID.jardim,
          usuarioId: ID.carlos,
          acao: 'lancamento.criado',
          entidade: 'lancamento',
        },
      ]),
    );
    const r = (await amb.chamar('superAuditoriaCsv', { cookie: admin })).json();
    expect(r.conteudo).toContain(`"'=1+1"`);
    expect(r.conteudo).not.toContain('lancamento.criado');
  });

  it('o síndico sabe uma vez quando o suporte começa a usar o acesso', async () => {
    await db((tx) =>
      tx.insert(acessosSuporte).values({
        condominioId: ID.jardim,
        concedidoPor: ID.carlos,
        motivo: 'Ajuda',
        expiraEm: new Date(amb.relogio.agora().getTime() + 3_600_000),
      }),
    );
    for (const _ of [1, 2])
      expect(
        (await amb.chamar('blocosListar', { cookie: admin, condominio: ID.jardim })).statusCode,
      ).toBe(200);
    const e = await db((tx) =>
      tx.select().from(emailsPlataforma).where(like(emailsPlataforma.tipo, 'suporte_usado')),
    );
    expect(e).toHaveLength(1);
  });
});
