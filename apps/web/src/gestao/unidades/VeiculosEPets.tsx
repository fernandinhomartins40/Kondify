import { OPERACAO } from '@kondify/shared';
import { PetEntrada, VeiculoEntrada } from '@kondify/shared/api';
import { useState, type FormEvent } from 'react';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { validar } from '../../app/formulario';
import { Botao, Campo, Modal, Tabela } from '../../ui';
import { BotaoConfirmar, Conteudo, useAcao, useConsulta, usePode } from '../painel/comum';

/** Veículos e pets de uma unidade (a portaria só lê). */
export function VeiculosEPets({
  unidade,
  onFechar,
}: {
  unidade: RespostaDe<'unidadeObter'>;
  onFechar: () => void;
}) {
  const opera = usePode(OPERACAO);
  return (
    <Modal aberto titulo={`Veículos e pets de ${unidade.rotulo}`} onFechar={onFechar}>
      <ListaVeiculosEPets unidadeId={unidade.id} opera={opera} />
    </Modal>
  );
}

/** Também usada pelo morador, na própria unidade. */
export function ListaVeiculosEPets({ unidadeId, opera }: { unidadeId: string; opera: boolean }) {
  const veiculos = useConsulta(['veiculos', unidadeId], (signal) =>
    chamar('veiculosListar', { signal, query: { unidadeId } }),
  );
  const pets = useConsulta(['pets', unidadeId], (signal) =>
    chamar('petsListar', { signal, query: { unidadeId } }),
  );
  return (
    <>
      <Conteudo consulta={veiculos}>
        {(v) => (
          <Tabela
            legenda="Veículos"
            linhas={v.itens}
            chaveLinha={(i) => i.id}
            colunas={[
              { chave: 'placa', titulo: 'Placa' },
              { chave: 'modelo', titulo: 'Modelo' },
              { chave: 'cor', titulo: 'Cor' },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (i) =>
                  opera ? (
                    <BotaoConfirmar
                      rotulo="Remover"
                      titulo={`Remover o veículo ${i.placa}?`}
                      texto="O cadastro do veículo será apagado."
                      sucesso="Veículo removido."
                      atualizar={['veiculos']}
                      acao={() => chamar('veiculoRemover', { params: { id: i.id } })}
                    />
                  ) : null,
              },
            ]}
          />
        )}
      </Conteudo>
      {opera ? <NovoVeiculo unidadeId={unidadeId} /> : null}
      <Conteudo consulta={pets}>
        {(p) => (
          <Tabela
            legenda="Pets"
            linhas={p.itens}
            chaveLinha={(i) => i.id}
            colunas={[
              { chave: 'nome', titulo: 'Nome' },
              { chave: 'especie', titulo: 'Espécie' },
              { chave: 'observacao', titulo: 'Observação' },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (i) =>
                  opera ? (
                    <BotaoConfirmar
                      rotulo="Remover"
                      titulo={`Remover ${i.nome}?`}
                      texto="O cadastro do pet será apagado."
                      sucesso="Pet removido."
                      atualizar={['pets']}
                      acao={() => chamar('petRemover', { params: { id: i.id } })}
                    />
                  ) : null,
              },
            ]}
          />
        )}
      </Conteudo>
      {opera ? <NovoPet unidadeId={unidadeId} /> : null}
    </>
  );
}

function NovoVeiculo({ unidadeId }: { unidadeId: string }) {
  const vazio = { placa: '', modelo: '', cor: '' };
  const [form, setForm] = useState(vazio);
  const { enviando, campos, setCampos, executar, aviso } = useAcao('veiculos');
  async function salvar(e: FormEvent) {
    e.preventDefault();
    const v = validar(VeiculoEntrada, { ...form, unidadeId, cor: form.cor || undefined });
    if (!v.ok) return setCampos(v.campos);
    if (await executar(() => chamar('veiculoCriar', { corpo: v.dados }), 'Veículo cadastrado.'))
      setForm(vazio);
  }
  return (
    <form onSubmit={salvar} noValidate>
      {aviso}
      <Campo
        rotulo="Placa"
        maxLength={8}
        valor={form.placa}
        onValor={(placa) => setForm({ ...form, placa })}
        erro={campos.placa}
      />
      <Campo
        rotulo="Modelo"
        maxLength={60}
        valor={form.modelo}
        onValor={(modelo) => setForm({ ...form, modelo })}
        erro={campos.modelo}
      />
      <Campo
        rotulo="Cor"
        opcional
        maxLength={30}
        valor={form.cor}
        onValor={(cor) => setForm({ ...form, cor })}
        erro={campos.cor}
      />
      <Botao type="submit" variante="secundario" carregando={enviando}>
        Adicionar veículo
      </Botao>
    </form>
  );
}

function NovoPet({ unidadeId }: { unidadeId: string }) {
  const vazio = { nome: '', especie: '', observacao: '' };
  const [form, setForm] = useState(vazio);
  const { enviando, campos, setCampos, executar, aviso } = useAcao('pets');
  async function salvar(e: FormEvent) {
    e.preventDefault();
    const v = validar(PetEntrada, {
      ...form,
      unidadeId,
      observacao: form.observacao || undefined,
    });
    if (!v.ok) return setCampos(v.campos);
    if (await executar(() => chamar('petCriar', { corpo: v.dados }), 'Pet cadastrado.'))
      setForm(vazio);
  }
  return (
    <form onSubmit={salvar} noValidate>
      {aviso}
      <Campo
        rotulo="Nome do pet"
        maxLength={60}
        valor={form.nome}
        onValor={(nome) => setForm({ ...form, nome })}
        erro={campos.nome}
      />
      <Campo
        rotulo="Espécie"
        maxLength={30}
        valor={form.especie}
        onValor={(especie) => setForm({ ...form, especie })}
        erro={campos.especie}
      />
      <Campo
        rotulo="Observação"
        opcional
        maxLength={200}
        valor={form.observacao}
        onValor={(observacao) => setForm({ ...form, observacao })}
        erro={campos.observacao}
      />
      <Botao type="submit" variante="secundario" carregando={enviando}>
        Adicionar pet
      </Botao>
    </form>
  );
}
