/** /gestao/unidades: blocos, unidades, frações, veículos e pets (PRD §5.2, §6.2). */
import { GESTAO, PORTARIA, TIPOS_UNIDADE } from '@kondify/shared';
import { BlocoEntrada, UnidadeEntrada } from '@kondify/shared/api';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { validar } from '../../app/formulario';
import { Aviso, Botao, BotaoLink, Campo, Cartao, Modal, Seletor, Tabela } from '../../ui';
import {
  BotaoConfirmar,
  Conteudo,
  Lista,
  useAcao,
  useConsulta,
  usePaginada,
  usePode,
} from '../painel/comum';
import s from '../painel/Comum.module.css';
import { VeiculosEPets } from './VeiculosEPets';

type Bloco = RespostaDe<'blocosListar'>['itens'][number];
type Unidade = RespostaDe<'unidadeObter'>;

const ROTULO_TIPO: Record<Unidade['tipo'], string> = {
  apartamento: 'Apartamento',
  casa: 'Casa',
  sala: 'Sala',
  loja: 'Loja',
  vaga: 'Vaga',
};

export function Unidades() {
  const gestor = usePode(GESTAO);
  const veVeiculos = usePode(PORTARIA);
  const [blocoId, setBlocoId] = useState('');
  const [busca, setBusca] = useState('');
  const termo = useDeferredValue(busca.trim());
  const [editando, setEditando] = useState<Unidade | 'nova' | null>(null);
  const [detalhe, setDetalhe] = useState<Unidade | null>(null);
  const blocos = useConsulta(['blocos'], (signal) => chamar('blocosListar', { signal }));
  const unidades = usePaginada<Unidade>(['unidades', blocoId, termo], (cursor, signal) =>
    chamar('unidadesListar', {
      signal,
      query: { cursor, blocoId: blocoId || undefined, busca: termo || undefined },
    }),
  );
  const listaBlocos = blocos.data?.itens ?? [];

  return (
    <div className={s.pilha}>
      <h1>Unidades</h1>
      <AvisoFracoes />
      {gestor ? (
        <div className={s.linha}>
          <Botao onClick={() => setEditando('nova')}>Nova unidade</Botao>
          <BotaoLink to="/gestao/importacao" variante="secundario">
            Importar planilha
          </BotaoLink>
        </div>
      ) : null}
      <Conteudo consulta={blocos}>{(b) => <Blocos blocos={b.itens} gestor={gestor} />}</Conteudo>
      <div className={s.grade}>
        <Seletor
          rotulo="Bloco"
          vazio="Todos"
          valor={blocoId}
          onValor={setBlocoId}
          opcoes={listaBlocos.map((b) => ({ valor: b.id, rotulo: b.nome }))}
        />
        <Campo rotulo="Buscar" opcional maxLength={60} valor={busca} onValor={setBusca} />
      </div>
      <Lista consulta={unidades}>
        {(itens) => (
          <Tabela
            legenda="Unidades"
            legendaOculta
            linhas={itens}
            chaveLinha={(u) => u.id}
            colunas={[
              { chave: 'rotulo', titulo: 'Unidade' },
              { chave: 'tipo', titulo: 'Tipo', render: (u) => ROTULO_TIPO[u.tipo] },
              {
                chave: 'fracaoIdeal',
                titulo: 'Fração ideal',
                alinhamento: 'direita',
                render: (u) => u.fracaoIdeal.replace('.', ','),
              },
              {
                chave: 'moradores',
                titulo: 'Moradores',
                render: (u) =>
                  u.moradores
                    .map((m) => (m.subtipo === 'inquilino' ? `${m.nome} (inquilino)` : m.nome))
                    .join(', ') || 'Nenhum',
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (u) => (
                  <div className={s.linha}>
                    {veVeiculos ? (
                      <Botao
                        variante="secundario"
                        tamanho="pequeno"
                        aria-label={`Veículos e pets de ${u.rotulo}`}
                        onClick={() => setDetalhe(u)}
                      >
                        Veículos e pets
                      </Botao>
                    ) : null}
                    {gestor ? (
                      <>
                        <Botao
                          variante="secundario"
                          tamanho="pequeno"
                          aria-label={`Editar ${u.rotulo}`}
                          onClick={() => setEditando(u)}
                        >
                          Editar
                        </Botao>
                        <BotaoConfirmar
                          rotulo="Remover"
                          titulo={`Remover ${u.rotulo}?`}
                          texto="Só dá para remover uma unidade sem moradores nem histórico."
                          sucesso="Unidade removida."
                          atualizar={['unidades', 'fracoes', 'blocos']}
                          acao={() => chamar('unidadeRemover', { params: { id: u.id } })}
                        />
                      </>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Lista>
      {editando ? (
        <FormUnidade
          unidade={editando === 'nova' ? null : editando}
          blocos={listaBlocos}
          onFechar={() => setEditando(null)}
        />
      ) : null}
      {detalhe ? <VeiculosEPets unidade={detalhe} onFechar={() => setDetalhe(null)} /> : null}
    </div>
  );
}

function AvisoFracoes() {
  const pode = usePode(['sindico', 'subsindico', 'conselheiro', 'administrativo']);
  const { data } = useConsulta(
    ['fracoes'],
    (signal) => chamar('unidadesFracoes', { signal }),
    pode,
  );
  if (!data || data.valida) return null;
  return (
    <Aviso tipo="alerta" titulo={`As frações somam ${data.soma.replace('.', ',')}`}>
      Para ratear por fração ideal, a soma precisa ser 1,000000.
    </Aviso>
  );
}

function Blocos({ blocos, gestor }: { blocos: Bloco[]; gestor: boolean }) {
  const [editando, setEditando] = useState<Bloco | null>(null);
  const [nome, setNome] = useState('');
  const { enviando, campos, setCampos, executar, aviso } = useAcao('blocos', 'unidades');

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const ordem = editando?.ordem ?? Math.max(-1, ...blocos.map((b) => b.ordem)) + 1;
    const v = validar(BlocoEntrada, { nome, ordem });
    if (!v.ok) return setCampos(v.campos);
    const ok = await executar(
      () =>
        editando
          ? chamar('blocoAtualizar', { params: { id: editando.id }, corpo: v.dados })
          : chamar('blocoCriar', { corpo: v.dados }),
      'Bloco salvo.',
    );
    if (!ok) return;
    setEditando(null);
    setNome('');
  }

  return (
    <Cartao titulo="Blocos">
      <Tabela
        legenda="Blocos"
        legendaOculta
        linhas={blocos}
        chaveLinha={(b) => b.id}
        vazio="Nenhum bloco. Condomínios sem blocos não precisam cadastrar."
        colunas={[
          { chave: 'nome', titulo: 'Bloco' },
          { chave: 'totalUnidades', titulo: 'Unidades', alinhamento: 'direita' },
          {
            chave: 'acoes',
            titulo: 'Ações',
            render: (b) =>
              gestor ? (
                <div className={s.linha}>
                  <Botao
                    variante="secundario"
                    tamanho="pequeno"
                    aria-label={`Renomear ${b.nome}`}
                    onClick={() => {
                      setEditando(b);
                      setNome(b.nome);
                    }}
                  >
                    Renomear
                  </Botao>
                  <BotaoConfirmar
                    rotulo="Remover"
                    titulo={`Remover ${b.nome}?`}
                    texto="Só dá para remover um bloco sem unidades."
                    sucesso="Bloco removido."
                    atualizar={['blocos']}
                    acao={() => chamar('blocoRemover', { params: { id: b.id } })}
                  />
                </div>
              ) : null,
          },
        ]}
      />
      {gestor ? (
        <form onSubmit={salvar} noValidate>
          {aviso}
          <Campo
            rotulo={editando ? `Novo nome de ${editando.nome}` : 'Novo bloco'}
            maxLength={60}
            valor={nome}
            onValor={setNome}
            erro={campos.nome}
          />
          <div className={s.linha}>
            <Botao type="submit" variante="secundario" carregando={enviando}>
              {editando ? 'Salvar nome' : 'Adicionar bloco'}
            </Botao>
            {editando ? (
              <Botao
                variante="fantasma"
                onClick={() => {
                  setEditando(null);
                  setNome('');
                }}
              >
                Cancelar
              </Botao>
            ) : null}
          </div>
        </form>
      ) : null}
    </Cartao>
  );
}

function FormUnidade({
  unidade,
  blocos,
  onFechar,
}: {
  unidade: Unidade | null;
  blocos: Bloco[];
  onFechar: () => void;
}) {
  const [form, setForm] = useState({
    blocoId: unidade?.blocoId ?? '',
    numero: unidade?.numero ?? '',
    tipo: unidade?.tipo ?? 'apartamento',
    fracaoIdeal: unidade?.fracaoIdeal.replace('.', ',') ?? '',
    areaM2: unidade?.areaM2?.replace('.', ',') ?? '',
    responsavelFinanceiroId: unidade?.responsavelFinanceiroId ?? '',
  });
  const mudar = (campo: keyof typeof form) => (valor: string) =>
    setForm((f) => ({ ...f, [campo]: valor }));
  const { enviando, campos, setCampos, executar, aviso } = useAcao('unidades', 'fracoes', 'blocos');
  const moradores = unidade?.moradores ?? [];
  const responsavel = unidade?.responsavelFinanceiroId;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const v = validar(UnidadeEntrada, {
      ...form,
      blocoId: form.blocoId || null,
      fracaoIdeal: form.fracaoIdeal.trim().replace(',', '.'),
      areaM2: form.areaM2.trim().replace(',', '.') || null,
      responsavelFinanceiroId: form.responsavelFinanceiroId || null,
    });
    if (!v.ok) return setCampos(v.campos);
    const ok = await executar(
      () =>
        unidade
          ? chamar('unidadeAtualizar', { params: { id: unidade.id }, corpo: v.dados })
          : chamar('unidadeCriar', { corpo: v.dados }),
      'Unidade salva.',
    );
    if (ok) onFechar();
  }

  return (
    <Modal
      aberto
      titulo={unidade ? `Editar ${unidade.rotulo}` : 'Nova unidade'}
      onFechar={onFechar}
    >
      <form onSubmit={salvar} noValidate>
        {aviso}
        <Seletor
          rotulo="Bloco"
          vazio="Sem bloco"
          valor={form.blocoId}
          onValor={mudar('blocoId')}
          erro={campos.blocoId}
          opcoes={blocos.map((b) => ({ valor: b.id, rotulo: b.nome }))}
        />
        <Campo
          rotulo="Número"
          maxLength={20}
          valor={form.numero}
          onValor={mudar('numero')}
          erro={campos.numero}
        />
        <Seletor
          rotulo="Tipo"
          valor={form.tipo}
          onValor={mudar('tipo')}
          erro={campos.tipo}
          opcoes={TIPOS_UNIDADE.map((t) => ({ valor: t, rotulo: ROTULO_TIPO[t] }))}
        />
        <Campo
          rotulo="Fração ideal"
          inputMode="decimal"
          ajuda="Ex.: 0,012500 (até 6 casas)"
          valor={form.fracaoIdeal}
          onValor={mudar('fracaoIdeal')}
          erro={campos.fracaoIdeal}
        />
        <Campo
          rotulo="Área em m²"
          opcional
          inputMode="decimal"
          valor={form.areaM2}
          onValor={mudar('areaM2')}
          erro={campos.areaM2}
        />
        {unidade ? (
          <Seletor
            rotulo="Responsável financeiro"
            vazio="Não definido"
            ajuda="Quem recebe a cobrança da unidade"
            valor={form.responsavelFinanceiroId}
            onValor={mudar('responsavelFinanceiroId')}
            erro={campos.responsavelFinanceiroId}
            opcoes={[
              ...moradores.map((m) => ({ valor: m.usuarioId, rotulo: m.nome })),
              ...(responsavel && !moradores.some((m) => m.usuarioId === responsavel)
                ? [{ valor: responsavel, rotulo: 'Responsável atual (não mora na unidade)' }]
                : []),
            ]}
          />
        ) : null}
        <Botao type="submit" bloco carregando={enviando}>
          Salvar
        </Botao>
      </form>
    </Modal>
  );
}
