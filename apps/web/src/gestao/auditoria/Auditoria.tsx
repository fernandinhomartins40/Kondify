/** /gestao/auditoria: quem fez o quê, quando e de onde (síndico e conselho, PRD §5.2). */
import { LEITURA_AUDITORIA } from '@kondify/shared';
import { useState, type FormEvent } from 'react';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Aviso, Botao, Campo, Cartao, Modal, Tabela } from '../../ui';
import { Lista, formatarDataHora, usePaginada, usePode } from '../painel/comum';
import s from '../painel/Comum.module.css';

type Item = RespostaDe<'auditoriaListar'>['itens'][number];

const SEM_FILTRO = { entidade: '', de: '', ate: '' };

export function Auditoria() {
  const pode = usePode(LEITURA_AUDITORIA);
  const [form, setForm] = useState(SEM_FILTRO);
  const [filtro, setFiltro] = useState(SEM_FILTRO);
  const [aberto, setAberto] = useState<Item | null>(null);
  const trilha = usePaginada<Item>(
    ['auditoria', filtro],
    (cursor, signal) =>
      chamar('auditoriaListar', {
        signal,
        query: {
          cursor,
          entidade: filtro.entidade || undefined,
          de: filtro.de || undefined,
          ate: filtro.ate || undefined,
        },
      }),
    pode,
  );

  function filtrar(e: FormEvent) {
    e.preventDefault();
    setFiltro({ ...form, entidade: form.entidade.trim() });
  }

  return (
    <div className={s.pilha}>
      <h1>Auditoria</h1>
      {!pode ? (
        <Aviso tipo="info">A auditoria é visível para o síndico, o subsíndico e o conselho.</Aviso>
      ) : (
        <>
          <Cartao titulo="Filtros">
            <form onSubmit={filtrar} noValidate>
              <div className={s.grade}>
                <Campo
                  rotulo="Tipo de registro"
                  opcional
                  ajuda="Ex.: membro, convite, lancamento"
                  maxLength={60}
                  valor={form.entidade}
                  onValor={(entidade) => setForm({ ...form, entidade })}
                />
                <Campo
                  rotulo="De"
                  opcional
                  type="date"
                  valor={form.de}
                  onValor={(de) => setForm({ ...form, de })}
                />
                <Campo
                  rotulo="Até"
                  opcional
                  type="date"
                  valor={form.ate}
                  onValor={(ate) => setForm({ ...form, ate })}
                />
              </div>
              <Botao type="submit">Filtrar</Botao>
            </form>
          </Cartao>
          <Lista consulta={trilha}>
            {(itens) => (
              <Tabela
                legenda="Registros de auditoria"
                legendaOculta
                linhas={itens}
                chaveLinha={(i) => i.id}
                colunas={[
                  { chave: 'em', titulo: 'Quando', render: (i) => formatarDataHora(i.em) },
                  {
                    chave: 'usuarioNome',
                    titulo: 'Quem',
                    render: (i) => i.usuarioNome ?? 'Sistema',
                  },
                  { chave: 'acao', titulo: 'Ação' },
                  {
                    chave: 'ip',
                    titulo: 'IP e porta',
                    render: (i) => [i.ip, i.porta].filter((v) => v !== null).join(':'),
                  },
                  {
                    chave: 'detalhes',
                    titulo: 'Detalhes',
                    render: (i) =>
                      i.antes || i.depois ? (
                        <Botao
                          variante="secundario"
                          tamanho="pequeno"
                          aria-label={`Ver detalhes de ${i.acao}`}
                          onClick={() => setAberto(i)}
                        >
                          Ver
                        </Botao>
                      ) : null,
                  },
                ]}
              />
            )}
          </Lista>
        </>
      )}
      <Modal aberto={!!aberto} titulo={aberto?.acao} onFechar={() => setAberto(null)}>
        {aberto?.antes ? (
          <>
            <h3>Antes</h3>
            <pre className={s.texto}>{JSON.stringify(aberto.antes, null, 2)}</pre>
          </>
        ) : null}
        {aberto?.depois ? (
          <>
            <h3>Depois</h3>
            <pre className={s.texto}>{JSON.stringify(aberto.depois, null, 2)}</pre>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
