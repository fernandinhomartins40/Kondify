import { SO_SINDICO } from '@kondify/shared';
import { AcessoSuporteEntrada } from '@kondify/shared/api';
import { useState, type FormEvent } from 'react';
import { chamar } from '../../api/cliente';
import { validar } from '../../app/formulario';
import { Botao, Campo, Cartao, Tabela } from '../../ui';
import {
  BotaoConfirmar,
  Conteudo,
  formatarDataHora,
  useAcao,
  useConsulta,
  usePode,
} from '../painel/comum';
import s from '../painel/Comum.module.css';

export function AcessosSuporte() {
  const sindico = usePode(SO_SINDICO);
  const acessos = useConsulta(['acessosSuporte'], (signal) =>
    chamar('acessosSuporteListar', { signal }),
  );
  const [motivo, setMotivo] = useState('');
  const [horas, setHoras] = useState('72');
  const { enviando, campos, setCampos, executar, aviso } = useAcao('acessosSuporte');

  async function conceder(e: FormEvent) {
    e.preventDefault();
    const v = validar(AcessoSuporteEntrada, { motivo, horas: Number(horas) });
    if (!v.ok) return setCampos(v.campos);
    const acao = () => chamar('acessoSuporteConceder', { corpo: v.dados });
    if (await executar(acao, 'Acesso concedido.')) setMotivo('');
  }

  return (
    <Cartao titulo="Acesso de suporte">
      <div className={s.pilha}>
        <p>
          O suporte do Kondify só lê os dados deste condomínio com um acesso concedido pelo síndico,
          por até 72 horas. Cada leitura fica na auditoria.
        </p>
        {sindico ? (
          <form onSubmit={conceder} noValidate>
            {aviso}
            <div className={s.grade}>
              <Campo
                rotulo="Motivo"
                maxLength={500}
                valor={motivo}
                onValor={setMotivo}
                erro={campos.motivo}
              />
              <Campo
                rotulo="Duração em horas"
                type="number"
                min={1}
                max={72}
                valor={horas}
                onValor={setHoras}
                erro={campos.horas}
              />
            </div>
            <Botao type="submit" variante="secundario" carregando={enviando}>
              Conceder acesso
            </Botao>
          </form>
        ) : null}
        <Conteudo consulta={acessos}>
          {(a) => (
            <Tabela
              legenda="Acessos concedidos"
              linhas={a.itens}
              chaveLinha={(i) => i.id}
              colunas={[
                { chave: 'motivo', titulo: 'Motivo' },
                { chave: 'concedidoPor', titulo: 'Concedido por' },
                {
                  chave: 'expiraEm',
                  titulo: 'Validade',
                  render: (i) =>
                    i.revogadoEm
                      ? `Revogado em ${formatarDataHora(i.revogadoEm)}`
                      : formatarDataHora(i.expiraEm),
                },
                {
                  chave: 'acoes',
                  titulo: 'Ações',
                  render: (i) =>
                    !i.revogadoEm && new Date(i.expiraEm) > new Date() ? (
                      <BotaoConfirmar
                        rotulo="Revogar"
                        titulo="Revogar o acesso de suporte?"
                        texto="O suporte perde o acesso aos dados na hora."
                        sucesso="Acesso revogado."
                        atualizar={['acessosSuporte']}
                        acao={() => chamar('acessoSuporteRevogar', { params: { id: i.id } })}
                      />
                    ) : null,
                },
              ]}
            />
          )}
        </Conteudo>
      </div>
    </Cartao>
  );
}
