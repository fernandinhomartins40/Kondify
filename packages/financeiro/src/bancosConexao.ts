/**
 * Credenciais das conexões bancárias (PRD §2.8): AES-256-GCM com AAD por conexão e por parte, para
 * um valor cifrado não valer em outra linha nem em outra coluna. Só o código que chama o banco ou
 * valida o webhook decifra, e o resultado nunca é gravado, devolvido ou registrado em log.
 */
import {
  ErroBancario,
  criarProvedor,
  type CertificadoMtls,
  type Credenciais,
  type IdProvedorBancario,
  type ProvedorBancario,
  type Transporte,
} from '@kondify/bancos';
import { cifrar, decifrar, type ChavesMestras } from './cripto.js';
import type { Ambiente, Conexao } from './financeiroBanco.js';

export type CertificadoGuardado =
  | { tipo: 'pem'; certificado: string; chavePrivada: string; senha?: string }
  | { tipo: 'pfx'; pfxBase64: string; senha?: string };

const aad = (conexaoId: string, parte: 'credenciais' | 'certificado') =>
  `conexao:${conexaoId}:${parte}`;

export const cifrarCampos = (
  chaves: ChavesMestras,
  conexaoId: string,
  campos: Record<string, string>,
) => cifrar(chaves, JSON.stringify(campos), aad(conexaoId, 'credenciais'));

export const cifrarCertificado = (
  chaves: ChavesMestras,
  conexaoId: string,
  certificado: CertificadoGuardado,
) => cifrar(chaves, JSON.stringify(certificado), aad(conexaoId, 'certificado'));

function abrir<T>(
  chaves: ChavesMestras,
  conexaoId: string,
  parte: 'credenciais' | 'certificado',
  cifrado: string,
): T {
  const texto = decifrar(chaves, cifrado, aad(conexaoId, parte));
  if (texto === null)
    throw new ErroBancario(
      'credenciais_invalidas',
      'Não foi possível abrir a credencial desta conexão. Cadastre a credencial de novo.',
    );
  return JSON.parse(texto) as T;
}

export const lerCampos = (
  chaves: ChavesMestras,
  c: Pick<Conexao, 'id' | 'credenciaisCifradas'>,
): Record<string, string> => abrir(chaves, c.id, 'credenciais', c.credenciaisCifradas);

export function lerCredenciais(
  chaves: ChavesMestras,
  c: Pick<Conexao, 'id' | 'credenciaisCifradas' | 'certificadoCifrado'>,
): Credenciais {
  const { ambiente, ...campos } = lerCampos(chaves, c);
  const credenciais: Credenciais = {
    campos,
    ambiente: ambiente === 'homologacao' ? 'homologacao' : 'producao',
  };
  if (!c.certificadoCifrado) return credenciais;
  const g = abrir<CertificadoGuardado>(chaves, c.id, 'certificado', c.certificadoCifrado);
  const senha = g.senha ? { senha: g.senha } : {};
  const certificado: CertificadoMtls =
    g.tipo === 'pem'
      ? g
      : { tipo: 'pfx', pfx: new Uint8Array(Buffer.from(g.pfxBase64, 'base64')), ...senha };
  return { ...credenciais, certificado };
}

/** O simulado lança `ErroBancario` em produção. */
export const criarBanco = (
  provedor: string,
  ambiente: Ambiente,
  transporte?: Transporte,
): ProvedorBancario =>
  criarProvedor(provedor as IdProvedorBancario, {
    ...(transporte && { transporte }),
    simulado: { nodeEnv: ambiente },
  });
