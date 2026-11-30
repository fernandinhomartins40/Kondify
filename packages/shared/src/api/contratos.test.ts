import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LEITURA_FINANCEIRA } from '../papeis.js';
import {
  AceitarConviteEntrada,
  AssinarEntrada,
  ExcluirContaEntrada,
  ReservaEntrada,
  AssembleiaEntrada,
  Centavos,
  CODIGOS_ERRO,
  Cnpj,
  ConfiguracoesCondominio,
  ConviteCotacaoEntrada,
  ConviteEntrada,
  Cpf,
  CpfOuCnpj,
  Dia,
  Competencia,
  endpointPushValido,
  erroApi,
  erroDeValidacao,
  exigeAssinaturaAtiva,
  FracaoIdeal,
  instalarMensagensPtBr,
  ItemPautaEntrada,
  listarRotas,
  MeAtualizarEntrada,
  MENSAGENS_ERRO,
  montarCaminho,
  ProcuracaoEntrada,
  PushInscreverEntrada,
  ROTAS,
  rotasDeCondominio,
  Telefone,
} from './index.js';

const rotas = listarRotas();

describe('registro de rotas (plano §9.1)', () => {
  it('PATCH não preenche campos que o cliente não enviou', () => {
    for (const r of rotas) {
      if (r.metodo !== 'PATCH' || !r.corpo) continue;
      const p = r.corpo.safeParse({});
      if (p.success) expect(p.data, r.nome).toEqual({});
    }
    expect(ROTAS.blocoAtualizar.corpo.parse({ nome: 'Torre B' })).toEqual({ nome: 'Torre B' });
    expect(ROTAS.areaAtualizar.corpo.safeParse({ taxaCentavos: -1 }).success).toBe(false);
  });

  it('toda rota tem guarda, descrição e caminho únicos', () => {
    expect(rotas.length).toBeGreaterThan(150);
    const chaves = new Set<string>();
    for (const r of rotas) {
      expect(r.guarda, r.nome).toBeDefined();
      expect(r.descricao.length, r.nome).toBeGreaterThan(3);
      expect(r.caminho.startsWith('/'), r.nome).toBe(true);
      const chave = `${r.metodo} ${r.caminho}`;
      expect(chaves.has(chave), `rota duplicada: ${chave}`).toBe(false);
      chaves.add(chave);
    }
  });

  it('rota de membro declara pelo menos um papel', () => {
    for (const r of rotasDeCondominio()) {
      if (r.guarda.tipo !== 'membro') throw new Error('filtro');
      expect(r.guarda.papeis.length, r.nome).toBeGreaterThan(0);
    }
  });

  it('parâmetros do caminho batem com o schema de params', () => {
    for (const r of rotas) {
      const nomes = [...r.caminho.matchAll(/:([a-zA-Z]+)/g)].map((m) => m[1]);
      if (!nomes.length) continue;
      expect(r.params, r.nome).toBeDefined();
      const shape = (r.params as z.ZodObject).shape as Record<string, unknown>;
      expect(Object.keys(shape).sort(), r.nome).toEqual([...nomes].sort());
    }
  });

  it('lançamento financeiro não tem edição nem exclusão (PRD §2.4)', () => {
    const proibidas = rotas.filter(
      (r) =>
        r.caminho.startsWith('/lancamentos') &&
        (r.metodo === 'PATCH' || r.metodo === 'DELETE' || r.metodo === 'PUT'),
    );
    expect(proibidas).toEqual([]);
  });

  it('ações críticas exigem reautenticação (PRD §3)', () => {
    const criticas = [
      'conexaoCriar',
      'conexaoAtualizar',
      'conexaoRemover',
      'trocarSindico',
      'lancamentoEstornar',
      'competenciaFechar',
      'competenciaReabrir',
      'assembleiaEncerrar',
      'assembleiaItemEncerrar',
      'acessoSuporteConceder',
    ] as const;
    for (const nome of criticas) {
      const g = ROTAS[nome].guarda as { reautenticacao?: true };
      expect(g.reautenticacao, nome).toBe(true);
    }
  });

  it('credenciais bancárias: só o síndico (PRD §3)', () => {
    for (const nome of ['conexaoCriar', 'conexaoAtualizar', 'conexaoRemover'] as const) {
      const g = ROTAS[nome].guarda;
      expect(g.tipo === 'membro' && g.papeis).toEqual(['sindico']);
    }
  });

  it('morador e porteiro nunca acessam rotas do financeiro da gestão', () => {
    const financeiras = rotas.filter((r) =>
      /^\/(cobrancas|lancamentos|contas-a-pagar|acordos|competencias|prestacoes-contas|conciliacao|inadimplencia|rateios|orcamentos|exportacoes|conexoes-bancarias|cnab)/.test(
        r.caminho,
      ),
    );
    expect(financeiras.length).toBeGreaterThan(30);
    for (const r of financeiras) {
      if (r.guarda.tipo !== 'membro') throw new Error(`${r.nome} sem guarda de membro`);
      expect(r.guarda.papeis, r.nome).not.toContain('morador');
      expect(r.guarda.papeis, r.nome).not.toContain('porteiro');
      for (const p of r.guarda.papeis) expect(LEITURA_FINANCEIRA, r.nome).toContain(p);
    }
  });

  it('webhooks preservam o corpo bruto e o super exige superadmin', () => {
    for (const r of rotas) {
      if (r.guarda.tipo === 'webhook') expect(r.corpoBruto, r.nome).toBe(true);
      if (r.caminho.startsWith('/super')) expect(r.guarda.tipo, r.nome).toBe('superadmin');
      if (r.caminho.startsWith('/p/') && r.nome !== 'pCadastro')
        expect(r.guarda.tipo, r.nome).toBe('prestador');
    }
  });

  it('assinatura ativa: só mutações de membro, com exceções explícitas', () => {
    expect(exigeAssinaturaAtiva(ROTAS.lancamentoCriar)).toBe(true);
    expect(exigeAssinaturaAtiva(ROTAS.cobrancasListar)).toBe(false);
    expect(exigeAssinaturaAtiva(ROTAS.mCobrancaSegundaVia)).toBe(false);
    expect(exigeAssinaturaAtiva(ROTAS.assinaturaContratar)).toBe(false);
    expect(exigeAssinaturaAtiva(ROTAS.authEntrar)).toBe(false);
  });

  it('cadastro de conta: pública, com limite por IP, aceite obrigatório e sem senha', () => {
    const r = ROTAS.authCadastrar;
    expect(r.guarda).toEqual({ tipo: 'publica' });
    expect(r.limite).toMatchObject({ max: 5, por: 'ip' });
    const dados = { nome: 'Ana Lima', email: 'Ana@Kondify.test', aceiteTermos: true };
    expect(r.corpo.parse({ ...dados, senha: 'x' })).toEqual({
      ...dados,
      email: 'ana@kondify.test',
    });
    expect(r.corpo.safeParse({ ...dados, aceiteTermos: false }).success).toBe(false);
  });

  it('montarCaminho', () => {
    expect(montarCaminho('/cobrancas/:id', { id: 'a b' })).toBe('/cobrancas/a%20b');
    expect(() => montarCaminho('/cobrancas/:id')).toThrow('Parâmetro ausente: id');
  });
});

describe('erros e mensagens em português', () => {
  it('erroApi e códigos', () => {
    expect(erroApi('reautenticar')).toEqual({
      erro: MENSAGENS_ERRO.reautenticar,
      codigo: 'reautenticar',
    });
    expect(erroApi('validacao', 'x', { a: 'b' })).toEqual({
      erro: 'x',
      codigo: 'validacao',
      campos: { a: 'b' },
    });
    expect(CODIGOS_ERRO['2fa_obrigatorio']).toBe(403);
    expect(CODIGOS_ERRO.assinatura_vencida).toBe(402);
    for (const c of Object.keys(CODIGOS_ERRO))
      expect(MENSAGENS_ERRO[c as keyof typeof MENSAGENS_ERRO]).toBeTruthy();
  });

  it('erroDeValidacao agrupa por campo, com mensagens pt-BR', () => {
    instalarMensagensPtBr();
    const r = z.object({ a: z.string(), b: z.number() }).safeParse({ b: 'x' });
    if (r.success) throw new Error('deveria falhar');
    const e = erroDeValidacao(r.error);
    expect(e.campos).toEqual({ a: 'Campo obrigatório.', b: 'Valor inválido: esperado número.' });
    expect(e.erro).toBe(MENSAGENS_ERRO.validacao);
    const um = z.object({ a: z.string() }).safeParse({});
    if (um.success) throw new Error('deveria falhar');
    expect(erroDeValidacao(um.error).erro).toBe('Campo obrigatório.');
    const raiz = z.string().safeParse(1);
    if (raiz.success) throw new Error('deveria falhar');
    expect(Object.keys(erroDeValidacao(raiz.error).campos ?? {})).toEqual(['_']);
  });
});

describe('primitivos', () => {
  it('centavos são inteiros', () => {
    expect(Centavos.safeParse(10).success).toBe(true);
    expect(Centavos.safeParse(10.5).success).toBe(false);
  });
  it('documentos', () => {
    expect(Cpf.parse('529.982.247-25')).toBe('52998224725');
    expect(Cpf.safeParse('111.111.111-11').success).toBe(false);
    expect(Cnpj.parse('11.222.333/0001-81')).toBe('11222333000181');
    expect(CpfOuCnpj.safeParse('11222333000181').success).toBe(true);
    expect(CpfOuCnpj.safeParse('123').success).toBe(false);
    expect(Telefone.safeParse('(11) 98765-4321').success).toBe(true);
    expect(Telefone.safeParse('123').success).toBe(false);
  });
  it('datas, competência e fração ideal', () => {
    expect(Dia.safeParse('2026-02-29').success).toBe(false);
    expect(Competencia.safeParse('2026-12').success).toBe(true);
    expect(FracaoIdeal.safeParse('0.012345').success).toBe(true);
    expect(FracaoIdeal.safeParse('1.000000').success).toBe(true);
    expect(FracaoIdeal.safeParse('1.5').success).toBe(false);
    expect(FracaoIdeal.safeParse('0.1234567').success).toBe(false);
  });
});

describe('regras nos schemas', () => {
  it('multa nunca passa de 2% (PRD §7.3)', () => {
    expect(ConfiguracoesCondominio.parse({}).cobranca.multaPontosBase).toBe(200);
    expect(ConfiguracoesCondominio.safeParse({ cobranca: { multaPontosBase: 201 } }).success).toBe(
      false,
    );
  });

  it('push só aceita serviços conhecidos (R1-06)', () => {
    expect(endpointPushValido('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(endpointPushValido('https://web.push.apple.com/x')).toBe(true);
    expect(endpointPushValido('https://wns2-par02p.notify.windows.com/w/?token=1')).toBe(true);
    expect(endpointPushValido('http://fcm.googleapis.com/x')).toBe(false);
    expect(endpointPushValido('https://fcm.googleapis.com.evil.com/x')).toBe(false);
    expect(endpointPushValido('https://169.254.169.254/latest')).toBe(false);
    expect(endpointPushValido('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(endpointPushValido('https://u:p@fcm.googleapis.com/x')).toBe(false);
    expect(endpointPushValido('não é url')).toBe(false);
    expect(
      PushInscreverEntrada.safeParse({
        endpoint: 'https://evil.com',
        chaves: { p256dh: 'a', auth: 'b' },
      }).success,
    ).toBe(false);
  });

  it('convites, procurações, pauta e prestadores', () => {
    expect(
      ConviteEntrada.safeParse({ nome: 'Ana', papel: 'morador', email: 'a@b.com' }).success,
    ).toBe(false);
    expect(ConviteEntrada.safeParse({ nome: 'Ana', papel: 'conselheiro' }).success).toBe(false);
    expect(
      ConviteEntrada.safeParse({ nome: 'Ana', papel: 'conselheiro', gerarLink: true }).success,
    ).toBe(true);
    const unidade = '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab';
    expect(ProcuracaoEntrada.safeParse({ unidadeId: unidade, tipo: 'pdf' }).success).toBe(false);
    expect(ProcuracaoEntrada.safeParse({ unidadeId: unidade, tipo: 'digital' }).success).toBe(
      false,
    );
    expect(
      ProcuracaoEntrada.safeParse({
        unidadeId: unidade,
        tipo: 'digital',
        procuradorUsuarioId: unidade,
      }).success,
    ).toBe(true);
    expect(ItemPautaEntrada.safeParse({ titulo: 'x', quorum: 'personalizado' }).success).toBe(
      false,
    );
    expect(ItemPautaEntrada.safeParse({ titulo: 'x', quorum: 'maioria_simples' }).success).toBe(
      true,
    );
    expect(ConviteCotacaoEntrada.safeParse({}).success).toBe(false);
    expect(ConviteCotacaoEntrada.safeParse({ prestadorId: unidade }).success).toBe(true);
    expect(MeAtualizarEntrada.safeParse({ novaSenha: 'senha-muito-boa' }).success).toBe(false);
    expect(
      AceitarConviteEntrada.safeParse({
        token: 'x'.repeat(30),
        nome: 'Ana',
        senha: 'senha-muito-boa',
        aceiteTermos: false,
      }).success,
    ).toBe(false);
    expect(
      AssembleiaEntrada.safeParse({
        tipo: 'AGE',
        titulo: 'x',
        dataHora: '2026-12-01T19:00:00-03:00',
        modalidade: 'virtual',
        linkVideo: 'http://meet.example.com',
        pauta: [{ titulo: 'a', quorum: 'maioria_simples' }],
        confirmouRequisitosLegais: true,
      }).success,
    ).toBe(false);
  });
});

describe('mensagens de aceite obrigatório', () => {
  it('recusam sem o aceite, com texto próprio', () => {
    const msg = (r: z.ZodSafeParseResult<unknown>) =>
      r.success ? '' : r.error.issues.map((i) => i.message).join('|');
    const id = '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab';
    expect(
      msg(
        ReservaEntrada.safeParse({
          areaId: id,
          unidadeId: id,
          inicio: '2026-12-01T10:00:00Z',
          fim: '2026-12-01T12:00:00Z',
          aceiteTermo: false,
        }),
      ),
    ).toContain('termo de uso');
    expect(msg(ExcluirContaEntrada.safeParse({ senha: 'x', confirmacao: 'nao' }))).toContain(
      'EXCLUIR',
    );
    expect(
      msg(
        AceitarConviteEntrada.safeParse({
          token: 'x'.repeat(30),
          nome: 'Ana',
          senha: 'senha-muito-boa',
          aceiteTermos: false,
        }),
      ),
    ).toContain('termos');
    expect(
      msg(
        AssinarEntrada.safeParse({ codigo: '123456', hashSha256: 'a'.repeat(64), aceite: false }),
      ),
    ).toContain('concorda');
    expect(
      msg(
        AssembleiaEntrada.safeParse({
          tipo: 'AGE',
          titulo: 'x',
          dataHora: '2026-12-01T19:00:00-03:00',
          modalidade: 'virtual',
          pauta: [{ titulo: 'a', quorum: 'maioria_simples' }],
          confirmouRequisitosLegais: false,
        }),
      ),
    ).toContain('requisitos');
  });
});
