/** /m/comunicados, /m/documentos e /m/encomendas (PRD §5.3, §10.1, §10.5, §10.6). */
import { useState } from 'react';
import { chamar } from '../api/cliente';
import type { RespostaDe } from '../api/tipos';
import { PASTA } from '../gestao/documentos/Documentos';
import { Pagina, Texto, opcoesDe } from '../gestao/comunicados/comum';
import { Baixar, Filtros } from '../gestao/financeiro/comum';
import { formatarDataHora, useAcao } from '../gestao/painel/comum';
import { Botao, Seletor } from '../ui';
import { CHAVE, Cartoes, Itens, Linha, useMinhasUnidades } from './comum';

type Comunicado = RespostaDe<'comunicadoObter'>;

function CartaoComunicado({ c }: { c: Comunicado }) {
  const { enviando, executar, aviso } = useAcao(CHAVE);
  return (
    <li>
      <h2>{c.titulo}</h2>
      <p>
        {c.fixado ? 'Fixado. ' : ''}
        {c.publicadoEm ? formatarDataHora(c.publicadoEm) : 'Agendado'}
      </p>
      <Texto>{c.corpo}</Texto>
      <Linha>
        {c.anexos.map((a) => (
          <Baixar key={a.id} rota="arquivoBaixar" params={{ id: a.id }} nome={a.nome}>
            {a.nome}
          </Baixar>
        ))}
      </Linha>
      {aviso}
      {c.lido ? (
        <p>{c.exigeConfirmacao ? 'Leitura confirmada.' : 'Lido.'}</p>
      ) : (
        <Botao
          variante={c.exigeConfirmacao ? 'primario' : 'secundario'}
          carregando={enviando}
          onClick={() =>
            void executar(
              () => chamar('comunicadoLeitura', { params: { id: c.id } }),
              'Leitura confirmada.',
            )
          }
        >
          {c.exigeConfirmacao ? 'Confirmar leitura' : 'Marcar como lido'}
        </Botao>
      )}
    </li>
  );
}

export function Comunicados() {
  return (
    <Pagina titulo="Comunicados">
      {/* Agendado ainda não foi publicado: só aparece para quem opera, na gestão. */}
      <Itens
        rota="comunicadosListar"
        filtro={(c) => c.publicadoEm !== null}
        vazio="Nenhum comunicado."
      >
        {(itens) => (
          <Cartoes rotulo="Comunicados">
            {itens.map((c) => (
              <CartaoComunicado key={c.id} c={c} />
            ))}
          </Cartoes>
        )}
      </Itens>
    </Pagina>
  );
}

export function Documentos() {
  const [pasta, setPasta] = useState('');
  return (
    <Pagina titulo="Documentos">
      <Filtros>
        <Seletor
          rotulo="Pasta"
          vazio="Todas"
          valor={pasta}
          onValor={setPasta}
          opcoes={opcoesDe(PASTA)}
        />
      </Filtros>
      <Itens
        rota="documentosListar"
        query={{ pasta: (pasta || undefined) as keyof typeof PASTA | undefined }}
        vazio="Nenhum documento nesta pasta."
      >
        {(itens) => (
          <Cartoes rotulo="Documentos">
            {itens.map((d) => (
              <li key={d.id}>
                <h2>{d.titulo}</h2>
                <p>
                  {PASTA[d.pasta]}, versão {d.versao}, {formatarDataHora(d.criadoEm)}
                  {d.assinado ? '. Assinado' : ''}
                </p>
                <Baixar rota="documentoBaixar" params={{ id: d.id }} nome={d.arquivo.nome}>
                  Baixar {d.titulo}
                </Baixar>
              </li>
            ))}
          </Cartoes>
        )}
      </Itens>
    </Pagina>
  );
}

export function Encomendas() {
  const minhas = useMinhasUnidades().map((u) => u.id);
  return (
    <Pagina titulo="Encomendas">
      <Itens
        rota="encomendasListar"
        filtro={(e) => minhas.includes(e.unidadeId)}
        vazio="Nenhuma encomenda."
      >
        {(itens) => (
          <Cartoes rotulo="Encomendas">
            {itens.map((e) => (
              <li key={e.id}>
                <h2>{e.status === 'aguardando' ? 'Esperando na portaria' : 'Retirada'}</h2>
                <p>
                  {e.unidadeRotulo}. Chegou em {formatarDataHora(e.recebidaEm)}
                </p>
                {e.transportadora || e.descricao ? (
                  <p>{[e.transportadora, e.descricao].filter(Boolean).join(' · ')}</p>
                ) : null}
                {e.retiradaEm ? (
                  <p>
                    Retirada por {e.retiradaPor} em {formatarDataHora(e.retiradaEm)}
                  </p>
                ) : null}
              </li>
            ))}
          </Cartoes>
        )}
      </Itens>
    </Pagina>
  );
}
