import { TrocarSindicoEntrada } from '@kondify/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { chamar, mensagemDeErro } from '../../api/cliente';
import { CHAVE_ME, limparDadosDeCondominio, useMe } from '../../api/consultas';
import type { RespostaDe } from '../../api/tipos';
import { validar } from '../../app/formulario';
import { ROTULO_PAPEL } from '../../app/rotulos';
import { Botao, Cartao, Modal, Seletor } from '../../ui';
import { useAcao, usePaginada } from '../painel/comum';
import s from '../painel/Comum.module.css';

type Membro = RespostaDe<'membroAtualizar'>;
type Documento = RespostaDe<'documentosListar'>['itens'][number];

/** Troca de síndico (PRD §8.6): ata assinada e reautenticação (o cliente abre o modal). */
export function TrocaSindico() {
  const [aberto, setAberto] = useState(false);
  return (
    <Cartao titulo="Troca de síndico">
      <p>
        Transfere a função para outro membro depois que todos assinarem a ata de eleição. Os modelos
        estão em <Link to="/gestao/transicao">Transição</Link>.
      </p>
      <Botao variante="perigo" onClick={() => setAberto(true)}>
        Trocar síndico
      </Botao>
      {aberto ? <FormTroca onFechar={() => setAberto(false)} /> : null}
    </Cartao>
  );
}

function FormTroca({ onFechar }: { onFechar: () => void }) {
  const me = useMe();
  const cliente = useQueryClient();
  const navegar = useNavigate();
  const [novoSindicoMembroId, setNovo] = useState('');
  const [ataDocumentoId, setAta] = useState('');
  const { enviando, campos, setCampos, executar, aviso } = useAcao();
  const membros = usePaginada<Membro>(['membros', 'troca'], (cursor, signal) =>
    chamar('membrosListar', { signal, query: { cursor, limite: 100 } }),
  );
  const atas = usePaginada<Documento>(['documentos', 'atas'], (cursor, signal) =>
    chamar('documentosListar', { signal, query: { cursor, limite: 100, pasta: 'atas' } }),
  );
  // Um vínculo por pessoa.
  const pessoas = new Map<string, Membro>();
  for (const m of membros.data?.pages.flatMap((p) => p.itens) ?? [])
    if (m.ativo && m.usuarioId !== me.data?.id && !pessoas.has(m.usuarioId))
      pessoas.set(m.usuarioId, m);
  const assinadas = (atas.data?.pages.flatMap((p) => p.itens) ?? []).filter((d) => d.assinado);

  async function trocar(e: FormEvent) {
    e.preventDefault();
    const v = validar(TrocarSindicoEntrada, { novoSindicoMembroId, ataDocumentoId });
    if (!v.ok)
      return setCampos({
        ...(v.campos.novoSindicoMembroId ? { novoSindicoMembroId: 'Escolha o novo síndico.' } : {}),
        ...(v.campos.ataDocumentoId ? { ataDocumentoId: 'Escolha a ata assinada.' } : {}),
      });
    const ok = await executar(
      () => chamar('trocarSindico', { corpo: v.dados }),
      'Síndico trocado.',
    );
    if (!ok) return;
    // Os papéis mudaram: recarrega a sessão e descarta o que só o síndico podia ver.
    await cliente.invalidateQueries({ queryKey: CHAVE_ME });
    navegar('/inicio');
    limparDadosDeCondominio(cliente);
  }

  return (
    <Modal
      aberto
      titulo="Trocar síndico"
      descricao="Você perde a função de síndico na hora. O novo síndico mantém só os vínculos de morador que já tiver."
      onFechar={onFechar}
    >
      <form onSubmit={trocar} noValidate>
        {aviso}
        <Seletor
          rotulo="Novo síndico"
          vazio="Selecione"
          valor={novoSindicoMembroId}
          onValor={setNovo}
          erro={
            campos.novoSindicoMembroId ?? (membros.error ? mensagemDeErro(membros.error) : null)
          }
          opcoes={[...pessoas.values()].map((m) => ({
            valor: m.id,
            rotulo: `${m.nome} (${ROTULO_PAPEL[m.papel]})`,
          }))}
        />
        {membros.hasNextPage ? (
          <Botao
            variante="fantasma"
            tamanho="pequeno"
            carregando={membros.isFetchingNextPage}
            onClick={() => void membros.fetchNextPage()}
          >
            Carregar mais membros
          </Botao>
        ) : null}
        <Seletor
          rotulo="Ata de eleição assinada"
          vazio={atas.data && !assinadas.length ? 'Nenhuma ata assinada' : 'Selecione'}
          valor={ataDocumentoId}
          onValor={setAta}
          erro={campos.ataDocumentoId ?? (atas.error ? mensagemDeErro(atas.error) : null)}
          opcoes={assinadas.map((d) => ({ valor: d.id, rotulo: d.titulo }))}
        />
        {atas.hasNextPage ? (
          <Botao
            variante="fantasma"
            tamanho="pequeno"
            carregando={atas.isFetchingNextPage}
            onClick={() => void atas.fetchNextPage()}
          >
            Carregar mais atas
          </Botao>
        ) : null}
        <div className={s.linha}>
          <Botao variante="secundario" onClick={onFechar}>
            Cancelar
          </Botao>
          <Botao type="submit" variante="perigo" carregando={enviando}>
            Confirmar troca
          </Botao>
        </div>
      </form>
    </Modal>
  );
}
