import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { limparDadosDeCondominio } from '../../api/consultas';
import { definirCondominioAtivo, useCondominioArmazenado } from '../../api/estado';
import { Cobrancas } from '../../gestao/financeiro/Cobrancas';
import { ContasPagar } from '../../gestao/financeiro/ContasPagar';
import { Lancamentos } from '../../gestao/financeiro/Lancamentos';
import { Painel } from '../../gestao/painel/Painel';
import { Conteudo, useConsulta } from '../../gestao/painel/comum';
import { Aviso, Seletor, Tabela } from '../../ui';
import { Cabecalho, Selo, formatarDataHora, useFiltros } from './comum';
import s from './Super.module.css';

/** Acessos de suporte concedidos pelos síndicos (72 h), com condomínio, validade e uso. */
export function Suporte() {
  const { valores, definir } = useFiltros(['todos'] as const);
  const lista = useConsulta(['superAcessosSuporte', valores.todos], (signal) =>
    chamar('superAcessosSuporte', { signal, query: valores.todos === '1' ? { todos: '1' } : {} }),
  );
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Acessos de suporte" />
      <p className={s.suave}>
        Só o síndico concede o acesso, por 72 horas. A visita é só de leitura e cada consulta fica
        na auditoria do condomínio.
      </p>
      <div className={s.filtros}>
        <Seletor
          rotulo="Mostrar"
          valor={valores.todos || '0'}
          onValor={(v) => definir({ todos: v === '1' ? '1' : '' })}
          opcoes={[
            { valor: '0', rotulo: 'Só os vigentes' },
            { valor: '1', rotulo: 'Todos (últimos 200)' },
          ]}
        />
      </div>
      <Conteudo consulta={lista}>
        {(d) => (
          <Tabela
            legenda="Acessos de suporte"
            legendaOculta
            linhas={d.itens}
            chaveLinha={(a) => a.id}
            vazio="Nenhum acesso de suporte."
            colunas={[
              {
                chave: 'cond',
                titulo: 'Condomínio',
                render: (a) => (
                  <Link to={`/super/clientes/${a.condominioId}`}>{a.condominioNome}</Link>
                ),
              },
              { chave: 'por', titulo: 'Concedido por', render: (a) => a.concedidoPorNome ?? '—' },
              { chave: 'motivo', titulo: 'Motivo', render: (a) => a.motivo },
              { chave: 'expira', titulo: 'Expira', render: (a) => formatarDataHora(a.expiraEm) },
              {
                chave: 'uso',
                titulo: 'Uso',
                render: (a) =>
                  `${a.usos} leitura(s)${a.ultimoUsoEm ? `, última em ${formatarDataHora(a.ultimoUsoEm)}` : ''}`,
              },
              {
                chave: 'sit',
                titulo: 'Situação',
                render: (a) =>
                  a.revogadoEm ? (
                    <Selo valor="cancelada" texto="Revogado" />
                  ) : new Date(a.expiraEm) < new Date() ? (
                    <Selo valor="cancelada" texto="Expirado" />
                  ) : (
                    <Link to={`/super/clientes/${a.condominioId}/visita`}>Abrir visita</Link>
                  ),
              },
            ]}
          />
        )}
      </Conteudo>
    </div>
  );
}

const ABAS = {
  painel: { rotulo: 'Painel', tela: <Painel /> },
  cobrancas: { rotulo: 'Cobranças', tela: <Cobrancas /> },
  receitas: { rotulo: 'Receitas', tela: <Lancamentos tipo="receita" /> },
  despesas: { rotulo: 'Despesas', tela: <Lancamentos tipo="despesa" /> },
  contas: { rotulo: 'Contas a pagar', tela: <ContasPagar /> },
};

/** As telas da gestão, só para leitura: a API confere o acesso e recusa qualquer escrita. */
export function VisitaSuporte() {
  const { id = '' } = useParams();
  const ativo = useCondominioArmazenado();
  const cliente = useQueryClient();
  const [aba, setAba] = useState<keyof typeof ABAS>('painel');
  useEffect(() => {
    limparDadosDeCondominio(cliente);
    definirCondominioAtivo(id);
    // Ao sair, nada do condomínio fica no aparelho.
    return () => {
      definirCondominioAtivo(null);
      limparDadosDeCondominio(cliente);
    };
  }, [id, cliente]);
  return (
    <div className={s.pilha}>
      <Link to={`/super/clientes/${id}`}>Encerrar a visita</Link>
      <Aviso tipo="alerta">
        Visita de suporte, só para leitura. Cada consulta fica na auditoria do condomínio. Sem
        acesso concedido pelo síndico, as telas abaixo mostram erro.
      </Aviso>
      <div className={s.abas} role="tablist" aria-label="Telas da visita">
        {(Object.keys(ABAS) as (keyof typeof ABAS)[]).map((chave) => (
          <button
            key={chave}
            type="button"
            role="tab"
            aria-selected={chave === aba}
            className={`${s.aba} ${chave === aba ? s.abaAtiva : ''}`}
            onClick={() => setAba(chave)}
          >
            {ABAS[chave].rotulo}
          </button>
        ))}
      </div>
      {ativo === id ? <div key={aba}>{ABAS[aba].tela}</div> : null}
    </div>
  );
}
