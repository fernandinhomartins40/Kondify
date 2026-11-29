/** App nativo: sem assinatura do SaaS, cadastro de condomínio nem /super (regras das lojas). */
export const ROTA_SUPER: string | null = null;

export function LinkAssinatura() {
  return <p>A regularização é feita pelo síndico no site do Kondify.</p>;
}

export function LinkNovoCondominio() {
  return null;
}
