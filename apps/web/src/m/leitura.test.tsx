/** Comunicados, documentos, encomendas, ocorrências e multas do morador. */
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { RespostaDe } from '../api/tipos';
import { COND_A, criarMe, membro } from '../test/utilitarios';
import {
  ACESSIVEL,
  EM,
  MINHA,
  SEM_REDE,
  abrir,
  clicar,
  clicarDuasVezes,
  comunicado,
  conferirAcessibilidade,
  enviarDuasVezes,
  id,
  noDialogo,
  pagina,
  preencher,
} from './ajudaTeste';

const ALHEIA = id(90);
/** Quem também é síndico recebe da API os dados de todas as unidades. */
const SINDICO_E_MORADOR = {
  'GET /api/me': {
    corpo: criarMe({
      membros: [membro(COND_A, 'Jardim', 'sindico'), membro(COND_A, 'Jardim', 'morador')],
    }),
  },
};

const encomenda: RespostaDe<'encomendaCriar'> = {
  id: id(3),
  unidadeId: MINHA,
  unidadeRotulo: 'A-101',
  transportadora: 'Correios',
  descricao: null,
  status: 'aguardando',
  recebidaEm: EM,
  retiradaEm: null,
  retiradaPor: null,
};
const ocorrencia: RespostaDe<'ocorrenciaObter'> = {
  id: id(4),
  categoria: 'Barulho',
  descricao: 'Festa de madrugada',
  privada: true,
  status: 'aberta',
  autorNome: 'Ana Souza',
  fotos: [],
  mensagens: [],
  criadoEm: EM,
};
const multa: RespostaDe<'multaCriar'> = {
  id: id(5),
  unidadeId: MINHA,
  tipo: 'multa',
  artigoRegimento: 'Art. 10',
  descricao: 'Barulho',
  valorCentavos: 12_345,
  status: 'notificada',
  prazoDefesa: '2099-12-01',
  defesa: null,
  defesaAnexos: [],
  decisao: null,
  cobrancaId: null,
  criadoEm: EM,
};

describe('comunicados', () => {
  it('confirma a leitura uma vez e não mostra o agendado', async () => {
    const rota = `POST /api/comunicados/${comunicado.id}/leitura`;
    let lido = false;
    const { corpos } = abrir('/m/comunicados', {
      'GET /api/comunicados': () =>
        pagina(
          { ...comunicado, lido },
          { ...comunicado, id: id(8), titulo: 'Futuro', publicadoEm: null, agendadoPara: EM },
        ),
      [rota]: () => {
        lido = true;
        return { corpo: { ok: true } };
      },
    });
    expect(await screen.findByText('Das 8h às 17h.')).toBeInTheDocument();
    expect(screen.queryByText('Futuro')).not.toBeInTheDocument();
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
    await clicarDuasVezes('Confirmar leitura');
    expect((await screen.findAllByText('Leitura confirmada.')).length).toBeGreaterThan(0);
    expect(corpos(rota)).toHaveLength(1);
  });

  it('sem conexão, não marca como lido', async () => {
    abrir('/m/comunicados', {
      'GET /api/comunicados': pagina(comunicado),
      [`POST /api/comunicados/${comunicado.id}/leitura`]: SEM_REDE,
    });
    await clicar('Confirmar leitura');
    expect(await screen.findByText(/Sem conexão/)).toBeInTheDocument();
    expect(screen.queryByText('Leitura confirmada.')).not.toBeInTheDocument();
  });
});

it('documentos: lista, filtra por pasta e mostra o vazio', async () => {
  abrir('/m/documentos', {
    'GET /api/documentos': (_i, url) =>
      url.includes('pasta=atas')
        ? pagina()
        : pagina({
            id: id(6),
            titulo: 'Regimento interno',
            pasta: 'regimento',
            visibilidade: 'publica',
            versao: 2,
            hashSha256: 'a'.repeat(64),
            arquivo: { id: id(7), nome: 'r.pdf', tipo: 'application/pdf', tamanho: 3 },
            assinado: false,
            criadoEm: EM,
          }),
  });
  expect(
    await screen.findByRole('button', { name: 'Baixar Regimento interno' }),
  ).toBeInTheDocument();
  expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  preencher('Pasta', 'atas');
  expect(await screen.findByText('Nenhum documento nesta pasta.')).toBeInTheDocument();
});

describe('quem também é da gestão vê só o que é dele em /m', () => {
  it('encomendas', async () => {
    abrir('/m/encomendas', {
      ...SINDICO_E_MORADOR,
      'GET /api/encomendas': pagina(encomenda, {
        ...encomenda,
        id: id(30),
        unidadeId: ALHEIA,
        unidadeRotulo: 'B-999',
      }),
    });
    expect(await screen.findByText('Esperando na portaria')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('B-999');
  });

  it('multas', async () => {
    abrir('/m/multas', {
      ...SINDICO_E_MORADOR,
      'GET /api/multas': pagina({
        ...multa,
        unidadeId: ALHEIA,
        descricao: 'Multa do vizinho',
      }),
    });
    expect(await screen.findByText('Nenhuma multa ou advertência.')).toBeInTheDocument();
    expect(screen.queryByText('Multa do vizinho')).not.toBeInTheDocument();
  });

  it('ocorrências privadas', async () => {
    abrir('/m/ocorrencias', {
      ...SINDICO_E_MORADOR,
      'GET /api/ocorrencias': pagina({ ...ocorrencia, autorNome: 'Outra Pessoa' }),
    });
    expect(await screen.findByText('Nenhuma ocorrência.')).toBeInTheDocument();
  });
});

describe('ocorrências', () => {
  it('abre privada por padrão, uma vez só, e mostra os erros dos campos', async () => {
    const rota = 'POST /api/ocorrencias';
    const { corpos } = abrir('/m/ocorrencias', {
      'GET /api/ocorrencias': pagina(),
      [rota]: { corpo: ocorrencia },
    });
    await clicar('Nova ocorrência');
    enviarDuasVezes();
    expect((await noDialogo().findAllByText('Campo obrigatório.')).length).toBe(2);
    preencher('Assunto', 'Barulho');
    preencher('O que aconteceu', 'Festa');
    expect(conferirAcessibilidade().semNome).toBe(0);
    enviarDuasVezes();
    expect(await screen.findByText('Ocorrência aberta.')).toBeInTheDocument();
    expect(corpos(rota)).toEqual([
      {
        categoria: 'Barulho',
        descricao: 'Festa',
        fotoIds: [],
        privada: true,
        unidadeId: MINHA,
      },
    ]);
  });

  it('só quem abriu responde, sem mudar a situação', async () => {
    const rota = `POST /api/ocorrencias/${ocorrencia.id}/mensagens`;
    const { corpos } = abrir('/m/ocorrencias', {
      'GET /api/ocorrencias': pagina(ocorrencia, {
        ...ocorrencia,
        id: id(40),
        categoria: 'Luz',
        privada: false,
        autorNome: 'Outra Pessoa',
      }),
      [rota]: { corpo: ocorrencia },
    });
    expect(await screen.findByText('Luz')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Responder' })).toHaveLength(1);
    await clicar('Responder');
    preencher('Mensagem', 'Continua.');
    enviarDuasVezes();
    expect(await screen.findByText('Resposta enviada.')).toBeInTheDocument();
    expect(corpos(rota)).toEqual([{ texto: 'Continua.' }]);
  });
});

describe('multas', () => {
  it('envia a defesa com anexo, uma vez', async () => {
    const rota = `POST /api/multas/${multa.id}/defesa`;
    const arquivo = { id: id(70), nome: 'prova.pdf', tipo: 'application/pdf', tamanho: 3 };
    const { corpos } = abrir('/m/multas', {
      'GET /api/multas': pagina(multa),
      'POST /api/arquivos': { corpo: { ...arquivo, criadoEm: EM } },
      [rota]: { corpo: { ...multa, status: 'em_defesa', defesa: 'Não fui eu' } },
    });
    expect(await screen.findByText('R$ 123,45')).toBeInTheDocument();
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
    await clicar('Enviar defesa');
    fireEvent.change(noDialogo().getByLabelText('Sua defesa'), {
      target: { value: 'Não fui eu' },
    });
    fireEvent.change(noDialogo().getByLabelText(/Anexos/), {
      target: { files: [new File(['pdf'], 'prova.pdf')] },
    });
    enviarDuasVezes();
    expect(await screen.findByText('Defesa enviada.')).toBeInTheDocument();
    expect(corpos('POST /api/arquivos')).toHaveLength(1);
    expect(corpos(rota)).toEqual([{ texto: 'Não fui eu', anexoIds: [arquivo.id] }]);
  });

  it('sem botão de defesa depois do prazo ou da decisão', async () => {
    abrir('/m/multas', {
      'GET /api/multas': pagina(
        { ...multa, prazoDefesa: '2020-01-01' },
        { ...multa, id: id(51), status: 'mantida', decisao: 'Mantida pelo síndico.' },
      ),
    });
    expect(await screen.findByText('Mantida pelo síndico.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar defesa' })).not.toBeInTheDocument();
  });
});
