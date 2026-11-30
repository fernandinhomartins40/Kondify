/** /m/unidade: moradores, veículos e pets (PRD §5.3). */
import { useState } from 'react';
import { Pagina } from '../gestao/comunicados/comum';
import { useDados } from '../gestao/financeiro/comum';
import { ListaVeiculosEPets } from '../gestao/unidades/VeiculosEPets';
import { Aviso, Cartao } from '../ui';
import { SeletorMinhaUnidade, Ver, useMinhasUnidades } from './comum';

const SUBTIPO: Record<string, string> = { proprietario: 'Proprietário', inquilino: 'Inquilino' };

export function Unidade() {
  const unidades = useMinhasUnidades();
  const [escolhida, setEscolhida] = useState('');
  const atual = unidades.find((u) => u.id === escolhida) ?? unidades[0];
  const consulta = useDados('mUnidade');
  return (
    <Pagina titulo="Minha unidade">
      {atual ? (
        <>
          <SeletorMinhaUnidade unidades={unidades} valor={atual.id} onValor={setEscolhida} />
          <Cartao titulo={`Moradores de ${atual.rotulo}`}>
            <Ver consulta={consulta}>
              {(u) =>
                // O contrato traz os moradores de uma unidade só.
                u.unidadeId === atual.id ? (
                  <ul>
                    {u.moradores.map((m, i) => (
                      <li key={i}>
                        {m.nome}
                        {m.subtipo ? ` (${SUBTIPO[m.subtipo] ?? m.subtipo})` : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>Por enquanto, os moradores aparecem só na unidade {u.rotulo}.</p>
                )
              }
            </Ver>
          </Cartao>
          <Cartao titulo="Veículos e pets">
            {/* A chave limpa os formulários ao trocar de unidade. */}
            <ListaVeiculosEPets key={atual.id} unidadeId={atual.id} opera />
          </Cartao>
        </>
      ) : (
        <Aviso tipo="info">
          <p>Sua conta não está ligada a uma unidade. Fale com o síndico.</p>
        </Aviso>
      )}
    </Pagina>
  );
}
