/** Campos, certificado e resposta das conexões bancárias. Nenhum valor secreto sai daqui. */
import { readFile, rm } from 'node:fs/promises';
import { createSecureContext } from 'node:tls';
import { eq } from 'drizzle-orm';
import { CAMPO_TOKEN_WEBHOOK, LAYOUTS, type BancoCnab } from '@kondify/bancos';
import { schema, type Transacao } from '@kondify/db';
import { criarBanco, type CertificadoGuardado } from '@kondify/financeiro/bancosConexao';
import { ehCnab, type Ambiente, type Conexao } from '@kondify/financeiro/financeiroBanco';
import { comErroDoBanco, falha } from '../http/erros.js';
import type { SaidaHandler } from '../http/registrar.js';
import { caminhoAbsoluto } from './arquivos.js';

type Campos = Record<string, string>;

/** Dados da carteira (CNAB). Os dois últimos continuam a numeração que o banco já conhece. */
const CAMPOS_CNAB: Record<string, { formato: RegExp; obrigatorio: boolean }> = {
  agencia: { formato: /^\d{1,5}$/, obrigatorio: true },
  agenciaDv: { formato: /^[0-9A-Z]$/, obrigatorio: false },
  conta: { formato: /^\d{1,12}$/, obrigatorio: true },
  contaDv: { formato: /^[0-9A-Z]$/, obrigatorio: false },
  convenio: { formato: /^[0-9A-Za-z]{1,20}$/, obrigatorio: true },
  carteira: { formato: /^\d{1,3}$/, obrigatorio: true },
  nossoNumeroInicial: { formato: /^[1-9]\d{0,10}$/, obrigatorio: false },
  remessaInicial: { formato: /^[1-9]\d{0,5}$/, obrigatorio: false },
};
const CAMPOS_CERTIFICADO = ['certificado', 'chavePrivada', 'certificadoPfx', 'senhaCertificado'];
const COM_CERTIFICADO = ['cora', 'efi'];
const TAMANHO_MAXIMO_CERTIFICADO = 64 * 1024;

const invalido = (campo: string, mensagem: string) =>
  falha('validacao', mensagem, { [`credenciais.${campo}`]: mensagem });

const descrever = (provedor: string, ambiente: Ambiente) =>
  ehCnab(provedor)
    ? Object.entries(CAMPOS_CNAB).map(([nome, c]) => ({ nome, segredo: false, ...c }))
    : criarBanco(provedor, ambiente).camposCredenciais;

export function exigirProvedorDisponivel(
  provedor: string,
  bancoCnab: BancoCnab | null | undefined,
  ambiente: Ambiente,
): void {
  if (provedor === 'simulado' && ambiente === 'production')
    throw falha('conflito', 'O banco simulado não está disponível em produção.');
  if (criarBanco(provedor, ambiente).validacao === 'nao_documentado')
    throw falha(
      'conflito',
      'Este banco ainda não tem integração disponível. Nenhuma credencial foi guardada.',
    );
  if (ehCnab(provedor) !== !!bancoCnab)
    throw falha(
      'validacao',
      ehCnab(provedor) ? 'Escolha o banco do CNAB.' : 'O banco do CNAB só vale para CNAB.',
    );
  if (provedor === 'cnab400' && !LAYOUTS[bancoCnab!].layout400)
    throw falha('validacao', 'Este banco não tem CNAB 400 no Kondify. Use CNAB 240.');
}

/** Junta o que chegou ao que já existe (campo ausente fica como está; vazio é apagado). */
export function montarCampos(
  provedor: string,
  atuais: Campos,
  recebidos: Campos,
  ambiente: Ambiente,
): { campos: Campos; alterados: string[] } {
  const descritos = descrever(provedor, ambiente);
  const aceitos = new Set([...descritos.map((c) => c.nome), 'ambiente']);
  const comuns = Object.entries(recebidos).filter(([n]) => !CAMPOS_CERTIFICADO.includes(n));
  // O nome recusado não é repetido: pode ser um segredo colado no lugar errado.
  if (comuns.some(([nome]) => !aceitos.has(nome)))
    throw falha('validacao', 'Há um campo de credencial que este banco não usa.');
  const campos = new Map(Object.entries(atuais));
  for (const [nome, valor] of comuns) {
    if (valor.trim()) campos.set(nome, valor.trim());
    else campos.delete(nome);
  }
  for (const { nome, obrigatorio } of descritos) {
    const valor = campos.get(nome);
    if (!valor && obrigatorio) throw invalido(nome, `Preencha o campo "${nome}".`);
    const formato = ehCnab(provedor) ? CAMPOS_CNAB[nome]?.formato : undefined;
    if (valor && formato && !formato.test(valor))
      throw invalido(nome, `O campo "${nome}" está em formato inválido.`);
  }
  const token = campos.get(CAMPO_TOKEN_WEBHOOK.nome);
  if (token !== undefined && !/^[A-Za-z0-9_-]{32,200}$/.test(token))
    throw invalido(
      CAMPO_TOKEN_WEBHOOK.nome,
      'O token do webhook precisa ter de 32 a 200 letras, números, "-" ou "_".',
    );
  if (!['producao', 'homologacao', undefined].includes(campos.get('ambiente')))
    throw invalido('ambiente', 'O ambiente é "producao" ou "homologacao".');
  return { campos: Object.fromEntries(campos), alterados: comuns.map(([nome]) => nome) };
}

/** Mudar algum destes campos é mudar de conta no banco (os segredos podem ser trocados à vontade). */
export function mudouDeConta(
  provedor: string,
  antes: Campos,
  depois: Campos,
  ambiente: Ambiente,
): boolean {
  const ignorar = ['nossoNumeroInicial', 'remessaInicial'];
  const nomes = descrever(provedor, ambiente)
    .filter((c) => !c.segredo && !ignorar.includes(c.nome))
    .map((c) => c.nome);
  const ambienteDe = (c: Campos) => c.ambiente ?? 'producao';
  return (
    ambienteDe(antes) !== ambienteDe(depois) || nomes.some((nome) => antes[nome] !== depois[nome])
  );
}

function conferirCertificado(c: CertificadoGuardado): CertificadoGuardado {
  const passphrase = c.senha;
  try {
    // O OpenSSL confere o formato, a senha e se a chave é mesmo a do certificado.
    createSecureContext(
      c.tipo === 'pem'
        ? { cert: c.certificado, key: c.chavePrivada, passphrase }
        : { pfx: Buffer.from(c.pfxBase64, 'base64'), passphrase },
    );
  } catch {
    throw invalido(
      'certificado',
      'O certificado, a chave ou a senha não conferem. Confira os arquivos e tente de novo.',
    );
  }
  return c;
}

/** Certificado enviado nos campos: vai direto do corpo para a cifra, sem passar pelo disco. */
export function certificadoDosCampos(
  provedor: string,
  recebidos: Campos,
): CertificadoGuardado | null {
  const valor = (nome: string) => recebidos[nome]?.trim();
  const [certificado, chavePrivada, pfxBase64, senha] = CAMPOS_CERTIFICADO.map(valor);
  if (!certificado && !chavePrivada && !pfxBase64) {
    if (senha) throw invalido('certificado', 'Envie o certificado junto com a senha dele.');
    return null;
  }
  exigirUsoDeCertificado(provedor);
  const extra = senha ? { senha } : {};
  if (pfxBase64 && !certificado && !chavePrivada)
    return conferirCertificado({ tipo: 'pfx', pfxBase64, ...extra });
  if (!certificado || !chavePrivada || pfxBase64)
    throw invalido('certificado', 'Envie o certificado e a chave privada, ou só o arquivo PFX.');
  return conferirCertificado({ tipo: 'pem', certificado, chavePrivada, ...extra });
}

export function exigirUsoDeCertificado(provedor: string): void {
  if (!COM_CERTIFICADO.includes(provedor))
    throw invalido('certificado', 'Este banco não usa certificado.');
}

/**
 * Certificado que chegou por `POST /arquivos` (PEM com o certificado e a chave). Devolve também
 * como apagá-lo: a linha sai na transação e o arquivo sai do disco antes da confirmação. Se algo
 * falhar no meio, sobra no máximo uma linha sem arquivo, nunca a chave em texto claro.
 */
export async function certificadoDoArquivo(
  tx: Transacao,
  arquivosDir: string,
  arquivoId: string,
  usuarioId: string,
  senha: string | undefined,
): Promise<{ certificado: CertificadoGuardado; apagar: () => Promise<void> }> {
  const { arquivos } = schema;
  const erro = (mensagem: string) =>
    falha('validacao', mensagem, { certificadoArquivoId: mensagem });
  const [a] = await tx.select().from(arquivos).where(eq(arquivos.id, arquivoId)).for('update');
  if (!a || a.enviadoPor !== usuarioId) throw erro('Certificado não encontrado.');
  if (a.tamanho > TAMANHO_MAXIMO_CERTIFICADO) throw erro('Este arquivo não é um certificado.');
  const caminho = caminhoAbsoluto(arquivosDir, a.caminho);
  const texto = await readFile(caminho, 'utf8').catch(() => {
    throw erro('Certificado não encontrado. Envie o arquivo de novo.');
  });
  const blocos = texto.match(/-----BEGIN ([A-Z ]+)-----[A-Za-z0-9+/=\s]+-----END \1-----/g) ?? [];
  const chavePrivada = blocos.find((b) => b.includes('PRIVATE KEY'));
  const certificado = blocos.filter((b) => b.includes('BEGIN CERTIFICATE-')).join('\n');
  if (!chavePrivada || !certificado)
    throw erro('O arquivo precisa ter o certificado e a chave privada no formato PEM.');
  return {
    certificado: conferirCertificado({
      tipo: 'pem',
      certificado,
      chavePrivada,
      ...(senha ? { senha } : {}),
    }),
    async apagar() {
      await comErroDoBanco(tx.delete(arquivos).where(eq(arquivos.id, a.id)), {
        '23503': 'Este arquivo é usado em outro lugar. Envie o certificado de novo.',
      });
      await rm(caminho, { force: true });
    },
  };
}

export function respostaConexao(
  c: Conexao,
  appUrl: string,
): SaidaHandler<'conexoesListar'>['itens'][number] {
  const provedor = c.provedor as SaidaHandler<'conexaoCriar'>['provedor'];
  // Efí fica de fora até o registro da cobrança mandar a `notification_url` com o token (D25):
  // a API já aceita o formulário dela, mas hoje a Efí não sabe para onde avisar.
  const comWebhook = ['simulado', 'sicredi', 'pjbank', 'cora'].includes(provedor);
  return {
    id: c.id,
    contaFinanceiraId: c.contaFinanceiraId,
    provedor,
    bancoCnab: c.bancoCnab as BancoCnab | null,
    status: c.status as SaidaHandler<'conexaoCriar'>['status'],
    ultimoTeste: c.ultimoTeste?.toISOString() ?? null,
    ultimoErro: c.ultimoErro,
    camposPreenchidos: c.camposPreenchidos as string[],
    // Sem o token: quem cadastra já o tem, e ele nunca volta do servidor.
    urlWebhook:
      comWebhook && c.status !== 'desativada'
        ? `${appUrl}/api/webhooks/bancos/${provedor}/${c.id}`
        : null,
  };
}
