/** /gestao/membros: papéis, convites, troca de síndico e acesso de suporte (PRD §5.2). */
import {
  GESTAO,
  LEITURA_AUDITORIA,
  SO_SINDICO,
  type PapelCondominio,
  type SubtipoMorador,
} from '@kondify/shared';
import { useState, type FormEvent } from 'react';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { ROTULO_PAPEL } from '../../app/rotulos';
import { Aviso, Botao, CaixaMarcacao, Modal, Seletor, Tabela } from '../../ui';
import { BotaoConfirmar, Lista, useAcao, usePaginada, usePode } from '../painel/comum';
import s from '../painel/Comum.module.css';
import { SeletorUnidade } from '../unidades/SeletorUnidade';
import { AcessosSuporte } from './AcessosSuporte';
import { Convites } from './Convites';
import { PAPEIS_EDITAVEIS, ROTULO_SUBTIPO, SeletorSubtipo } from './papeis';
import { TrocaSindico } from './TrocaSindico';

type Membro = RespostaDe<'membroAtualizar'>;

export function Membros() {
  const pode = usePode(LEITURA_AUDITORIA);
  const gestor = usePode(GESTAO);
  const sindico = usePode(SO_SINDICO);
  const [editando, setEditando] = useState<Membro | null>(null);
  const membros = usePaginada<Membro>(
    ['membros'],
    (cursor, signal) => chamar('membrosListar', { signal, query: { cursor } }),
    pode,
  );

  if (!pode)
    return (
      <div className={s.pilha}>
        <h1>Membros</h1>
        <Aviso tipo="info">
          Os membros são visíveis para o síndico, o subsíndico e o conselho.
        </Aviso>
      </div>
    );

  return (
    <div className={s.pilha}>
      <h1>Membros</h1>
      <Lista consulta={membros}>
        {(itens) => {
          const sindicos = itens
            .filter((m) => m.papel === 'sindico' && m.ativo)
            .map((m) => m.usuarioId);
          return (
            <Tabela
              legenda="Membros do condomínio"
              legendaOculta
              linhas={itens}
              chaveLinha={(m) => m.id}
              colunas={[
                { chave: 'nome', titulo: 'Nome' },
                { chave: 'email', titulo: 'E-mail' },
                {
                  chave: 'papel',
                  titulo: 'Papel',
                  render: (m) =>
                    ROTULO_PAPEL[m.papel] + (m.subtipo ? ` (${ROTULO_SUBTIPO[m.subtipo]})` : ''),
                },
                {
                  chave: 'totpAtivo',
                  titulo: 'Duas etapas',
                  render: (m) => (m.totpAtivo ? 'Ativa' : 'Inativa'),
                },
                {
                  chave: 'ativo',
                  titulo: 'Acesso',
                  render: (m) => (m.ativo ? 'Ativo' : 'Revogado'),
                },
                {
                  chave: 'acoes',
                  titulo: 'Ações',
                  render: (m) =>
                    gestor && m.papel !== 'sindico' ? (
                      <div className={s.linha}>
                        {sindico || !sindicos.includes(m.usuarioId) ? (
                          <Botao
                            variante="secundario"
                            tamanho="pequeno"
                            aria-label={`Alterar ${m.nome} (${ROTULO_PAPEL[m.papel]})`}
                            onClick={() => setEditando(m)}
                          >
                            Alterar
                          </Botao>
                        ) : null}
                        {m.ativo && !sindicos.includes(m.usuarioId) ? (
                          <BotaoConfirmar
                            rotulo="Revogar"
                            titulo={`Revogar o acesso de ${m.nome}?`}
                            texto="A pessoa perde na hora TODOS os papéis neste condomínio, e os convites pendentes dela são cancelados. Para tirar só este papel, use Alterar."
                            sucesso="Acesso revogado."
                            atualizar={['membros', 'convites', 'unidades']}
                            acao={() => chamar('membroRevogar', { params: { id: m.id } })}
                          />
                        ) : null}
                      </div>
                    ) : null,
                },
              ]}
            />
          );
        }}
      </Lista>
      {gestor ? <Convites /> : null}
      {sindico ? <TrocaSindico /> : null}
      {gestor ? <AcessosSuporte /> : null}
      {editando ? <FormMembro membro={editando} onFechar={() => setEditando(null)} /> : null}
    </div>
  );
}

function FormMembro({ membro, onFechar }: { membro: Membro; onFechar: () => void }) {
  const [papel, setPapel] = useState(membro.papel);
  const [unidadeId, setUnidadeId] = useState(membro.unidadeId ?? '');
  const [subtipo, setSubtipo] = useState<string>(membro.subtipo ?? 'proprietario');
  const [ativo, setAtivo] = useState(membro.ativo);
  const { enviando, campos, executar, aviso } = useAcao('membros', 'unidades');
  const morador = papel === 'morador';

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const ok = await executar(
      () =>
        chamar('membroAtualizar', {
          params: { id: membro.id },
          corpo: {
            papel,
            ativo,
            unidadeId: morador ? unidadeId || null : null,
            subtipo: morador ? (subtipo as SubtipoMorador) : null,
          },
        }),
      'Membro atualizado.',
    );
    if (ok) onFechar();
  }

  return (
    <Modal aberto titulo={`Alterar ${membro.nome}`} onFechar={onFechar}>
      <form onSubmit={salvar} noValidate>
        {aviso}
        <Seletor
          rotulo="Papel"
          valor={papel}
          onValor={(v) => setPapel(v as PapelCondominio)}
          erro={campos.papel}
          opcoes={PAPEIS_EDITAVEIS.map((p) => ({ valor: p, rotulo: ROTULO_PAPEL[p] }))}
        />
        {morador ? (
          <>
            <SeletorUnidade valor={unidadeId} onValor={setUnidadeId} erro={campos.unidadeId} />
            <SeletorSubtipo valor={subtipo} onValor={setSubtipo} erro={campos.subtipo} />
          </>
        ) : null}
        <CaixaMarcacao marcado={ativo} onMarcado={setAtivo}>
          Papel ativo
        </CaixaMarcacao>
        <Botao type="submit" bloco carregando={enviando}>
          Salvar
        </Botao>
      </form>
    </Modal>
  );
}
