/**
 * Campos de credencial de cada banco. Os nomes são os dos adaptadores (packages/bancos), que não
 * rodam no navegador; quem confere é sempre a API.
 */
import type { ProvedorBancario } from '@kondify/shared';

export interface CampoCredencial {
  nome: string;
  rotulo: string;
  segredo?: boolean;
  opcional?: boolean;
  ajuda?: string;
}

const TOKEN: CampoCredencial = {
  nome: 'tokenWebhook',
  rotulo: 'Token do webhook',
  segredo: true,
  opcional: true,
  ajuda: 'Protege os avisos de pagamento. Gere um e guarde: ele não aparece de novo.',
};

const CNAB: CampoCredencial[] = [
  { nome: 'agencia', rotulo: 'Agência (sem dígito)' },
  { nome: 'agenciaDv', rotulo: 'Dígito da agência', opcional: true },
  { nome: 'conta', rotulo: 'Conta (sem dígito)' },
  { nome: 'contaDv', rotulo: 'Dígito da conta', opcional: true },
  { nome: 'convenio', rotulo: 'Convênio ou código do beneficiário' },
  { nome: 'carteira', rotulo: 'Carteira' },
  {
    nome: 'nossoNumeroInicial',
    rotulo: 'Primeiro nosso número',
    opcional: true,
    ajuda: 'Se a carteira já emitiu boletos, informe o número seguinte ao último usado.',
  },
  {
    nome: 'remessaInicial',
    rotulo: 'Número da primeira remessa',
    opcional: true,
    ajuda: 'Se a carteira já enviou remessas, informe o número seguinte ao último.',
  },
];

interface Banco {
  nome: string;
  campos: CampoCredencial[];
  certificado?: 'obrigatorio' | 'opcional';
  /** O simulado é o único que não depende da homologação num banco. */
  homologado?: true;
}

/** A CondoConta fica de fora até publicar a documentação da API (D25). */
export const BANCOS: Partial<Record<ProvedorBancario, Banco>> = {
  sicredi: {
    nome: 'Sicredi',
    campos: [
      { nome: 'apiKey', rotulo: 'Token de acesso (x-api-key)', segredo: true },
      { nome: 'codigoAcesso', rotulo: 'Código de acesso', segredo: true },
      { nome: 'cooperativa', rotulo: 'Cooperativa' },
      { nome: 'posto', rotulo: 'Posto' },
      { nome: 'codigoBeneficiario', rotulo: 'Código do beneficiário' },
      TOKEN,
    ],
  },
  pjbank: {
    nome: 'PJBank',
    campos: [
      { nome: 'credencial', rotulo: 'Credencial de recebimento' },
      { nome: 'chave', rotulo: 'Chave (X-CHAVE)', segredo: true },
      TOKEN,
    ],
  },
  cora: {
    nome: 'Cora',
    campos: [{ nome: 'clientId', rotulo: 'Client ID' }, TOKEN],
    certificado: 'obrigatorio',
  },
  efi: {
    nome: 'Efí',
    // A URL de aviso vai sozinha em cada boleto, com o token: não há o que colar no painel da Efí.
    campos: [
      { nome: 'clientId', rotulo: 'Client ID' },
      { nome: 'clientSecret', rotulo: 'Client Secret', segredo: true },
      {
        ...TOKEN,
        ajuda:
          'Com ele, a Efí avisa cada pagamento na hora. Sem ele, os pagamentos entram pela consulta automática.',
      },
    ],
    certificado: 'opcional',
  },
  cnab240: { nome: 'CNAB 240 (arquivos)', campos: CNAB },
  cnab400: { nome: 'CNAB 400 (arquivos)', campos: CNAB },
  simulado: {
    nome: 'Banco simulado (só para testes)',
    campos: [{ nome: 'segredoWebhook', rotulo: 'Segredo do webhook', segredo: true }],
    homologado: true,
  },
};

export const ehCnab = (p: string) => p === 'cnab240' || p === 'cnab400';

export const BANCOS_DO_CNAB = [
  { valor: 'itau', rotulo: 'Itaú' },
  { valor: 'bradesco', rotulo: 'Bradesco' },
  { valor: 'santander', rotulo: 'Santander' },
  { valor: 'bb', rotulo: 'Banco do Brasil' },
  { valor: 'caixa', rotulo: 'Caixa' },
  { valor: 'sicoob', rotulo: 'Sicoob' },
];

/** 32 bytes aleatórios em base64url, gerados aqui: o servidor nunca devolve o token. */
export function gerarToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** O certificado é lido no navegador e vai cifrado pela API, sem passar pelos arquivos salvos. */
export async function lerCertificado(arquivos: File[]): Promise<Record<string, string>> {
  const saida: Record<string, string> = {};
  for (const arquivo of arquivos) {
    if (arquivo.size > 14_000)
      throw new Error(`O arquivo ${arquivo.name} é grande demais para um certificado.`);
    const bytes = new Uint8Array(await arquivo.arrayBuffer());
    if (/\.(pfx|p12)$/i.test(arquivo.name)) {
      saida.certificadoPfx = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
      continue;
    }
    const texto = new TextDecoder().decode(bytes);
    const blocos = texto.match(/-----BEGIN ([A-Z ]+)-----[\s\S]*?-----END \1-----/g) ?? [];
    if (!blocos.length)
      throw new Error(`O arquivo ${arquivo.name} não é um certificado PEM, PFX ou P12.`);
    for (const bloco of blocos) {
      if (bloco.includes('PRIVATE KEY')) saida.chavePrivada = bloco;
      else if (bloco.startsWith('-----BEGIN CERTIFICATE'))
        saida.certificado = saida.certificado ? `${saida.certificado}\n${bloco}` : bloco;
    }
  }
  return saida;
}
