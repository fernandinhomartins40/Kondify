/**
 * CPF e CNPJ: validação de dígitos, normalização e máscara (PRD §6.1, §14.6).
 * Busca por CPF só por igualdade de hash (lição R1-11): nunca `LIKE`.
 */

export function somenteDigitos(v: string): string {
  return v.replace(/\D/g, '');
}

function todosIguais(d: string): boolean {
  return /^(\d)\1+$/.test(d);
}

export function cpfValido(v: string): boolean {
  const d = somenteDigitos(v);
  if (d.length !== 11 || todosIguais(d)) return false;
  for (const tamanho of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < tamanho; i++) soma += Number(d[i]) * (tamanho + 1 - i);
    const dv = ((soma * 10) % 11) % 10;
    if (dv !== Number(d[tamanho])) return false;
  }
  return true;
}

export function cnpjValido(v: string): boolean {
  const d = somenteDigitos(v);
  if (d.length !== 14 || todosIguais(d)) return false;
  const pesos = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  for (const tamanho of [12, 13]) {
    let soma = 0;
    const p = pesos.slice(13 - tamanho);
    for (let i = 0; i < tamanho; i++) soma += Number(d[i]) * p[i]!;
    const resto = soma % 11;
    const dv = resto < 2 ? 0 : 11 - resto;
    if (dv !== Number(d[tamanho])) return false;
  }
  return true;
}

/** "***.456.789-**" (mostra só o miolo, como a LGPD recomenda para exibição a terceiros). */
export function mascararCpf(v: string): string {
  const d = somenteDigitos(v);
  if (d.length !== 11) return '***.***.***-**';
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

/** "12.345.678/0001-90" */
export function formatarCnpj(v: string): string {
  const d = somenteDigitos(v);
  if (d.length !== 14) return v;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** "(11) 9****-4321": telefone mascarado para logs e telas de terceiros (PRD §14.6). */
export function mascararTelefone(v: string): string {
  const d = somenteDigitos(v);
  if (d.length < 10) return '****';
  return `(${d.slice(0, 2)}) ${d.slice(2, 3)}****-${d.slice(-4)}`;
}
