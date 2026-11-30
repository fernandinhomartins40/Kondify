import { GESTAO } from '@kondify/shared';
import { useState, type FormEvent } from 'react';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Botao, Campo, Cartao, Modal, Tabela } from '../../ui';
import { Conteudo, useAcao, useConsulta, usePode } from '../painel/comum';
import s from '../painel/Comum.module.css';

type Procuracao = RespostaDe<'assembleiaProcuracoes'>['itens'][number];

const ROTULO_STATUS: Record<Procuracao['status'], string> = {
  pendente: 'Pendente',
  valida: 'Válida',
  rejeitada: 'Recusada',
  revogada: 'Revogada',
};

/**
 * Procurações da assembleia. O PDF é conferido aqui. A digital vale com a assinatura do
 * proprietário. Quem outorga faz isso na área do morador.
 */
export function Procuracoes({ id, podeMudar }: { id: string; podeMudar: boolean }) {
  const podeValidar = usePode(GESTAO) && podeMudar;
  const [recusando, setRecusando] = useState<Procuracao | null>(null);
  const { enviando, executar, aviso } = useAcao('procuracoes');
  const consulta = useConsulta(['procuracoes', id], (signal) =>
    chamar('assembleiaProcuracoes', { signal, params: { id } }),
  );
  return (
    <Cartao titulo="Procurações">
      {aviso}
      <Conteudo consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda="Procurações"
            legendaOculta
            linhas={itens}
            chaveLinha={(p) => p.id}
            vazio="Nenhuma procuração."
            colunas={[
              { chave: 'outorganteNome', titulo: 'Proprietário' },
              {
                chave: 'procuradorNome',
                titulo: 'Procurador',
                render: (p) => p.procuradorNome ?? 'Não informado',
              },
              {
                chave: 'tipo',
                titulo: 'Tipo',
                render: (p) => (p.tipo === 'pdf' ? 'PDF' : 'Digital'),
              },
              {
                chave: 'status',
                titulo: 'Situação',
                render: (p) =>
                  p.tipo === 'digital' && p.status === 'pendente'
                    ? 'Aguardando a assinatura do proprietário'
                    : ROTULO_STATUS[p.status],
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (p) =>
                  podeValidar && p.tipo === 'pdf' && p.status === 'pendente' ? (
                    <span className={s.linha}>
                      <Botao
                        tamanho="pequeno"
                        disabled={enviando}
                        onClick={() =>
                          void executar(
                            () =>
                              chamar('assembleiaProcuracaoValidar', {
                                params: { id, itemId: p.id },
                                corpo: { valida: true },
                              }),
                            'Procuração aceita.',
                          )
                        }
                      >
                        Aceitar
                      </Botao>
                      <Botao
                        tamanho="pequeno"
                        variante="perigo"
                        disabled={enviando}
                        onClick={() => setRecusando(p)}
                      >
                        Recusar
                      </Botao>
                    </span>
                  ) : null,
              },
            ]}
          />
        )}
      </Conteudo>
      {recusando ? (
        <Recusar id={id} procuracao={recusando} onFechar={() => setRecusando(null)} />
      ) : null}
    </Cartao>
  );
}

function Recusar({
  id,
  procuracao,
  onFechar,
}: {
  id: string;
  procuracao: Procuracao;
  onFechar: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const { enviando, campos, executar, aviso } = useAcao('procuracoes');
  async function recusar(e: FormEvent) {
    e.preventDefault();
    const ok = await executar(
      () =>
        chamar('assembleiaProcuracaoValidar', {
          params: { id, itemId: procuracao.id },
          corpo: { valida: false, motivo },
        }),
      'Procuração recusada.',
    );
    if (ok) onFechar();
  }
  return (
    <Modal
      aberto
      titulo="Recusar procuração"
      descricao={`Procuração de ${procuracao.outorganteNome}. O motivo fica na auditoria.`}
      onFechar={onFechar}
    >
      <form onSubmit={(e) => void recusar(e)} noValidate>
        {aviso}
        <Campo
          rotulo="Motivo"
          valor={motivo}
          onValor={setMotivo}
          erro={campos.motivo}
          maxLength={500}
        />
        <Botao type="submit" variante="perigo" carregando={enviando}>
          Confirmar recusa
        </Botao>
      </form>
    </Modal>
  );
}
