/** /m/visitantes (PRD §10.5): autorização com janela de horário e convite com QR de uso único. */
import { useState } from 'react';
import { encode } from 'uqr';
import { chamar } from '../api/cliente';
import type { RespostaDe } from '../api/tipos';
import {
  Abrir,
  Formulario,
  Pagina,
  deSaoPaulo,
  opcoesDe,
  paraSaoPaulo,
} from '../gestao/comunicados/comum';
import { Acao, gravar } from '../gestao/financeiro/comum';
import { formatarDataHora } from '../gestao/painel/comum';
import { compartilharArquivo } from '../nativo/arquivos';
import { QrCode } from '../telas/conta/QrCode';
import { Botao, CaixaMarcacao, Campo, Cartao, Seletor, useToast } from '../ui';
import {
  Cartoes,
  Copiar,
  Itens,
  SeletorMinhaUnidade,
  useConferir,
  useMinhasUnidades,
} from './comum';
import s from './m.module.css';

type Visitante = RespostaDe<'visitanteCriar'>;

const TIPO: Record<Visitante['tipo'], string> = {
  visitante: 'Visitante',
  prestador_servico: 'Prestador de serviço',
};
const STATUS: Record<Visitante['status'], string> = {
  pre_autorizado: 'Autorizado',
  dentro: 'Está no condomínio',
  saiu: 'Já saiu',
  expirado: 'Autorização vencida',
  cancelado: 'Cancelado',
};

function NovoVisitante({
  aoCriar,
  fechar,
}: {
  aoCriar: (v: Visitante) => void;
  fechar: () => void;
}) {
  const unidades = useMinhasUnidades();
  const [unidadeId, setUnidadeId] = useState(unidades[0]?.id ?? '');
  const [nome, setNome] = useState('');
  const [tipo, setTipo] = useState<Visitante['tipo']>('visitante');
  const [documento, setDocumento] = useState('');
  const [de, setDe] = useState(() => paraSaoPaulo(new Date().toISOString()));
  const [ate, setAte] = useState('');
  const [gerarConvite, setGerarConvite] = useState(true);
  const conferir = useConferir();
  return (
    <Formulario
      titulo="Autorizar visitante"
      descricao="Vale para uma entrada, no período escolhido."
      sucesso="Visitante autorizado."
      enviar={async () =>
        aoCriar(
          await conferir(
            chamar('visitanteCriar', {
              corpo: {
                unidadeId,
                nome,
                tipo,
                documento: documento || undefined,
                validoDe: deSaoPaulo(de),
                validoAte: deSaoPaulo(ate),
                gerarConvite,
              },
            }),
          ),
        )
      }
      fechar={fechar}
    >
      {(erros) => (
        <>
          <SeletorMinhaUnidade
            unidades={unidades}
            valor={unidadeId}
            onValor={setUnidadeId}
            erro={erros.unidadeId}
          />
          <Campo
            rotulo="Nome do visitante"
            maxLength={120}
            valor={nome}
            onValor={setNome}
            erro={erros.nome}
            autoComplete="off"
          />
          <Seletor
            rotulo="Tipo"
            valor={tipo}
            onValor={(v) => setTipo(v as Visitante['tipo'])}
            opcoes={opcoesDe(TIPO)}
          />
          <Campo
            rotulo="Documento"
            opcional
            maxLength={30}
            valor={documento}
            onValor={setDocumento}
            erro={erros.documento}
            autoComplete="off"
          />
          <Campo
            rotulo="Pode entrar a partir de"
            type="datetime-local"
            valor={de}
            onValor={setDe}
            erro={erros.validoDe}
            ajuda="Horário de São Paulo."
          />
          <Campo
            rotulo="Até"
            type="datetime-local"
            valor={ate}
            onValor={setAte}
            erro={erros.validoAte}
          />
          <CaixaMarcacao marcado={gerarConvite} onMarcado={setGerarConvite}>
            Gerar convite com QR code
          </CaixaMarcacao>
        </>
      )}
    </Formulario>
  );
}

const PONTOS = 8;

/** Imagem do QR para enviar ao visitante, desenhada no aparelho. */
async function qrEmPng(texto: string): Promise<Blob> {
  const qr = encode(texto, { ecc: 'M', border: 4 });
  const tela = document.createElement('canvas');
  tela.width = tela.height = qr.size * PONTOS;
  const c = tela.getContext('2d');
  if (!c) throw new Error('Sem suporte a imagens.');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, tela.width, tela.height);
  c.fillStyle = '#000';
  qr.data.forEach((linha, y) =>
    linha.forEach((escuro, x) => {
      if (escuro) c.fillRect(x * PONTOS, y * PONTOS, PONTOS, PONTOS);
    }),
  );
  return new Promise((resolver, recusar) =>
    tela.toBlob((b) => (b ? resolver(b) : recusar(new Error('Imagem vazia.'))), 'image/png'),
  );
}

/** O código só vem na criação e fica só na memória desta tela. */
function Convite({ v, fechar }: { v: Visitante; fechar: () => void }) {
  const avisar = useToast();
  const codigo = v.codigoConvite;
  if (!codigo) return null;
  const enviar = () =>
    void qrEmPng(codigo)
      .then((png) => compartilharArquivo(png, 'convite-kondify.png'))
      .catch(() => avisar('Não foi possível enviar o QR. Copie o código.', 'erro'));
  return (
    <Cartao titulo={`Convite de ${v.nome}`}>
      <p>
        Envie agora o QR ou o código a {v.nome}. Por segurança, ele não aparece de novo. Vale para
        uma entrada, até {formatarDataHora(v.validoAte)}.
      </p>
      <div className={s.qr}>
        <QrCode texto={codigo} rotulo={`QR code do convite de ${v.nome}`} />
      </div>
      <Botao onClick={enviar}>Enviar o QR</Botao>
      <Copiar rotulo="código do convite" texto={codigo} />
      <Botao variante="fantasma" onClick={fechar}>
        Já enviei
      </Botao>
    </Cartao>
  );
}

export function Visitantes() {
  const minhas = useMinhasUnidades().map((u) => u.id);
  const [criado, setCriado] = useState<Visitante | null>(null);
  return (
    <Pagina
      titulo="Visitantes"
      acoes={
        <Abrir rotulo="Autorizar visitante" variante="primario">
          {(fechar) => <NovoVisitante aoCriar={setCriado} fechar={fechar} />}
        </Abrir>
      }
    >
      {criado ? <Convite v={criado} fechar={() => setCriado(null)} /> : null}
      <Itens
        rota="visitantesListar"
        filtro={(v) => minhas.includes(v.unidadeId)}
        vazio="Nenhum visitante autorizado."
      >
        {(itens) => (
          <Cartoes rotulo="Visitantes">
            {itens.map((v) => (
              <li key={v.id}>
                <h2>{v.nome}</h2>
                <p>
                  {STATUS[v.status]}. {TIPO[v.tipo]}. {v.unidadeRotulo}.
                </p>
                <p>
                  De {formatarDataHora(v.validoDe)} até {formatarDataHora(v.validoAte)}
                </p>
                {v.entradaEm ? <p>Entrou em {formatarDataHora(v.entradaEm)}</p> : null}
                {v.saidaEm ? <p>Saiu em {formatarDataHora(v.saidaEm)}</p> : null}
                {v.status === 'pre_autorizado' ? (
                  <Acao
                    rotulo="Cancelar autorização"
                    titulo={`Cancelar a autorização de ${v.nome}?`}
                    descricao="O convite deixa de valer."
                    variante="perigo"
                    enviar={async () => {
                      await gravar('visitanteCancelar', { id: v.id })({});
                      setCriado((c) => (c?.id === v.id ? null : c));
                    }}
                    sucesso="Autorização cancelada."
                  />
                ) : null}
              </li>
            ))}
          </Cartoes>
        )}
      </Itens>
    </Pagina>
  );
}
