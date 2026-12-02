/**
 * E-mails da conta de ponta a ponta (A13): o e-mail sai da fila, o link é lido no HTML e no texto,
 * a rota correspondente conclui a ação e depois vêm login, uso único, prazo e link adulterado.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { emailCadastroExistente } from '@kondify/shared/emails';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import {
  ID,
  SENHA,
  ativarTotp,
  codigoAtual,
  cookieDe,
  criarAmbiente,
  definirSenha,
  ipNovo,
  linkDoEmail,
  sessaoDe,
  type Ambiente,
} from './ajuda.js';
import { enfileirarEmail } from '../src/servicos/authEmail.js';

const A101 = idFixo('unidade:jardim:0:101');
const FRACA = '1234567890';
const NOVA = 'outra frase longa 2026';

let amb: Ambiente;
beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.carlos);
});
// Sessão nova a cada chamada: os testes adiantam o relógio além das 12 h da gestão.
const carlos = () => sessaoDe(amb, ID.carlos, { doisFatores: true });
afterAll(() => amb.fechar());

const ultimo = async (para: string) => {
  const e = (await amb.emails(para)).at(-1);
  if (!e) throw new Error(`nenhum e-mail para ${para}`);
  return e;
};
const tokenDo = (link: string) => link.split('/').at(-1)!;
const adulterar = (t: string) => `${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`;
const entrar = (email: string, senha: string) =>
  amb.chamar('authEntrar', { corpo: { email, senha }, ip: ipNovo() });
const redefinir = (token: string, senha: string) =>
  amb.chamar('authRedefinir', { corpo: { token, senha }, ip: ipNovo() });

describe('recuperação de senha', () => {
  it('link do e-mail cria a senha uma vez; senha fraca, prazo e adulteração são recusados', async () => {
    await definirSenha(amb, ID.julia);
    const para = 'julia@kondify.test';
    await amb.chamar('authRecuperar', { corpo: { email: para }, ip: ipNovo() });
    const e = await ultimo(para);
    expect(e.assunto).toBe('Crie uma nova senha no Kondify');
    expect(e.condominioId).toBeNull();
    const link = linkDoEmail(e, /\/recuperar\//);
    expect(link.startsWith(`${amb.config.appUrl}/recuperar/`)).toBe(true);
    const token = tokenDo(link);

    expect((await redefinir(adulterar(token), NOVA)).statusCode).toBe(400);
    expect((await redefinir(token, FRACA)).statusCode).toBe(400);
    expect((await redefinir(token, NOVA)).statusCode).toBe(200);
    expect((await redefinir(token, `${NOVA}!`)).statusCode).toBe(400);
    expect((await entrar(para, NOVA)).json()).toMatchObject({ etapa: 'ok' });
    expect((await entrar(para, SENHA)).statusCode).toBe(401);
    // Quem já tinha senha recebe o aviso de segurança, sem link de troca nem token.
    const aviso = await ultimo(para);
    expect(aviso.assunto).toBe('Sua senha do Kondify foi alterada');
    expect(aviso.texto).not.toContain(token);

    await amb.chamar('authRecuperar', { corpo: { email: para }, ip: ipNovo() });
    const vencido = tokenDo(linkDoEmail(await ultimo(para), /\/recuperar\//));
    amb.relogio.avancar(61 * 60_000);
    expect((await redefinir(vencido, NOVA)).statusCode).toBe(400);
  });

  it('e-mail sem conta ou de conta excluída não recebe nada', async () => {
    const antes = (await amb.emails()).length;
    await amb.chamar('authRecuperar', { corpo: { email: 'ninguem@kondify.test' }, ip: ipNovo() });
    expect(await amb.emails()).toHaveLength(antes);
  });
});

describe('cadastro com confirmação de e-mail', () => {
  it('o link confirma o e-mail e cria a senha; o pedido repetido só avisa, sem link', async () => {
    const para = 'nova.conta@kondify.test';
    const r = await amb.chamar('authCadastrar', {
      corpo: { nome: 'Nova Conta', email: para, aceiteTermos: true },
      ip: ipNovo(),
    });
    expect(r.statusCode, r.body).toBe(200);
    const e = await ultimo(para);
    expect(e.assunto).toBe('Confirme seu e-mail no Kondify');
    expect(e.html).not.toContain('Nova Conta');
    const token = tokenDo(linkDoEmail(e, /\/cadastro\//));
    expect((await redefinir(adulterar(token), NOVA)).statusCode).toBe(400);
    expect((await redefinir(token, FRACA)).statusCode).toBe(400);
    expect((await redefinir(token, NOVA)).statusCode).toBe(200);
    expect((await redefinir(token, NOVA)).statusCode).toBe(400);
    expect((await entrar(para, NOVA)).json()).toMatchObject({ etapa: 'ok' });
    // A primeira senha não gera o aviso de senha alterada.
    expect((await amb.emails(para)).map((x) => x.assunto)).toEqual([
      'Confirme seu e-mail no Kondify',
    ]);

    const deNovo = await amb.chamar('authCadastrar', {
      corpo: { nome: 'Outra Pessoa', email: para, aceiteTermos: true },
      ip: ipNovo(),
    });
    expect(deNovo.json()).toEqual(r.json());
    const existente = await ultimo(para);
    expect(existente.assunto).toBe('Pedido de cadastro no Kondify');
    expect(linkDoEmail(existente, /\/recuperar/)).toBe(`${amb.config.appUrl}/recuperar`);
    expect(existente.html).not.toContain('Outra Pessoa');
  });

  it('o link do cadastro vence em 24 horas', async () => {
    const para = 'vence.cadastro@kondify.test';
    await amb.chamar('authCadastrar', {
      corpo: { nome: 'Vence', email: para, aceiteTermos: true },
      ip: ipNovo(),
    });
    const token = tokenDo(linkDoEmail(await ultimo(para), /\/cadastro\//));
    amb.relogio.avancar(24 * 60 * 60_000 + 1);
    expect((await redefinir(token, NOVA)).statusCode).toBe(400);
  });
});

describe('convites', () => {
  const convidar = async (corpo: Record<string, unknown>) =>
    amb.chamar('conviteCriar', { cookie: await carlos(), condominio: ID.jardim, corpo });
  const aceitar = (token: string, senha = NOVA) =>
    amb.chamar('authConviteAceitar', {
      corpo: { token, nome: 'Convidada', senha, aceiteTermos: true },
      ip: ipNovo(),
    });

  it('morador: o link do e-mail abre o convite, cria a conta e vale uma vez', async () => {
    const para = 'convite.morador@kondify.test';
    const r = await convidar({
      nome: 'Convidada <b>Moradora</b>',
      email: para,
      papel: 'morador',
      subtipo: 'proprietario',
      unidadeId: A101,
    });
    expect(r.statusCode, r.body).toBe(200);
    const e = await ultimo(para);
    expect(e.condominioId).toBe(ID.jardim);
    expect(e.html).toContain('Convidada &lt;b&gt;Moradora&lt;/b&gt;');
    expect(e.texto).toMatch(/cobranças/);
    const token = tokenDo(linkDoEmail(e, /\/convite\//));
    expect((await amb.chamar('authConviteInfo', { params: { token } })).statusCode).toBe(200);
    expect(
      (await amb.chamar('authConviteInfo', { params: { token: adulterar(token) } })).statusCode,
    ).toBe(400);
    expect((await aceitar(token, FRACA)).statusCode).toBe(400);
    const ok = await aceitar(token);
    expect(ok.json()).toMatchObject({ etapa: 'ok' });
    expect((await amb.chamar('me', { cookie: cookieDe(ok) })).statusCode).toBe(200);
    expect((await aceitar(token)).statusCode).toBe(400);
    expect((await entrar(para, NOVA)).json()).toMatchObject({ etapa: 'ok' });
    // Repetir o convite (409) não manda outro e-mail.
    const antes = (await amb.emails(para)).length;
    expect(
      (
        await convidar({
          nome: 'X',
          email: para,
          papel: 'morador',
          subtipo: 'proprietario',
          unidadeId: A101,
        })
      ).statusCode,
    ).toBe(200);
    expect(await amb.emails(para)).toHaveLength(antes + 1);
    expect(
      (
        await convidar({
          nome: 'X',
          email: para,
          papel: 'morador',
          subtipo: 'proprietario',
          unidadeId: A101,
        })
      ).statusCode,
    ).toBe(409);
    expect(await amb.emails(para)).toHaveLength(antes + 1);
  });

  it('gestão: o texto avisa do 2FA; vencido em 7 dias não vale', async () => {
    const para = 'convite.conselho@kondify.test';
    expect(
      (await convidar({ nome: 'Conselheira', email: para, papel: 'conselheiro' })).statusCode,
    ).toBe(200);
    const e = await ultimo(para);
    expect(e.texto).toContain('verificação em duas etapas');
    const token = tokenDo(linkDoEmail(e, /\/convite\//));
    const ok = await aceitar(token);
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await entrar(para, NOVA)).statusCode).toBe(200);

    const outro = 'convite.vencido@kondify.test';
    await convidar({ nome: 'Vencido', email: outro, papel: 'contador' });
    const vencido = tokenDo(linkDoEmail(await ultimo(outro), /\/convite\//));
    amb.relogio.avancar(7 * 24 * 60 * 60_000 + 1);
    expect((await aceitar(vencido)).statusCode).toBe(400);
  });

  it('o link manual não grava e-mail na fila', async () => {
    const para = 'convite.manual@kondify.test';
    const r = await convidar({ nome: 'Manual', email: para, papel: 'porteiro', gerarLink: true });
    expect(r.statusCode, r.body).toBe(200);
    expect(await amb.emails(para)).toEqual([]);
  });

  it('prestador: o link do e-mail cria o acesso, vale uma vez e não serve adulterado', async () => {
    const hoje = diaEmSaoPaulo(amb.relogio.agora());
    const c = await amb.chamar('cotacaoCriar', {
      cookie: await carlos(),
      condominio: ID.jardim,
      corpo: {
        titulo: 'Troca do portão',
        descricao: 'Portão novo.',
        prazoResposta: somarDias(hoje, 5),
        itens: [{ descricao: 'Portão', quantidade: 1 }],
      },
    });
    expect(c.statusCode, c.body).toBe(200);
    const para = 'prestador.fluxo@kondify.test';
    const r = await amb.chamar('cotacaoConvidar', {
      cookie: await carlos(),
      condominio: ID.jardim,
      params: { id: c.json().id },
      corpo: { novo: { nome: 'Portões <i>Ltda</i>', email: para } },
    });
    expect(r.statusCode, r.body).toBe(200);
    const e = await ultimo(para);
    expect(e.assunto).toBe('Pedido de cotação: Troca do portão');
    expect(e.condominioId).toBe(ID.jardim);
    const token = tokenDo(linkDoEmail(e, /\/prestador\/convite\//));
    const cadastrar = (t: string) =>
      amb.chamar('pCadastro', {
        ip: ipNovo(),
        corpo: {
          token: t,
          email: para,
          nome: 'Portões Ltda',
          documento: '11.222.333/0001-81',
          telefone: '11987654321',
          senha: NOVA,
          aceiteTermos: true,
        },
      });
    expect((await cadastrar(adulterar(token))).statusCode).toBe(400);
    const ok = await cadastrar(token);
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await amb.chamar('pCotacoes', { cookie: cookieDe(ok) })).json().itens).toHaveLength(1);
    expect((await cadastrar(token)).statusCode).toBe(400);
    expect((await entrar(para, NOVA)).statusCode).toBe(200);
  });
});

describe('entrega junto com a ação', () => {
  it('se a transação da ação for desfeita, o e-mail também é', async () => {
    const para = 'desfeito@kondify.test';
    await expect(
      comPlataforma(amb.banco.db, async (tx) => {
        await enfileirarEmail(
          tx,
          para,
          emailCadastroExistente({ appUrl: amb.config.appUrl }),
          amb.relogio.agora(),
        );
        throw new Error('falhou depois');
      }),
    ).rejects.toThrow('falhou depois');
    expect(await amb.emails(para)).toEqual([]);
  });
});

describe('avisos de segurança da conta', () => {
  it('2FA ativado, códigos novos e 2FA desativado geram um aviso cada; erro não gera', async () => {
    const id = ID.julia;
    await definirSenha(amb, id);
    const [u] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.usuarios).where(eq(schema.usuarios.id, id)),
    );
    // Códigos novos e desativar pedem reautenticação recente.
    const cookie = await sessaoDe(amb, id, { reautenticado: true });
    const ja = (await amb.emails(u!.email)).length;
    const novos = async () => (await amb.emails(u!.email)).slice(ja);
    const assuntos = async () => (await novos()).map((e) => e.assunto);
    const inicio = await amb.chamar('me2faIniciar', { cookie });
    expect(inicio.statusCode, inicio.body).toBe(200);
    const segredo = inicio.json().segredo as string;
    expect(
      (await amb.chamar('me2faConfirmar', { cookie, corpo: { codigo: '000000' } })).statusCode,
    ).toBe(400);
    expect(await assuntos()).toEqual([]);
    const conf = await amb.chamar('me2faConfirmar', {
      cookie,
      corpo: { codigo: codigoAtual(amb, segredo) },
    });
    expect(conf.statusCode, conf.body).toBe(200);
    expect((await amb.chamar('me2faCodigos', { cookie, corpo: {} })).statusCode).toBe(200);
    const des = await amb.chamar('me2faDesativar', {
      cookie,
      corpo: { senha: SENHA, codigo: codigoAtual(amb, segredo) },
    });
    expect(des.statusCode, des.body).toBe(200);
    expect(await assuntos()).toEqual([
      'Verificação em duas etapas ativada',
      'Novos códigos de recuperação',
      'Verificação em duas etapas desativada',
    ]);
    for (const e of await novos()) {
      expect(e.texto).not.toContain(segredo);
      expect(linkDoEmail(e, /\/recuperar/)).toBe(`${amb.config.appUrl}/recuperar`);
    }
  });

  it('senha trocada no perfil avisa; conta excluída avisa o endereço antigo; síndico não exclui', async () => {
    await definirSenha(amb, ID.pedro);
    const [u] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.usuarios).where(eq(schema.usuarios.id, ID.pedro)),
    );
    const cookie = await sessaoDe(amb, ID.pedro);
    const troca = await amb.chamar('meAtualizar', {
      cookie,
      corpo: { senhaAtual: SENHA, novaSenha: NOVA },
    });
    expect(troca.statusCode, troca.body).toBe(200);
    expect((await ultimo(u!.email)).assunto).toBe('Sua senha do Kondify foi alterada');
    const fim = await amb.chamar('meExcluir', {
      cookie,
      corpo: { senha: NOVA, confirmacao: 'EXCLUIR' },
    });
    expect(fim.statusCode, fim.body).toBe(200);
    const e = await ultimo(u!.email);
    expect(e.assunto).toBe('Sua conta no Kondify foi excluída');
    expect(e.texto).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);

    await definirSenha(amb, ID.carlos);
    const [c] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.usuarios).where(eq(schema.usuarios.id, ID.carlos)),
    );
    const antes = (await amb.emails(c!.email)).length;
    const recusado = await amb.chamar('meExcluir', {
      cookie: await carlos(),
      corpo: { senha: SENHA, confirmacao: 'EXCLUIR' },
    });
    expect(recusado.statusCode).toBe(409);
    expect(await amb.emails(c!.email)).toHaveLength(antes);
  });
});
