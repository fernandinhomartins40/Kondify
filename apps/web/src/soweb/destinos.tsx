/**
 * Destinos que só existem no site (PWA). No build do app nativo (`--mode app`) o vite troca
 * este módulo por `destinos.app.tsx`: as rotas de assinatura, cadastro de condomínio e /super
 * não entram no bundle das lojas (PRD §5; verificado por scripts/verificar-bundle-app.mjs).
 */
import { Link } from 'react-router-dom';
import { BotaoLink } from '../ui';

export const ROTA_SUPER: string | null = '/super';

export function LinkAssinatura() {
  return <Link to="/assinatura">Ver assinatura e faturas</Link>;
}

export function LinkNovoCondominio() {
  return (
    <p>
      É síndico e quer trazer seu condomínio?{' '}
      <BotaoLink to="/novo-condominio" variante="destaque" tamanho="pequeno">
        Cadastrar condomínio
      </BotaoLink>
    </p>
  );
}
