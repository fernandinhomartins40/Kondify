/**
 * Senhas (PRD §13.1): argon2id com @node-rs/argon2 (mesma dependência do Fuse Aprova, D21).
 * Padrão da biblioteca para argon2id: m=19 MiB, t=2, p=1 (recomendação OWASP).
 * Mínimo de 10 caracteres e checagem contra uma lista embutida de senhas comuns.
 */
import { hash, verify } from '@node-rs/argon2';

const ARGON2ID = 2; // Algorithm.Argon2id (const enum não atravessa isolatedModules)

export const TAMANHO_MINIMO_SENHA = 10;

/**
 * Senhas comuns com 10 caracteres ou mais (vazamentos públicos e variações em português).
 * A comparação ignora maiúsculas, espaços e um sufixo de pontuação.
 */
const SENHAS_COMUNS = new Set([
  '1234567890',
  '0987654321',
  '12345678910',
  '123456789a',
  'a123456789',
  '1234567890a',
  '1q2w3e4r5t',
  '1q2w3e4r5t6y',
  'q1w2e3r4t5',
  'qwertyuiop',
  'asdfghjkl1',
  'zxcvbnm123',
  '1qaz2wsx3edc',
  'qazwsxedcrfv',
  'password12',
  'password123',
  'password1234',
  'passw0rd123',
  'iloveyou12',
  'iloveyou123',
  'princess123',
  'football123',
  'baseball123',
  'superman123',
  'starwars123',
  'welcome123',
  'welcome1234',
  'letmein123',
  'trustno1234',
  'abc1234567',
  'abcdefghij',
  'abcdef1234',
  'aaaaaaaaaa',
  '1111111111',
  '0000000000',
  '2222222222',
  '1212121212',
  '1122334455',
  '1234512345',
  '9876543210',
  'senha12345',
  'senha123456',
  'senhasenha',
  'minhasenha',
  'minhasenha1',
  'minhasenha123',
  'senhaforte',
  'senhaforte1',
  'senhaforte123',
  'senhasegura',
  'senhasegura1',
  'novasenha1',
  'novasenha123',
  'mudar12345',
  'mudarsenha',
  'trocar1234',
  'admin12345',
  'admin123456',
  'administrador',
  'condominio',
  'condominio1',
  'condominio123',
  'kondify123',
  'kondify2026',
  'kondify12345',
  'sindico123',
  'sindico1234',
  'portaria123',
  'brasil1234',
  'brasil12345',
  'flamengo123',
  'corinthians',
  'corinthians1',
  'palmeiras123',
  'saopaulo123',
  'vasco12345',
  'gremio1234',
  'internacional',
  'cruzeiro123',
  'botafogo123',
  'fluminense',
  'santos1234',
  'jesus12345',
  'jesuscristo',
  'deusefiel1',
  'deusefiel123',
  'deuseamor1',
  'amor123456',
  'teamo12345',
  'meuamor123',
  'familia123',
  'felicidade',
  'chocolate1',
  'chocolate123',
  'computador',
  'computador1',
  'qwerty1234',
  'qwerty12345',
  'qwerty123456',
  'asdfghjkl',
  'asdf123456',
  'zaq12wsxcde',
  'mnbvcxz123',
  'monkey12345',
  'dragon12345',
  'master12345',
  'shadow12345',
  'sunshine123',
  'michael123',
  'charlie123',
  'whatever123',
  'freedom123',
  'internet123',
  'pokemon123',
  'naruto12345',
]);

function normalizar(senha: string): string {
  return senha
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[!@#$%&*.?]+$/, '');
}

/**
 * Mensagem de erro (em português) se a senha for fraca, ou null se for aceita.
 * Recusa: curta, comum, repetição de um caractere e senha que contém o e-mail ou o nome.
 */
export function problemaNaSenha(
  senha: string,
  dados: { email?: string | null; nome?: string | null } = {},
): string | null {
  if (senha.length < TAMANHO_MINIMO_SENHA)
    return `A senha precisa ter pelo menos ${TAMANHO_MINIMO_SENHA} caracteres.`;
  const n = normalizar(senha);
  if (SENHAS_COMUNS.has(n) || SENHAS_COMUNS.has(senha.toLowerCase()) || /^(.)\1+$/.test(n))
    return 'Essa senha é muito comum. Escolha outra, de preferência uma frase.';
  const local = dados.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && n.includes(local))
    return 'A senha não pode conter o seu e-mail.';
  const primeiro = dados.nome?.trim().split(/\s+/)[0]?.toLowerCase();
  if (
    primeiro &&
    primeiro.length >= 4 &&
    n.startsWith(primeiro) &&
    /^\d*$/.test(n.slice(primeiro.length))
  )
    return 'A senha não pode ser o seu nome seguido de números.';
  return null;
}

export function gerarHashSenha(senha: string): Promise<string> {
  return hash(senha, { algorithm: ARGON2ID });
}

let hashFalso: Promise<string> | null = null;

/** Confere a senha. Sem hash (usuário inexistente), gasta o mesmo tempo e devolve false. */
export async function conferirSenha(
  hashGuardado: string | null | undefined,
  senha: string,
): Promise<boolean> {
  if (!hashGuardado) {
    hashFalso ??= gerarHashSenha('senha-inexistente-para-tempo-constante');
    await verify(await hashFalso, senha).catch(() => false);
    return false;
  }
  try {
    return await verify(hashGuardado, senha);
  } catch {
    return false;
  }
}
