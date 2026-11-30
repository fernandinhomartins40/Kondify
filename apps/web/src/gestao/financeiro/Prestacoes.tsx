/** Prestação de contas (PRD §7.8) e exportação ao contador (PRD §7.11). */
import { useState } from 'react';
import {
  CONSELHO,
  CONTABIL,
  GESTAO,
  formatarCompetencia,
  formatarReais,
  somarMeses,
} from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Cartao, Tabela, ValorEmReais } from '../../ui';
import {
  Acao,
  Acoes,
  Baixar,
  Pagina,
  Paginada,
  Resumo,
  gravar,
  mesAtual,
  usePode,
  type Valores,
} from './comum';
import s from './financeiro.module.css';

type Prestacao = RespostaDe<'prestacaoObter'>;
type Balancete = Prestacao['balancete'];

const STATUS: Record<Prestacao['status'], string> = {
  rascunho: 'Rascunho',
  enviada: 'Com o conselho',
  devolvida: 'Devolvida: gere de novo',
  aprovada: 'Aprovada pelo conselho',
  publicada: 'Publicada aos moradores',
};

function Grupos({ legenda, itens }: { legenda: string; itens: Balancete['receitas'] }) {
  return (
    <Tabela
      legenda={legenda}
      linhas={itens.map((item, i) => ({ ...item, chave: String(i) }))}
      chaveLinha={(g) => g.chave}
      colunas={[
        { chave: 'grupo', titulo: 'Grupo' },
        {
          chave: 'valor',
          titulo: 'Valor',
          alinhamento: 'direita',
          render: (g) => <ValorEmReais centavos={g.valorCentavos} />,
        },
      ]}
    />
  );
}

function BalanceteDoMes({ balancete: b }: { balancete: Balancete }) {
  const maior = Math.max(
    1,
    ...b.orcadoRealizado.flatMap((o) => [o.orcadoCentavos, o.realizadoCentavos]),
  );
  const barra = (rotulo: string, valor: number) => (
    <>
      <ValorEmReais centavos={valor} />
      <progress className={s.barra} max={maior} value={Math.max(0, valor)} aria-label={rotulo} />
    </>
  );
  return (
    <>
      <Resumo
        itens={[
          ['Saldo inicial', formatarReais(b.saldoInicialCentavos)],
          [
            'Saldo final',
            formatarReais(b.saldoFinalPorConta.reduce((t, c) => t + c.saldoCentavos, 0)),
          ],
          ['Inadimplência (principal)', formatarReais(b.inadimplenciaCentavos)],
        ]}
      />
      <Grupos legenda="Receitas" itens={b.receitas} />
      <Grupos legenda="Despesas" itens={b.despesas} />
      <Grupos
        legenda="Saldo final por conta"
        itens={b.saldoFinalPorConta.map((c) => ({
          grupo: c.conta,
          valorCentavos: c.saldoCentavos,
        }))}
      />
      <Tabela
        legenda="Orçado x realizado"
        linhas={b.orcadoRealizado.map((item, i) => ({ ...item, chave: String(i) }))}
        chaveLinha={(o) => o.chave}
        colunas={[
          { chave: 'grupo', titulo: 'Grupo' },
          {
            chave: 'orcado',
            titulo: 'Orçado',
            render: (o) => barra(`Orçado em ${o.grupo}`, o.orcadoCentavos),
          },
          {
            chave: 'realizado',
            titulo: 'Realizado',
            render: (o) => barra(`Realizado em ${o.grupo}`, o.realizadoCentavos),
          },
        ]}
      />
    </>
  );
}

function AcoesDaPrestacao({ prestacao: p }: { prestacao: Prestacao }) {
  const pode = usePode();
  const params = { id: p.id };
  return (
    <Acoes>
      {p.documentoId ? (
        <Baixar
          rota="documentoBaixar"
          params={{ id: p.documentoId }}
          nome={`prestacao-de-contas-${p.competencia}.pdf`}
        >
          PDF
        </Baixar>
      ) : null}
      {p.status === 'rascunho' && pode(GESTAO) ? (
        <Acao
          rotulo="Enviar ao conselho"
          enviar={gravar('prestacaoEnviar', params)}
          sucesso="Prestação enviada ao conselho."
        />
      ) : null}
      {p.status === 'enviada' && pode(CONSELHO) ? (
        <>
          <Acao
            rotulo="Aprovar"
            titulo={`Aprovar ${formatarCompetencia(p.competencia)}`}
            enviar={gravar('prestacaoAprovar', params)}
            sucesso="Prestação aprovada."
          />
          <Acao
            rotulo="Devolver"
            variante="perigo"
            campos={[{ nome: 'comentario', rotulo: 'O que precisa mudar' }]}
            enviar={gravar('prestacaoDevolver', params)}
            sucesso="Prestação devolvida."
          />
        </>
      ) : null}
      {p.status === 'aprovada' && pode(GESTAO) ? (
        <Acao
          rotulo="Publicar"
          descricao="O balancete e o PDF ficam visíveis a todos os moradores."
          enviar={gravar('prestacaoPublicar', params)}
          sucesso="Prestação publicada."
        />
      ) : null}
    </Acoes>
  );
}

const COLUNAS = [
  ['data', 'Data'],
  ['codigo_conta', 'Código da conta'],
  ['conta', 'Conta'],
  ['historico', 'Histórico'],
  ['documento', 'Documento'],
  ['fornecedor', 'Fornecedor'],
  ['tipo', 'Tipo'],
  ['valor', 'Valor'],
] as const;

function exportar({ competencia, incluirAnexos, ...marcadas }: Valores) {
  const colunas = COLUNAS.map(([c]) => c).filter((c) => marcadas[c]);
  return gravar('exportacaoContador')({ competencia, incluirAnexos, colunas });
}

export function Prestacoes() {
  const pode = usePode();
  const [exportacao, setExportacao] = useState<RespostaDe<'exportacaoObter'> | null>(null);
  const mes = {
    nome: 'competencia',
    rotulo: 'Mês',
    tipo: 'mes' as const,
    inicial: somarMeses(mesAtual(), -1),
  };
  return (
    <Pagina
      titulo="Prestação de contas"
      acoes={
        <>
          {pode(GESTAO) ? (
            <Acao
              rotulo="Gerar prestação"
              variante="primario"
              descricao="O mês precisa estar fechado."
              campos={[mes]}
              enviar={gravar('prestacaoCriar')}
              sucesso="Prestação gerada. Confira e envie ao conselho."
            />
          ) : null}
          {pode(CONTABIL) ? (
            <Acao
              rotulo="Exportar ao contador"
              descricao="Gera um CSV com os lançamentos do mês e, se quiser, um ZIP com os anexos."
              campos={[
                mes,
                {
                  nome: 'incluirAnexos',
                  rotulo: 'Incluir os anexos (ZIP)',
                  tipo: 'marcacao',
                  inicial: 'sim',
                },
                ...COLUNAS.map(([nome, rotulo]) => ({
                  nome,
                  rotulo: `Coluna: ${rotulo}`,
                  tipo: 'marcacao' as const,
                  inicial: 'sim',
                })),
              ]}
              enviar={exportar}
              sucesso={(r) => {
                setExportacao(r);
                return 'Exportação pronta para baixar.';
              }}
            />
          ) : null}
        </>
      }
    >
      {exportacao ? (
        <Cartao titulo="Exportação ao contador">
          <Acoes>
            {(['csv', 'zip'] as const).map((formato) =>
              (formato === 'csv' ? exportacao.urlCsv : exportacao.urlZip) ? (
                <Baixar
                  key={formato}
                  rota="exportacaoBaixar"
                  params={{ id: exportacao.id }}
                  query={`?formato=${formato}`}
                  nome={`lancamentos.${formato}`}
                >
                  Baixar {formato.toUpperCase()}
                </Baixar>
              ) : null,
            )}
          </Acoes>
        </Cartao>
      ) : null}
      <Paginada rota="prestacoesListar">
        {(itens) =>
          itens.length ? (
            itens.map((p) => (
              <Cartao
                key={p.id}
                titulo={formatarCompetencia(p.competencia)}
                acoes={<AcoesDaPrestacao prestacao={p} />}
              >
                <p>{STATUS[p.status]}</p>
                {p.comentarios.length ? (
                  <ul>
                    {p.comentarios.map((c) => (
                      <li key={`${c.em}${c.autor}`}>
                        {c.autor}: {c.texto}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <details>
                  <summary>Ver balancete</summary>
                  <div className={s.pagina}>
                    <BalanceteDoMes balancete={p.balancete} />
                  </div>
                </details>
              </Cartao>
            ))
          ) : (
            <p>Nenhuma prestação de contas. Feche um mês e gere a primeira.</p>
          )
        }
      </Paginada>
    </Pagina>
  );
}
