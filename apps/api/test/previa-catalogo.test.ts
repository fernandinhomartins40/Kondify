/** Todo modelo da prévia do /super tem nome aceito pela rota (e pelo nginx) e monta com a logo. */
import { describe, expect, it } from 'vitest';
import { CAMINHO_LOGO_EMAIL, EXEMPLOS_EMAIL } from '@kondify/shared/emails';
import { SuperModeloParams } from '@kondify/shared/api';
import { CATALOGO_PREVIA } from '../src/rotas/super/comunicacao.js';

describe('catálogo da prévia de e-mails', () => {
  it('tem os modelos de conta e condomínio e os da plataforma, com ids únicos e válidos', () => {
    const ids = CATALOGO_PREVIA.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.startsWith('conta_'))).toHaveLength(
      Object.keys(EXEMPLOS_EMAIL).length,
    );
    expect(ids).toContain('conta_cadastro_existente');
    for (const m of CATALOGO_PREVIA) {
      expect(SuperModeloParams.safeParse({ modelo: m.id }).success, m.id).toBe(true);
      expect(m.exemplo().html, m.id).toContain(CAMINHO_LOGO_EMAIL);
    }
  });
});
