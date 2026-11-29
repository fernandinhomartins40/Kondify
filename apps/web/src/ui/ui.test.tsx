import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  Aviso,
  Botao,
  BotaoLink,
  CaixaMarcacao,
  Campo,
  Carregando,
  Cartao,
  Modal,
  ProvedorToast,
  Seletor,
  Tabela,
  ValorEmReais,
  useToast,
} from '.';

describe('Botao', () => {
  it('é type="button" por padrão e anuncia carregando', () => {
    const clique = vi.fn();
    const { rerender } = render(<Botao onClick={clique}>Salvar</Botao>);
    const b = screen.getByRole('button', { name: 'Salvar' });
    expect(b).toHaveAttribute('type', 'button');
    fireEvent.click(b);
    expect(clique).toHaveBeenCalledOnce();
    rerender(
      <Botao onClick={clique} carregando>
        Salvar
      </Botao>,
    );
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
  });

  it('BotaoLink navega como link', () => {
    render(
      <MemoryRouter>
        <BotaoLink to="/entrar">Entrar</BotaoLink>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/entrar');
  });
});

describe('Campo', () => {
  function Controlado(props: { erro?: string; senha?: boolean }) {
    const [v, setV] = useState('');
    return <Campo rotulo="E-mail" valor={v} onValor={setV} ajuda="Seu e-mail" {...props} />;
  }

  it('liga rótulo, ajuda e erro ao input', () => {
    const { rerender } = render(<Controlado />);
    const input = screen.getByLabelText('E-mail');
    fireEvent.change(input, { target: { value: 'a@b.com' } });
    expect(input).toHaveValue('a@b.com');
    expect(input).toHaveAccessibleDescription('Seu e-mail');
    rerender(<Controlado erro="E-mail inválido." />);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('E-mail inválido.');
    expect(screen.getByRole('alert')).toHaveTextContent('E-mail inválido.');
  });

  it('senha tem botão de mostrar/ocultar', () => {
    render(<Controlado senha />);
    const input = screen.getByLabelText('E-mail');
    expect(input).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }));
    expect(input).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Ocultar senha' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('opcional aparece no rótulo', () => {
    render(<Campo rotulo="CPF" opcional valor="" onValor={() => undefined} />);
    expect(screen.getByLabelText('CPF (opcional)')).toBeInTheDocument();
  });
});

describe('Seletor e CaixaMarcacao', () => {
  it('seletor nativo com opções e opção vazia', () => {
    const mudar = vi.fn();
    render(
      <Seletor
        rotulo="Bloco"
        valor=""
        vazio="Selecione"
        onValor={mudar}
        opcoes={[
          { valor: 'a', rotulo: 'Bloco A' },
          { valor: 'b', rotulo: 'Bloco B' },
        ]}
      />,
    );
    const sel = screen.getByRole('combobox', { name: 'Bloco' });
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.change(sel, { target: { value: 'b' } });
    expect(mudar).toHaveBeenCalledWith('b');
  });

  it('caixa de marcação com erro', () => {
    const mudar = vi.fn();
    render(
      <CaixaMarcacao marcado={false} onMarcado={mudar} erro="Aceite os termos para continuar.">
        Aceito
      </CaixaMarcacao>,
    );
    const cb = screen.getByRole('checkbox', { name: 'Aceito' });
    fireEvent.click(cb);
    expect(mudar).toHaveBeenCalledWith(true);
    expect(cb).toHaveAccessibleDescription('Aceite os termos para continuar.');
  });
});

describe('Cartao, Aviso, Carregando', () => {
  it('cartão com título vira região rotulada', () => {
    render(<Cartao titulo="Saldo">conteúdo</Cartao>);
    expect(screen.getByRole('region', { name: 'Saldo' })).toHaveTextContent('conteúdo');
  });

  it('aviso de erro é alert; informativo é status', () => {
    render(
      <>
        <Aviso tipo="erro">Falhou</Aviso>
        <Aviso>Informação</Aviso>
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Falhou');
    expect(screen.getByRole('status')).toHaveTextContent('Informação');
  });

  it('carregando é anunciado', () => {
    render(<Carregando />);
    expect(screen.getByRole('status')).toHaveTextContent('Carregando…');
  });
});

describe('Tabela', () => {
  const colunas = [
    { chave: 'unidade', titulo: 'Unidade' },
    {
      chave: 'valor',
      titulo: 'Valor',
      alinhamento: 'direita' as const,
      render: (l: { valor: number }) => <ValorEmReais centavos={l.valor} />,
    },
  ];

  it('cabeçalhos com scope e células', () => {
    render(
      <Tabela
        legenda="Cobranças"
        colunas={colunas}
        linhas={[{ id: '1', unidade: 'A-101', valor: 123456 }]}
        chaveLinha={(l) => l.id}
      />,
    );
    expect(screen.getByRole('table', { name: 'Cobranças' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Unidade' })).toHaveAttribute('scope', 'col');
    expect(screen.getByRole('cell', { name: 'A-101' })).toBeInTheDocument();
    expect(screen.getByText('R$ 1.234,56')).toBeInTheDocument();
  });

  it('mensagem quando vazia', () => {
    render(
      <Tabela
        legenda="Cobranças"
        colunas={colunas}
        linhas={[]}
        chaveLinha={() => ''}
        vazio="Nenhuma cobrança."
      />,
    );
    expect(screen.getByText('Nenhuma cobrança.')).toBeInTheDocument();
  });
});

describe('ValorEmReais', () => {
  it('formata centavos inteiros e colore entradas e saídas', () => {
    const { container } = render(
      <>
        <ValorEmReais centavos={-5050} colorir />
        <ValorEmReais centavos={100} sinal />
        <ValorEmReais centavos={0} />
      </>,
    );
    expect(container).toHaveTextContent('-R$ 50,50');
    expect(container).toHaveTextContent('+R$ 1,00');
    expect(container).toHaveTextContent('R$ 0,00');
  });

  it('recusa valor não inteiro (dinheiro sempre em centavos)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<ValorEmReais centavos={10.5} />)).toThrow();
  });
});

describe('Modal', () => {
  it('é um diálogo acessível, foca o primeiro controle e fecha com Esc', () => {
    const fechar = vi.fn();
    render(
      <Modal aberto titulo="Confirmar" descricao="Tem certeza?" onFechar={fechar}>
        <button type="button">Ok</button>
      </Modal>,
    );
    const dialogo = screen.getByRole('dialog', { name: 'Confirmar' });
    expect(dialogo).toHaveAttribute('aria-modal', 'true');
    expect(dialogo).toHaveAccessibleDescription('Tem certeza?');
    expect(screen.getByRole('button', { name: 'Fechar' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(fechar).toHaveBeenCalledOnce();
  });

  it('fechado não renderiza', () => {
    render(<Modal aberto={false} titulo="X" onFechar={() => undefined} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('semFechar ignora Esc', () => {
    const fechar = vi.fn();
    render(<Modal aberto semFechar titulo="Obrigatório" onFechar={fechar} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(fechar).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Fechar' })).not.toBeInTheDocument();
  });
});

describe('Toast', () => {
  it('mostra e some depois do tempo', () => {
    vi.useFakeTimers();
    function Disparo() {
      const toast = useToast();
      return <button onClick={() => toast('Código copiado', 'sucesso')}>copiar</button>;
    }
    render(
      <ProvedorToast duracaoMs={1000}>
        <Disparo />
      </ProvedorToast>,
    );
    fireEvent.click(screen.getByText('copiar'));
    expect(screen.getByRole('status')).toHaveTextContent('Código copiado');
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(screen.queryByText('Código copiado')).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});
