/** Documentos da gestão (PRD §5.2, §10.6). A assinatura é do módulo de assembleia. */
import { useState } from 'react';
import { CONTABIL, GESTAO, OPERACAO } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Seletor, Tabela } from '../../ui';
import { Acao, Acoes, Baixar, Filtros, gravar, usePode } from '../financeiro/comum';
import { Lista, formatarDataHora } from '../painel/comum';
import { Pagina, opcoesDe, usePaginas } from '../comunicados/comum';

type Documento = RespostaDe<'documentoObter'>;
type Pasta = Documento['pasta'];

export const PASTA: Record<Pasta, string> = {
  convencao: 'Convenção',
  regimento: 'Regimento',
  atas: 'Atas',
  prestacoes_contas: 'Prestações de contas',
  contratos: 'Contratos',
  laudos: 'Laudos',
  outros: 'Outros',
};
const VISIBILIDADE: Record<Documento['visibilidade'], string> = {
  publica: 'Moradores',
  conselho: 'Gestão, conselho e contador',
  gestao: 'Só a gestão',
};
/** O contador só publica o que é fiscal (a API confere). */
const PASTAS_CONTADOR: readonly string[] = ['prestacoes_contas', 'outros'];

const VISIVEL_PARA = {
  nome: 'visibilidade',
  rotulo: 'Quem pode ver',
  tipo: 'selecao',
  opcoes: opcoesDe(VISIBILIDADE),
} as const;
const ARQUIVO = {
  nome: 'arquivoId',
  rotulo: 'Arquivo',
  tipo: 'arquivo',
  aceita: '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.csv',
} as const;

function AcoesDoDocumento({ documento: d }: { documento: Documento }) {
  const pode = usePode();
  const publica = pode(OPERACAO) || (pode(CONTABIL) && PASTAS_CONTADOR.includes(d.pasta));
  return (
    <Acoes>
      <Baixar rota="documentoBaixar" params={{ id: d.id }} nome={d.arquivo.nome}>
        Baixar
      </Baixar>
      {publica ? (
        <Acao
          rotulo="Nova versão"
          titulo={`Nova versão de ${d.titulo}`}
          descricao="A versão atual continua guardada."
          campos={[
            { nome: 'titulo', rotulo: 'Título', inicial: d.titulo },
            { ...VISIVEL_PARA, inicial: d.visibilidade },
            ARQUIVO,
          ]}
          enviar={gravar('documentoCriar', undefined, { pasta: d.pasta, versaoDe: d.id })}
          sucesso="Nova versão publicada."
        />
      ) : null}
      {pode(GESTAO) && !d.assinado ? (
        <Acao
          rotulo="Remover"
          titulo={`Remover ${d.titulo}?`}
          descricao="Documento assinado ou em uso não pode ser removido."
          variante="perigo"
          enviar={gravar('documentoRemover', { id: d.id })}
          sucesso="Documento removido."
        />
      ) : null}
    </Acoes>
  );
}

export function Documentos() {
  const pode = usePode();
  const [pasta, setPasta] = useState('');
  const consulta = usePaginas('documentosListar', {
    pasta: (pasta || undefined) as Pasta | undefined,
  });
  const pastas = opcoesDe(PASTA);
  return (
    <Pagina
      titulo="Documentos"
      acoes={
        pode(CONTABIL) ? (
          <Acao
            rotulo="Novo documento"
            variante="primario"
            campos={[
              { nome: 'titulo', rotulo: 'Título' },
              {
                nome: 'pasta',
                rotulo: 'Pasta',
                tipo: 'selecao',
                opcoes: pode(OPERACAO)
                  ? pastas
                  : pastas.filter((p) => PASTAS_CONTADOR.includes(p.valor)),
              },
              VISIVEL_PARA,
              ARQUIVO,
            ]}
            enviar={gravar('documentoCriar')}
            sucesso="Documento publicado."
          />
        ) : null
      }
    >
      <Filtros>
        <Seletor rotulo="Pasta" vazio="Todas" valor={pasta} onValor={setPasta} opcoes={pastas} />
      </Filtros>
      <Lista consulta={consulta}>
        {(itens) => (
          <Tabela
            legenda="Documentos"
            legendaOculta
            linhas={itens}
            chaveLinha={(d) => d.id}
            vazio="Nenhum documento."
            colunas={[
              { chave: 'titulo', titulo: 'Título' },
              { chave: 'pasta', titulo: 'Pasta', render: (d) => PASTA[d.pasta] },
              { chave: 'versao', titulo: 'Versão' },
              {
                chave: 'visibilidade',
                titulo: 'Quem pode ver',
                render: (d) => VISIBILIDADE[d.visibilidade],
              },
              {
                chave: 'assinado',
                titulo: 'Assinado',
                render: (d) => (d.assinado ? 'Sim' : 'Não'),
              },
              {
                chave: 'criadoEm',
                titulo: 'Publicado em',
                render: (d) => formatarDataHora(d.criadoEm),
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (d) => <AcoesDoDocumento documento={d} />,
              },
            ]}
          />
        )}
      </Lista>
    </Pagina>
  );
}
