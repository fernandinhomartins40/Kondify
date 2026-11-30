/** Tela de bancos: segredos nunca exibidos, um envio por clique e cada papel com a sua parte. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PapelCondominio } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { COND_A, criarMe, fetchFalso, membro, renderizar } from '../../test/utilitarios';
import { gerarToken, lerCertificado } from './campos';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EM = '2026-11-20T15:00:00.000Z';
const CONEXAO = id(1);
const CONTA = id(2);

const conexao: RespostaDe<'conexoesListar'>['itens'][number] = {
  id: CONEXAO,
  contaFinanceiraId: CONTA,
  provedor: 'sicredi',
  bancoCnab: null,
  status: 'erro',
  ultimoTeste: EM,
  ultimoErro: 'O banco recusou as credenciais.',
  camposPreenchidos: ['apiKey', 'codigoAcesso', 'cooperativa', 'posto', 'codigoBeneficiario'],
  urlWebhook: `https://app.test/api/webhooks/bancos/sicredi/${CONEXAO}`,
};
const remessa: RespostaDe<'remessasListar'>['itens'][number] = {
  id: id(3),
  conexaoId: id(4),
  nomeArquivo: 'KONDIFY_CNAB240_756_20261120_000001.REM',
  quantidade: 8,
  status: 'gerada',
  criadoEm: EM,
};
const pagina = (...itens: unknown[]) => ({ corpo: { itens, proximoCursor: null } });

function abrir(rotas: Parameters<typeof fetchFalso>[0] = {}, papel: PapelCondominio = 'sindico') {
  const fetch = fetchFalso({
    'GET /api/me': { corpo: criarMe({ membros: [membro(COND_A, 'Jardim', papel)] }) },
    'GET /api/conexoes-bancarias': { corpo: { itens: [conexao] } },
    'GET /api/contas-financeiras': {
      corpo: {
        itens: [
          {
            id: CONTA,
            nome: 'Conta corrente',
            tipo: 'bancaria',
            banco: null,
            agencia: null,
            conta: null,
            saldoCentavos: 0,
            ativa: true,
          },
        ],
      },
    },
    'GET /api/cnab/remessas': pagina(remessa),
    'GET /api/cnab/retornos': pagina(),
    'GET /api/bancos/documentos': {
      corpo: { itens: [{ banco: 'Sicredi', documentos: ['Ata de eleição registrada'] }] },
    },
    ...rotas,
  });
  renderizar('/gestao/bancos');
  return (chave: string) =>
    fetch.mock.calls.filter(
      ([url, init]) => `${init?.method ?? 'GET'} ${String(url).split('?')[0]}` === chave,
    );
}
const clicar = async (nome: string) =>
  fireEvent.click(await screen.findByRole('button', { name: nome }));
const campo = (rotulo: RegExp | string) =>
  within(screen.getByRole('dialog')).getByLabelText(rotulo);
const mudar = (rotulo: RegExp | string, value: string) =>
  fireEvent.change(campo(rotulo), { target: { value } });

describe('conexões', () => {
  it('mostra situação, erro e homologação; ao trocar, o segredo salvo não aparece nem é enviado', async () => {
    const rota = `PATCH /api/conexoes-bancarias/${CONEXAO}`;
    const chamadas = abrir({ [rota]: { corpo: { ...conexao, status: 'pendente' } } });
    expect(await screen.findByText('O banco recusou as credenciais.')).toBeInTheDocument();
    expect(screen.getByText('A validar em homologação')).toBeInTheDocument();
    await clicar('Trocar credencial');
    const chave = campo(/Token de acesso/) as HTMLInputElement;
    expect([chave.value, chave.type, chave.autocomplete]).toEqual(['', 'password', 'new-password']);
    expect((campo(/Cooperativa/) as HTMLInputElement).value).toBe('');
    mudar(/Código de acesso/, 'codigo-novo');
    const salvar = screen.getByRole('button', { name: 'Salvar' });
    fireEvent.click(salvar);
    fireEvent.click(salvar);
    expect(await screen.findByText(/Credencial guardada/)).toBeInTheDocument();
    expect(chamadas(rota)).toHaveLength(1);
    expect(JSON.parse(String(chamadas(rota)[0]![1]!.body))).toEqual({
      credenciais: { codigoAcesso: 'codigo-novo' },
    });
    // O que foi digitado não fica na tela depois de salvar.
    await clicar('Trocar credencial');
    expect((campo(/Código de acesso/) as HTMLInputElement).value).toBe('');
    expect(document.body.innerHTML).not.toContain('codigo-novo');
  });

  it('trocar de banco limpa o que foi digitado; a CondoConta não é oferecida', async () => {
    const rota = 'POST /api/conexoes-bancarias';
    const chamadas = abrir({ [rota]: { corpo: { ...conexao, provedor: 'pjbank' } } });
    await clicar('Conectar banco');
    await screen.findByRole('option', { name: 'Conta corrente' });
    expect(screen.queryByRole('option', { name: /CondoConta/ })).not.toBeInTheDocument();
    mudar('Banco ou formato', 'sicredi');
    mudar(/Token de acesso/, 'segredo-do-sicredi');
    mudar('Banco ou formato', 'pjbank');
    mudar('Conta que recebe', CONTA);
    mudar('Credencial de recebimento', 'cred');
    mudar('Chave (X-CHAVE)', 'chave');
    expect(screen.getByText(/Integração a validar em homologação/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(chamadas(rota)).toHaveLength(1));
    expect(JSON.parse(String(chamadas(rota)[0]![1]!.body))).toEqual({
      contaFinanceiraId: CONTA,
      provedor: 'pjbank',
      credenciais: { credencial: 'cred', chave: 'chave' },
    });
  });

  it('o teste ainda sem resposta do banco não aparece como sucesso', async () => {
    abrir({
      [`POST /api/conexoes-bancarias/${CONEXAO}/testar`]: {
        corpo: { ok: false, mensagem: 'Ainda sem resultado.', testadoEm: EM },
      },
    });
    await clicar('Testar');
    await clicar('Confirmar');
    const dialogo = within(await screen.findByRole('dialog'));
    expect(await dialogo.findByText('Ainda sem resultado.')).toBeInTheDocument();
  });

  it('quem não é síndico não busca as conexões e importa o retorno pela última remessa', async () => {
    const chamadas = abrir(
      {
        'POST /api/arquivos': {
          corpo: { id: id(9), nome: 'a.csv', tipo: 'text/csv', tamanho: 3, criadoEm: EM },
        },
        'POST /api/cnab/retornos': {
          status: 409,
          corpo: { erro: 'Este arquivo de retorno já foi processado.', codigo: 'conflito' },
        },
      },
      'administrativo',
    );
    expect(await screen.findByText(remessa.nomeArquivo)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conectar banco' })).not.toBeInTheDocument();
    expect(chamadas('GET /api/conexoes-bancarias')).toHaveLength(0);
    expect(chamadas('GET /api/bancos/documentos')).toHaveLength(0);
    await clicar('Importar retorno');
    mudar('Conexão', remessa.conexaoId);
    fireEvent.change(campo('Arquivo de retorno'), {
      target: { files: [new File(['02RETORNO'], 'CB2011.RET')] },
    });
    await clicar('Importar');
    expect(await screen.findByText(/já foi processado/)).toBeInTheDocument();
    expect(JSON.parse(String(chamadas('POST /api/cnab/retornos')[0]![1]!.body))).toEqual({
      conexaoId: remessa.conexaoId,
      arquivoId: id(9),
    });
  });
});

describe('certificado e token', () => {
  const bloco = (tipo: string) => `-----BEGIN ${tipo}-----\nQUJD\n-----END ${tipo}-----`;

  it('lê PEM em um ou dois arquivos e PFX, e recusa o que não é certificado', async () => {
    const certificado = bloco('CERTIFICATE');
    const chavePrivada = bloco('EC PRIVATE KEY');
    const esperado = { certificado, chavePrivada };
    // O jsdom não tem File.arrayBuffer.
    const arquivo = (texto: string, nome: string) =>
      Object.assign(new File([texto], nome), {
        arrayBuffer: async () => new TextEncoder().encode(texto).buffer as ArrayBuffer,
      });
    expect(
      await lerCertificado([arquivo(certificado, 'c.pem'), arquivo(chavePrivada, 'c.key')]),
    ).toEqual(esperado);
    expect(await lerCertificado([arquivo(`${chavePrivada}\n${certificado}`, 'c.pem')])).toEqual(
      esperado,
    );
    expect(await lerCertificado([arquivo('ABC', 'c.PFX')])).toEqual({ certificadoPfx: 'QUJD' });
    await expect(lerCertificado([arquivo('texto', 'c.pem')])).rejects.toThrow('não é um');
    await expect(lerCertificado([arquivo('x'.repeat(20_000), 'c.pem')])).rejects.toThrow('grande');
  });

  it('gera tokens fortes que a API aceita', () => {
    const tokens = new Set(Array.from({ length: 50 }, gerarToken));
    expect(tokens.size).toBe(50);
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
