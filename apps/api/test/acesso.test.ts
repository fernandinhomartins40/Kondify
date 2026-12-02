/**
 * Acesso (PRD §3, §13.1, §19 itens 2–5): login neutro, bloqueio por conta, rate limit persistente
 * após reinício, 2FA obrigatório para gestão (D7), reautenticação, recuperação, convite, CSRF e
 * segredos fora das respostas.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import { ROTAS } from '@kondify/shared/api';
import { gerarToken, hashToken } from '../src/servicos/cripto.js';
import { gerarCodigoTotp } from '../src/servicos/totp.js';
import {
  ID,
  SENHA,
  ativarTotp,
  codigoAtual,
  cookieDe,
  criarAmbiente,
  definirSenha,
  emailsNaFila,
  ipNovo,
  linkDoEmail,
  sessaoDe,
  type Ambiente,
} from './ajuda.js';

let amb: Ambiente;

beforeAll(async () => {
  amb = await criarAmbiente();
  for (const id of Object.values(ID)) await definirSenha(amb, id);
});
afterAll(async () => {
  await amb.fechar();
});

const entrar = (email: string, senha: string, ip = ipNovo()) =>
  amb.chamar('authEntrar', { corpo: { email, senha }, ip });

describe('login (R1-08)', () => {
  it('sucesso devolve sessão em cookie httpOnly/Secure/SameSite=Lax, sem segredo na resposta', async () => {
    const r = await entrar('julia@kondify.test', SENHA);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({
      etapa: 'ok',
      usuario: { id: ID.julia, nome: 'Júlia Moradora', papelPlataforma: 'usuario' },
    });
    const c = r.cookies.find((x) => x.name === 'kondify_sessao')!;
    expect(c.httpOnly).toBe(true);
    expect(c.secure).toBe(true);
    expect(c.sameSite).toBe('Lax');
    expect(c.value.length).toBeGreaterThanOrEqual(43);
    // Só o hash fica no banco.
    const [s] = await comPlataforma(amb.banco.db, (tx) =>
      tx
        .select()
        .from(schema.sessoes)
        .where(eq(schema.sessoes.tokenHash, hashToken(amb.config, c.value))),
    );
    expect(s?.usuarioId).toBe(ID.julia);
    const linhas = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.sessoes).where(eq(schema.sessoes.tokenHash, c.value)),
    );
    expect(linhas).toHaveLength(0);
    // Marco Civil: registro de acesso com IP.
    const acessos = await comPlataforma(amb.banco.db, (tx) =>
      tx
        .select()
        .from(schema.registrosAcesso)
        .where(eq(schema.registrosAcesso.usuarioId, ID.julia)),
    );
    expect(acessos.length).toBeGreaterThan(0);

    const me = await amb.chamar('me', { cookie: cookieDe(r) });
    expect(me.statusCode).toBe(200);
    const corpo = me.body;
    expect(corpo).not.toMatch(/senha|hash|segredo|totpSegredo|cpfHash|cpfCifrado/i);
  });

  it('e-mail inexistente e senha errada recebem a mesma resposta', async () => {
    const a = await entrar('ninguem@kondify.test', 'qualquer coisa');
    const b = await entrar('julia@kondify.test', 'senha errada demais');
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json()).toEqual(b.json());
    expect(a.json()).toEqual({
      erro: 'E-mail ou senha incorretos.',
      codigo: 'credenciais_invalidas',
    });
    expect(a.cookies.find((c) => c.name === 'kondify_sessao')).toBeUndefined();
  });

  it('usuário sem senha (seed) não entra', async () => {
    await comPlataforma(amb.banco.db, (tx) =>
      tx.update(schema.usuarios).set({ senhaHash: null }).where(eq(schema.usuarios.id, ID.lucas)),
    );
    const r = await entrar('lucas@kondify.test', SENHA);
    expect(r.statusCode).toBe(401);
    await definirSenha(amb, ID.lucas);
  });

  it('bloqueia a conta após 5 falhas em 15 min (mesmo trocando de IP) e libera depois', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await entrar('pedro@kondify.test', `errada numero ${i}`);
      expect(r.statusCode).toBe(401);
    }
    const bloqueada = await entrar('pedro@kondify.test', SENHA);
    expect(bloqueada.statusCode).toBe(429);
    expect(bloqueada.json().codigo).toBe('conta_bloqueada');
    // E-mail inexistente bloqueia igual (não revela existência).
    for (let i = 0; i < 5; i++) await entrar('fantasma@kondify.test', `errada ${i}`);
    expect((await entrar('fantasma@kondify.test', 'x')).json().codigo).toBe('conta_bloqueada');
    amb.relogio.avancar(16 * 60_000);
    const ok = await entrar('pedro@kondify.test', SENHA);
    expect(ok.statusCode, ok.body).toBe(200);
  });

  it('bloqueio é progressivo: o segundo bloqueio dura 30 min', async () => {
    for (let i = 0; i < 5; i++) await entrar('antonio@kondify.test', `errada ${i}`);
    amb.relogio.avancar(16 * 60_000);
    for (let i = 0; i < 5; i++) await entrar('antonio@kondify.test', `errada ${i}`);
    amb.relogio.avancar(16 * 60_000);
    expect((await entrar('antonio@kondify.test', SENHA)).statusCode).toBe(429);
    amb.relogio.avancar(15 * 60_000);
    expect((await entrar('antonio@kondify.test', SENHA)).statusCode).toBe(200);
  });

  it('prévia de importação tem limite por usuário (lê até 5 MB por pedido)', async () => {
    await ativarTotp(amb, ID.carlos);
    const cookie = await sessaoDe(amb, ID.carlos, { doisFatores: true });
    const prever = () =>
      amb.chamar('importacaoPreview', {
        cookie,
        condominio: ID.jardim,
        corpo: { tipo: 'fornecedores', arquivoId: '00000000-0000-7000-8000-000000000000' },
      });
    for (let i = 0; i < 20; i++) expect((await prever()).statusCode).not.toBe(429);
    expect((await prever()).statusCode).toBe(429);
  });

  it('rate limit por IP (10/15 min) persiste após recriar o app', async () => {
    const ip = ipNovo();
    for (let i = 0; i < 10; i++) {
      const r = await amb.chamar('authEntrar', {
        corpo: { email: `x${i}@kondify.test`, senha: 'qualquer coisa' },
        ip,
      });
      expect(r.statusCode).toBe(401);
    }
    await amb.reiniciar();
    const r = await amb.chamar('authEntrar', {
      corpo: { email: 'julia@kondify.test', senha: SENHA },
      ip,
    });
    expect(r.statusCode).toBe(429);
    expect(r.json().codigo).toBe('limite_requisicoes');
    const [linha] = await comPlataforma(amb.banco.db, (tx) =>
      tx
        .select()
        .from(schema.tentativasAcesso)
        .where(eq(schema.tentativasAcesso.chave, `rl:login:ip:${ip}`)),
    );
    expect(linha?.contador).toBe(11);
    // Outro IP continua livre.
    expect((await entrar('julia@kondify.test', SENHA)).statusCode).toBe(200);
  });

  it('bloqueio da conta também persiste após recriar o app', async () => {
    for (let i = 0; i < 5; i++) await entrar('lucas@kondify.test', `errada ${i}`);
    await amb.reiniciar();
    expect((await entrar('lucas@kondify.test', SENHA)).json().codigo).toBe('conta_bloqueada');
    amb.relogio.avancar(16 * 60_000);
  });
});

describe('2FA', () => {
  let segredoMarta: string;

  it('papel de gestão sem 2FA recebe 403 2fa_obrigatorio em rota de condomínio', async () => {
    const cookie = await sessaoDe(amb, ID.marta);
    const r = await amb.chamar('arquivoBaixar', {
      cookie,
      condominio: ID.jardim,
      params: { id: '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab' },
    });
    expect(r.statusCode).toBe(403);
    expect(r.json().codigo).toBe('2fa_obrigatorio');
    // Morador sem 2FA passa da guarda (404 = arquivo inexistente).
    const julia = await sessaoDe(amb, ID.julia);
    const r2 = await amb.chamar('arquivoBaixar', {
      cookie: julia,
      condominio: ID.jardim,
      params: { id: '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab' },
    });
    expect(r2.statusCode).toBe(404);
  });

  it('todas as rotas financeiras exigem 2FA do contador', async () => {
    const cookie = await sessaoDe(amb, ID.rafael);
    const financeiras = (Object.keys(ROTAS) as (keyof typeof ROTAS)[]).filter((n) => {
      const g = ROTAS[n].guarda;
      return g.tipo === 'membro' && (g.papeis as readonly string[]).includes('contador');
    });
    expect(financeiras.length).toBeGreaterThan(10);
    for (const nome of financeiras) {
      const params = Object.fromEntries(
        [...ROTAS[nome].caminho.matchAll(/:([a-zA-Z]+)/g)].map((m) => [
          m[1]!,
          m[1] === 'mes' ? '2026-11' : '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab',
        ]),
      );
      const r = await amb.chamar(nome, { cookie, condominio: ID.jardim, params });
      expect(r.statusCode, nome).toBe(403);
      expect(r.json().codigo, nome).toBe('2fa_obrigatorio');
    }
  });

  it('login com TOTP ativo abre sessão parcial: sem acesso até o código', async () => {
    segredoMarta = await ativarTotp(amb, ID.marta);
    const r = await entrar('marta@kondify.test', SENHA);
    expect(r.json()).toEqual({ etapa: 'totp' });
    const cookie = cookieDe(r);
    const parcial = await amb.chamar('meExportar', { cookie });
    expect(parcial.statusCode).toBe(403);
    expect(parcial.json().codigo).toBe('2fa_pendente');
    const membro = await amb.chamar('arquivoBaixar', {
      cookie,
      condominio: ID.jardim,
      params: { id: '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab' },
    });
    expect(membro.json().codigo).toBe('2fa_pendente');
    // Antes do código, `/me` não entrega e-mail, telefone nem condomínios (D61).
    const me = await amb.chamar('me', { cookie });
    expect(me.json()).toMatchObject({
      email: '',
      nome: '',
      telefone: null,
      membros: [],
      totpAtivo: true,
      sessaoVerificada: false,
    });

    const errado = await amb.chamar('auth2fa', { cookie, corpo: { codigo: '000000' } });
    expect(errado.statusCode).toBe(400);
    const codigo = codigoAtual(amb, segredoMarta);
    const ok = await amb.chamar('auth2fa', { cookie, corpo: { codigo } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().etapa).toBe('ok');
    const completo = (await amb.chamar('me', { cookie })).json();
    expect(completo.sessaoVerificada).toBe(true);
    expect(completo.email).toBe('marta@kondify.test');
    expect(completo.membros.length).toBeGreaterThan(0);
    const liberado = await amb.chamar('arquivoBaixar', {
      cookie,
      condominio: ID.jardim,
      params: { id: '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab' },
    });
    expect(liberado.statusCode).toBe(404);

    // O mesmo código não vale duas vezes.
    const r2 = await entrar('marta@kondify.test', SENHA);
    const reuso = await amb.chamar('auth2fa', { cookie: cookieDe(r2), corpo: { codigo } });
    expect(reuso.statusCode).toBe(400);
  });

  it('TOTP: 5 códigos errados bloqueiam por 15 min', async () => {
    amb.relogio.avancar(16 * 60_000); // nova janela (o teste anterior contou uma falha)
    const r = await entrar('marta@kondify.test', SENHA);
    const cookie = cookieDe(r);
    for (let i = 0; i < 5; i++) {
      const e = await amb.chamar('auth2fa', { cookie, corpo: { codigo: '000000' } });
      expect(e.statusCode).toBe(400);
    }
    const bloqueado = await amb.chamar('auth2fa', {
      cookie,
      corpo: { codigo: gerarCodigoTotp(segredoMarta, amb.relogio.agora()) },
    });
    expect(bloqueado.statusCode).toBe(429);
    expect(bloqueado.json().codigo).toBe('conta_bloqueada');
    amb.relogio.avancar(16 * 60_000);
  });

  it('ativação pelo app: iniciar → confirmar → 10 códigos de recuperação de uso único', async () => {
    const cookie = await sessaoDe(amb, ID.beatriz);
    // Quem só tem a sessão (cookie roubado) não troca o autenticador: pede a senha de novo (D60).
    expect((await amb.chamar('me2faIniciar', { cookie })).json().codigo).toBe('reautenticar');
    const re = await amb.chamar('authReautenticar', { cookie, corpo: { senha: SENHA } });
    expect(re.statusCode, re.body).toBe(200);
    const ini = await amb.chamar('me2faIniciar', { cookie });
    expect(ini.statusCode, ini.body).toBe(200);
    const { segredo, urlOtpauth } = ini.json();
    expect(urlOtpauth).toContain(`secret=${segredo}`);
    const [u] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.usuarios).where(eq(schema.usuarios.id, ID.beatriz)),
    );
    expect(u!.totpSegredoCifrado).not.toContain(segredo);
    expect(u!.totpAtivo).toBe(false);
    const conf = await amb.chamar('me2faConfirmar', {
      cookie,
      corpo: { codigo: codigoAtual(amb, segredo) },
    });
    expect(conf.statusCode, conf.body).toBe(200);
    const codigos: string[] = conf.json().codigosRecuperacao;
    expect(codigos).toHaveLength(10);
    const status = await amb.chamar('me2faStatus', { cookie });
    expect(status.json()).toEqual({ ativo: true, obrigatorio: true, codigosRestantes: 10 });
    // Não pode desativar: é síndica (e a rota pede reautenticação, que já venceu).
    amb.relogio.avancar(11 * 60_000);
    const des = await amb.chamar('me2faDesativar', {
      cookie,
      corpo: { senha: SENHA, codigo: codigoAtual(amb, segredo) },
    });
    expect(des.json().codigo).toBe('reautenticar');

    // Código de recuperação na entrada, uma vez só.
    const r = await entrar('beatriz@kondify.test', SENHA);
    const c2 = cookieDe(r);
    const rec = await amb.chamar('auth2fa', {
      cookie: c2,
      corpo: { codigoRecuperacao: codigos[0] },
    });
    expect(rec.statusCode, rec.body).toBe(200);
    const r3 = await entrar('beatriz@kondify.test', SENHA);
    const rec2 = await amb.chamar('auth2fa', {
      cookie: cookieDe(r3),
      corpo: { codigoRecuperacao: codigos[0] },
    });
    expect(rec2.statusCode).toBe(400);
  });

  it('superadmin precisa de 2FA ativo', async () => {
    const cookie = await sessaoDe(amb, ID.super);
    const r = await amb.chamar('superSaude', { cookie });
    expect(r.json().codigo).toBe('2fa_obrigatorio');
    const outro = await sessaoDe(amb, ID.julia);
    expect((await amb.chamar('superSaude', { cookie: outro })).json().codigo).toBe('proibido');
    await ativarTotp(amb, ID.super);
    const c2 = await sessaoDe(amb, ID.super, { doisFatores: true });
    expect((await amb.chamar('superSaude', { cookie: c2 })).statusCode).toBe(200);
  });
});

describe('reautenticação (10 min)', () => {
  it('ação crítica sem reautenticação: 403 reautenticar; com ela, passa da guarda', async () => {
    const segredo = await ativarTotp(amb, ID.carlos);
    const cookie = await sessaoDe(amb, ID.carlos, { doisFatores: true });
    const critica = () => amb.chamar('conexaoCriar', { cookie, condominio: ID.jardim, corpo: {} });
    const sem = await critica();
    expect(sem.statusCode).toBe(403);
    expect(sem.json().codigo).toBe('reautenticar');

    const senhaErrada = await amb.chamar('authReautenticar', {
      cookie,
      corpo: { senha: 'errada errada', codigo: codigoAtual(amb, segredo) },
    });
    expect(senhaErrada.statusCode).toBe(401);
    const semCodigo = await amb.chamar('authReautenticar', { cookie, corpo: { senha: SENHA } });
    expect(semCodigo.statusCode).toBe(400);
    const ok = await amb.chamar('authReautenticar', {
      cookie,
      corpo: { senha: SENHA, codigo: codigoAtual(amb, segredo) },
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(new Date(ok.json().validoAte).getTime() - amb.relogio.agora().getTime()).toBe(
      10 * 60_000,
    );
    // Passou da guarda: agora quem recusa é a validação do corpo vazio.
    expect((await critica()).json().codigo).toBe('validacao');
    amb.relogio.avancar(11 * 60_000);
    expect((await critica()).json().codigo).toBe('reautenticar');
  });
});

describe('assinatura do SaaS vencida', () => {
  it('mutação recebe 402 depois de 15 dias do vencimento; leitura continua', async () => {
    await ativarTotp(amb, ID.beatriz);
    const cookie = await sessaoDe(amb, ID.beatriz, { doisFatores: true });
    const pilotoAte = async (dias: number) =>
      comPlataforma(amb.banco.db, (tx) =>
        tx
          .update(schema.condominios)
          .set({ pilotoAte: somarDias(diaEmSaoPaulo(amb.relogio.agora()), -dias) })
          .where(eq(schema.condominios.id, ID.aurora)),
      );
    const escrever = () =>
      amb.chamar('blocoCriar', { cookie, condominio: ID.aurora, corpo: { nome: 'C' } });
    await pilotoAte(15);
    expect((await escrever()).statusCode).toBe(200);
    await pilotoAte(16);
    const r = await escrever();
    expect(r.statusCode).toBe(402);
    expect(r.json().codigo).toBe('assinatura_vencida');
    const leitura = await amb.chamar('blocosListar', { cookie, condominio: ID.aurora });
    expect(leitura.statusCode).toBe(200);
    await comPlataforma(amb.banco.db, (tx) =>
      tx
        .update(schema.condominios)
        .set({ pilotoAte: '2027-02-28', statusAssinatura: 'suspensa' })
        .where(eq(schema.condominios.id, ID.aurora)),
    );
    expect((await escrever()).statusCode).toBe(402);
    await comPlataforma(amb.banco.db, (tx) =>
      tx
        .update(schema.condominios)
        .set({ statusAssinatura: 'piloto' })
        .where(eq(schema.condominios.id, ID.aurora)),
    );
  });
});

describe('sair', () => {
  it('sair revoga a sessão atual; sair de todas revoga as outras', async () => {
    const a = cookieDe(await entrar('julia@kondify.test', SENHA));
    const b = cookieDe(await entrar('julia@kondify.test', SENHA));
    expect((await amb.chamar('authSair', { cookie: a })).statusCode).toBe(200);
    expect((await amb.chamar('me', { cookie: a })).statusCode).toBe(401);
    expect((await amb.chamar('me', { cookie: b })).statusCode).toBe(200);
    const c = cookieDe(await entrar('julia@kondify.test', SENHA));
    expect((await amb.chamar('authSairTodas', { cookie: c })).statusCode).toBe(200);
    expect((await amb.chamar('me', { cookie: b })).statusCode).toBe(401);
    expect((await amb.chamar('me', { cookie: c })).statusCode).toBe(401);
  });

  it('sessão de gestão cai após 12 h sem uso; a de morador continua', async () => {
    await ativarTotp(amb, ID.rafael);
    const gestao = await sessaoDe(amb, ID.rafael, { doisFatores: true });
    const morador = await sessaoDe(amb, ID.lucas);
    amb.relogio.avancar(12 * 60 * 60_000 + 60_000);
    expect((await amb.chamar('me', { cookie: gestao })).statusCode).toBe(401);
    expect((await amb.chamar('me', { cookie: morador })).statusCode).toBe(200);
  });

  it('sessão expira em 30 dias sem uso', async () => {
    const morador = await sessaoDe(amb, ID.lucas);
    amb.relogio.avancar(31 * 24 * 60 * 60_000);
    expect((await amb.chamar('me', { cookie: morador })).statusCode).toBe(401);
  });
});

describe('recuperação de senha (R1-08)', () => {
  it('resposta igual para e-mail existente e inexistente; token de uso único com hash', async () => {
    const antes = (await amb.emails()).length;
    const a = await amb.chamar('authRecuperar', {
      corpo: { email: 'julia@kondify.test' },
      ip: ipNovo(),
    });
    const b = await amb.chamar('authRecuperar', {
      corpo: { email: 'nao-existe@kondify.test' },
      ip: ipNovo(),
    });
    expect(a.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    expect((await amb.emails()).length).toBe(antes + 1);
    const email = (await amb.emails()).at(-1)!;
    expect(email.para).toBe('julia@kondify.test');
    const token = /\/recuperar\/([A-Za-z0-9_-]+)/.exec(email.texto)![1]!;
    const [t] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.tokensSenha).where(eq(schema.tokensSenha.usuarioId, ID.julia)),
    );
    expect(t!.tokenHash).not.toBe(token);

    const sessaoAntiga = cookieDe(await entrar('julia@kondify.test', SENHA));
    const fraca = await amb.chamar('authRedefinir', {
      corpo: { token, senha: '1234567890' },
      ip: ipNovo(),
    });
    expect(fraca.statusCode).toBe(400);
    const nova = 'outra frase longa 2026';
    const ok = await amb.chamar('authRedefinir', { corpo: { token, senha: nova }, ip: ipNovo() });
    expect(ok.statusCode, ok.body).toBe(200);
    const reuso = await amb.chamar('authRedefinir', {
      corpo: { token, senha: 'mais uma frase 2026' },
      ip: ipNovo(),
    });
    expect(reuso.statusCode).toBe(400);
    expect(reuso.json().codigo).toBe('token_invalido');
    expect((await amb.chamar('me', { cookie: sessaoAntiga })).statusCode).toBe(401);
    expect((await entrar('julia@kondify.test', nova)).statusCode).toBe(200);
    await definirSenha(amb, ID.julia);
  });

  it('limite de 5 pedidos por hora por IP', async () => {
    const ip = ipNovo();
    for (let i = 0; i < 5; i++)
      expect(
        (await amb.chamar('authRecuperar', { corpo: { email: 'a@b.com' }, ip })).statusCode,
      ).toBe(200);
    expect(
      (await amb.chamar('authRecuperar', { corpo: { email: 'a@b.com' }, ip })).statusCode,
    ).toBe(429);
  });
});

describe('convite', () => {
  async function criarConvite(email: string | null, papel = 'morador', envio = 'email') {
    const token = gerarToken(32);
    await comPlataforma(amb.banco.db, (tx) =>
      tx.insert(schema.convites).values({
        condominioId: ID.jardim,
        nome: 'Convidado',
        email,
        papel,
        subtipo: papel === 'morador' ? 'inquilino' : null,
        unidadeId: papel === 'morador' ? null : null,
        tokenHash: hashToken(amb.config, token),
        envio,
        expiraEm: new Date(amb.relogio.agora().getTime() + 7 * 24 * 60 * 60_000),
        criadoPor: ID.carlos,
      }),
    );
    return token;
  }

  it('info, aceite com uso único, cria usuário e membro; CPF duplicado não é revelado', async () => {
    const token = await criarConvite('novo@kondify.test', 'administrativo');
    const info = await amb.chamar('authConviteInfo', { params: { token }, ip: ipNovo() });
    expect(info.statusCode, info.body).toBe(200);
    expect(info.json()).toMatchObject({
      condominioNome: 'Residencial Jardim das Flores',
      papel: 'administrativo',
    });
    const corpo = {
      token,
      nome: 'Novo Administrativo',
      senha: 'frase do convidado 2026',
      cpf: '529.982.247-25',
      aceiteTermos: true,
    };
    const r = await amb.chamar('authConviteAceitar', { corpo, ip: ipNovo() });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().etapa).toBe('ok');
    const cookie = cookieDe(r);
    const me = (await amb.chamar('me', { cookie })).json();
    expect(me.membros).toEqual([
      expect.objectContaining({ condominioId: ID.jardim, papel: 'administrativo' }),
    ]);
    expect(me.cpfMascarado).toBe('***.982.247-**');
    const deNovo = await amb.chamar('authConviteAceitar', { corpo, ip: ipNovo() });
    expect(deNovo.statusCode).toBe(400);
    expect(deNovo.json().codigo).toBe('token_invalido');

    // Mesmo CPF em outro convite: aceite normal, CPF não gravado (sem revelar).
    const t2 = await criarConvite('outro@kondify.test', 'porteiro');
    const r2 = await amb.chamar('authConviteAceitar', {
      corpo: { ...corpo, token: t2, nome: 'Outro Porteiro' },
      ip: ipNovo(),
    });
    expect(r2.statusCode, r2.body).toBe(200);
    expect((await amb.chamar('me', { cookie: cookieDe(r2) })).json().cpfMascarado).toBeNull();
  });

  it('link manual: conta nova só ganha senha pelo e-mail do convite (D52)', async () => {
    const email = 'manual@kondify.test';
    const token = await criarConvite(email, 'administrativo', 'manual');
    const info = await amb.chamar('authConviteInfo', { params: { token }, ip: ipNovo() });
    expect(info.json().confirmarEmail).toBe(true);
    const r = await amb.chamar('authConviteAceitar', {
      corpo: {
        token,
        nome: 'Quem tem o link',
        senha: 'senha de quem tem o link',
        aceiteTermos: true,
      },
      ip: ipNovo(),
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ etapa: 'email' });
    expect(r.headers['set-cookie']).toBeUndefined();
    const [u] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.usuarios).where(eq(schema.usuarios.email, email)),
    );
    expect(u!.senhaHash).toBeNull();
    // A senha digitada não abre a conta.
    expect((await entrar(email, 'senha de quem tem o link')).statusCode).toBe(401);
    const [e] = await emailsNaFila(amb.banco, email);
    const link = linkDoEmail(e!, /\/cadastro\//);
    const ok = await amb.chamar('authRedefinir', {
      corpo: { token: link.split('/cadastro/')[1]!, senha: 'senha do dono do email 2026' },
      ip: ipNovo(),
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const sessao = cookieDe(await entrar(email, 'senha do dono do email 2026'));
    const me = (await amb.chamar('me', { cookie: sessao })).json();
    expect(me.membros).toEqual([
      expect.objectContaining({ condominioId: ID.jardim, papel: 'administrativo' }),
    ]);
  });

  it('link manual para conta existente exige a senha dela', async () => {
    const token = await criarConvite('julia@kondify.test', 'conselheiro', 'manual');
    const corpo = { token, nome: 'Julia', aceiteTermos: true };
    const sem = await amb.chamar('authConviteAceitar', { corpo, ip: ipNovo() });
    expect(sem.statusCode).toBe(401);
    const ok = await amb.chamar('authConviteAceitar', {
      corpo: { ...corpo, senha: SENHA },
      ip: ipNovo(),
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().etapa).toBe('ok');
  });

  it('convite por e-mail continua exigindo a senha nova', async () => {
    const token = await criarConvite('semsenha@kondify.test', 'porteiro');
    const r = await amb.chamar('authConviteAceitar', {
      corpo: { token, nome: 'Sem Senha', aceiteTermos: true },
      ip: ipNovo(),
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().campos).toHaveProperty('senha');
  });

  it('convite para e-mail de conta existente não troca a senha dela', async () => {
    const token = await criarConvite('lucas@kondify.test', 'conselheiro');
    const ataque = await amb.chamar('authConviteAceitar', {
      corpo: { token, nome: 'Lucas', senha: 'senha do atacante 2026', aceiteTermos: true },
      ip: ipNovo(),
    });
    expect(ataque.statusCode).toBe(401);
    const ok = await amb.chamar('authConviteAceitar', {
      corpo: { token, nome: 'Lucas', senha: SENHA, aceiteTermos: true },
      ip: ipNovo(),
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const membros = await comPlataforma(amb.banco.db, (tx) =>
      tx
        .select()
        .from(schema.membros)
        .where(
          and(eq(schema.membros.usuarioId, ID.lucas), eq(schema.membros.condominioId, ID.jardim)),
        ),
    );
    expect(membros.map((m) => m.papel)).toEqual(['conselheiro']);
  });

  it('token desconhecido ou expirado: mesma resposta', async () => {
    const token = await criarConvite('expira@kondify.test');
    amb.relogio.avancar(8 * 24 * 60 * 60_000);
    const a = await amb.chamar('authConviteInfo', { params: { token }, ip: ipNovo() });
    const b = await amb.chamar('authConviteInfo', {
      params: { token: gerarToken(32) },
      ip: ipNovo(),
    });
    expect(a.statusCode).toBe(400);
    expect(a.json()).toEqual(b.json());
  });
});

describe('CSRF', () => {
  it('mutação sem X-Requested-With é recusada antes de tudo', async () => {
    const r = await amb.chamar('authEntrar', {
      corpo: { email: 'julia@kondify.test', senha: SENHA },
      semCsrf: true,
      ip: ipNovo(),
    });
    expect(r.statusCode).toBe(403);
    expect(r.cookies.find((c) => c.name === 'kondify_sessao')).toBeUndefined();
    const cookie = await sessaoDe(amb, ID.julia);
    expect((await amb.chamar('authSairTodas', { cookie, semCsrf: true })).statusCode).toBe(403);
    expect((await amb.chamar('me', { cookie })).statusCode).toBe(200);
  });
});
