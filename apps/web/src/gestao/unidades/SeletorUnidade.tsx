import { useDeferredValue, useState } from 'react';
import { chamar, mensagemDeErro } from '../../api/cliente';
import { Campo, Seletor } from '../../ui';
import { useConsulta } from '../painel/comum';

/** Escolha de unidade com busca (a lista completa pode ter milhares). */
export function SeletorUnidade({
  valor,
  onValor,
  erro,
}: {
  valor: string;
  onValor: (id: string) => void;
  erro?: string;
}) {
  const [busca, setBusca] = useState('');
  const termo = useDeferredValue(busca.trim());
  const unidades = useConsulta(['unidades', 'seletor', termo], (signal) =>
    chamar('unidadesListar', { signal, query: { busca: termo || undefined, limite: 100 } }),
  );
  // A unidade já escolhida pode não estar no resultado da busca.
  const atual = useConsulta(
    ['unidades', 'uma', valor],
    (signal) => chamar('unidadeObter', { signal, params: { id: valor } }),
    !!valor,
  );
  const itens = unidades.data?.itens ?? [];
  const opcoes = atual.data && !itens.some((u) => u.id === valor) ? [atual.data, ...itens] : itens;
  return (
    <>
      <Campo
        rotulo="Buscar unidade"
        opcional
        maxLength={60}
        valor={busca}
        onValor={setBusca}
        ajuda="Bloco ou número"
      />
      <Seletor
        rotulo="Unidade"
        vazio="Selecione"
        valor={valor}
        onValor={onValor}
        erro={erro ?? (unidades.error ? mensagemDeErro(unidades.error) : undefined)}
        ajuda={
          unidades.data?.proximoCursor ? 'Há mais unidades: use a busca para achar.' : undefined
        }
        opcoes={opcoes.map((u) => ({ valor: u.id, rotulo: u.rotulo }))}
      />
    </>
  );
}
