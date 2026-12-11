/**
 * Contrato do conector bancário (PRD §8.2). Os adaptadores são puros: não acessam o banco de
 * dados, recebem credenciais já decifradas e devolvem resultados tipados.
 * Dinheiro sempre em centavos inteiros (`number`) e datas de negócio em 'AAAA-MM-DD'.
 */
import type { BANCOS_CNAB, ProvedorBancario as IdProvedor } from '@kondify/shared';

export type IdProvedorBancario = IdProvedor;
export type BancoCnab = (typeof BANCOS_CNAB)[number];
/** Data de negócio 'AAAA-MM-DD'. */
export type Dia = string;
export type Centavos = number;

export type AmbienteBancario = 'producao' | 'homologacao';

/** Certificado de cliente para mTLS (guardado cifrado; chega aqui já decifrado). */
export type CertificadoMtls =
  | { tipo: 'pem'; certificado: string; chavePrivada: string; senha?: string }
  | { tipo: 'pfx'; pfx: Uint8Array; senha?: string };

/** Credenciais já decifradas de uma conexão bancária. */
export interface Credenciais {
  /** Campos de texto (client id, segredo, cooperativa...). Nomes definidos por adaptador. */
  campos: Readonly<Record<string, string>>;
  certificado?: CertificadoMtls;
  /** Padrão: 'producao'. */
  ambiente?: AmbienteBancario;
}

export interface DescricaoCampoCredencial {
  nome: string;
  rotulo: string;
  /** Segredo: nunca volta em resposta nem em log. */
  segredo: boolean;
  obrigatorio: boolean;
}

export type Resultado =
  | { ok: true; mensagem?: string }
  | { ok: false; erro: string; codigo?: string };

export interface EnderecoPagador {
  logradouro: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade: string;
  /** Sigla com 2 letras. */
  uf: string;
  /** Só dígitos (8). */
  cep: string;
}

export interface Pagador {
  nome: string;
  /** CPF (11) ou CNPJ (14), só dígitos. */
  documento: string;
  email?: string;
  endereco?: EnderecoPagador;
}

/** Cobrança a registrar no banco. */
export interface CobrancaParaRegistro {
  /** Id interno (UUID) da cobrança no Kondify. */
  id: string;
  /** "Seu número": identificador curto do condomínio (até 15 caracteres). */
  seuNumero: string;
  valorCentavos: Centavos;
  vencimento: Dia;
  emissao: Dia;
  pagador: Pagador;
  descricao?: string;
  /** Multa após o vencimento em pontos-base (200 = 2,00%). */
  multaPontosBase?: number;
  /** Juros de mora ao mês em pontos-base (100 = 1,00% a.m.). */
  jurosMensalPontosBase?: number;
  /** Nosso número já reservado (CNAB, quando o condomínio numera). */
  nossoNumero?: string;
  /**
   * Endereço público do webhook desta conexão (https, sem o token). Só a Efí usa: ela recebe o
   * endereço em cada cobrança (`metadata.notification_url`), com o token da conexão. Sem ele,
   * ou sem token, os pagamentos entram só pela consulta.
   */
  urlAviso?: string;
}

/** Referência de uma cobrança já registrada. */
export interface ReferenciaCobranca {
  nossoNumero: string;
  /** Id do título no provedor, quando diferente do nosso número. */
  idExterno?: string;
  seuNumero?: string;
}

export interface CobrancaRegistrada {
  nossoNumero: string;
  idExterno?: string;
  linhaDigitavel?: string;
  codigoBarras?: string;
  pixCopiaECola?: string;
  pixQrBase64?: string;
  urlPdf?: string;
}

export type SituacaoBancaria =
  | 'registrada'
  | 'paga'
  | 'cancelada'
  | 'vencida'
  | 'rejeitada'
  | 'desconhecida';

export interface StatusBancario {
  situacao: SituacaoBancaria;
  valorTituloCentavos?: Centavos;
  valorPagoCentavos?: Centavos;
  dataPagamento?: Dia;
  dataCredito?: Dia;
}

export type TipoEventoBancario =
  | 'registrada'
  | 'paga'
  | 'cancelada'
  | 'rejeitada'
  | 'vencimento_alterado'
  /** Aviso sem dados confiáveis: o consumidor deve consultar a cobrança. */
  | 'aviso';

export interface EventoBancario {
  /** Chave de idempotência junto com o provedor: `(provedor, idEvento)`. */
  idEvento: string;
  provedor: IdProvedorBancario;
  tipo: TipoEventoBancario;
  ref: Partial<ReferenciaCobranca>;
  valorTituloCentavos?: Centavos;
  valorPagoCentavos?: Centavos;
  jurosMultaCentavos?: Centavos;
  descontoCentavos?: Centavos;
  tarifaCentavos?: Centavos;
  dataOcorrencia?: Dia;
  dataCredito?: Dia;
  /** Código/motivo do banco (ocorrência CNAB, status do provedor). */
  codigo?: string;
  /**
   * true: o evento veio de um canal sem assinatura do banco e só pode baixar a cobrança depois
   * de confirmado por `consultarCobranca` (com credencial). Ver DECISOES D24.
   */
  exigeConfirmacao: boolean;
}

export interface Capacidades {
  api: boolean;
  pix: boolean;
  boletoHibrido: boolean;
  webhook: boolean;
  alterarVencimento: boolean;
  cnab: boolean;
}

export interface ArquivoRemessa {
  nomeArquivo: string;
  conteudo: string;
}

/** Cabeçalhos HTTP com nomes em minúsculas (como o Fastify entrega). */
export type Cabecalhos = Readonly<Record<string, string | string[] | undefined>>;

export interface ProvedorBancario {
  id: IdProvedorBancario;
  capacidades: Capacidades;
  /** Campos de credencial que o síndico preenche. */
  camposCredenciais: readonly DescricaoCampoCredencial[];
  /** Situação da integração frente à documentação oficial (DECISOES D23). */
  validacao: 'homologado' | 'a_validar_em_homologacao' | 'nao_documentado';
  testarConexao(cred: Credenciais): Promise<Resultado>;
  registrarCobranca(cred: Credenciais, cobranca: CobrancaParaRegistro): Promise<CobrancaRegistrada>;
  consultarCobranca(cred: Credenciais, ref: ReferenciaCobranca): Promise<StatusBancario>;
  cancelarCobranca(cred: Credenciais, ref: ReferenciaCobranca): Promise<Resultado>;
  alterarVencimento?(cred: Credenciais, ref: ReferenciaCobranca, novaData: Dia): Promise<Resultado>;
  /**
   * Valida o webhook sobre o corpo bruto, em tempo constante. `consulta` é a query string da
   * URL (para provedores que só permitem um token na URL cadastrada).
   */
  validarWebhook?(
    headers: Cabecalhos,
    corpoBruto: Uint8Array | string,
    cred: Credenciais,
    consulta?: Readonly<Record<string, string | undefined>>,
  ): boolean;
  /** `headers` para provedores que mandam o evento nos cabeçalhos (ex.: Cora). */
  interpretarWebhook?(corpo: Uint8Array | string, headers?: Cabecalhos): EventoBancario[];
  gerarRemessa?(cobrancas: readonly ItemRemessa[], opcoes: OpcoesRemessa): ArquivoRemessa;
  lerRetorno?(conteudo: string): EventoBancario[];
}

/** Item de remessa CNAB: registro (padrão), pedido de baixa ou alteração de vencimento. */
export interface ItemRemessa extends CobrancaParaRegistro {
  instrucao?: 'registrar' | 'baixar' | 'alterar_vencimento';
}

/** Dados do cedente/beneficiário e da carteira para gerar a remessa CNAB. */
export interface OpcoesRemessa {
  banco: BancoCnab;
  /** CNPJ do condomínio, só dígitos. */
  cnpj: string;
  nomeEmpresa: string;
  agencia: string;
  agenciaDv?: string;
  conta: string;
  contaDv?: string;
  /** Código do convênio/cedente no banco. */
  convenio: string;
  carteira: string;
  /** Número sequencial do arquivo (NSA). */
  sequencial: number;
  /** Data e hora de geração (servidor), para tornar a saída determinística em testes. */
  geradoEm: Date;
}

export type CodigoErroBancario =
  | 'host_nao_permitido'
  | 'timeout'
  | 'rede'
  | 'credenciais_invalidas'
  | 'nao_autorizado'
  | 'nao_encontrado'
  | 'recusado'
  | 'resposta_invalida'
  | 'nao_suportado'
  | 'nao_documentado'
  | 'proibido_em_producao'
  | 'entrada_invalida';

/** Erro de integração com mensagem pronta para o usuário (pt-BR), sem segredos. */
export class ErroBancario extends Error {
  readonly codigo: CodigoErroBancario;
  readonly status?: number;
  constructor(codigo: CodigoErroBancario, mensagem: string, status?: number) {
    super(mensagem);
    this.name = 'ErroBancario';
    this.codigo = codigo;
    if (status !== undefined) this.status = status;
  }
}
