/**
 * Migração 0002 (A14) sobre dados da versão anterior: aplica só 0000 e 0001, grava dados no formato
 * antigo e depois aplica tudo. Nada é apagado nem renomeado, e a marca 9999 vira coluna.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { PASTA_MIGRACOES, conectarPglite, migrar } from '../src/cliente.js';

const linhas = <T>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
const pasta = mkdtempSync(join(tmpdir(), 'kondify-mig-'));
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

describe('migração 0002 sobre dados antigos', () => {
  it('migra a marca de e-mail confirmado e mantém os dados', async () => {
    cpSync(PASTA_MIGRACOES, pasta, { recursive: true });
    const jornal = join(pasta, 'meta', '_journal.json');
    const j = JSON.parse(readFileSync(jornal, 'utf8')) as { entries: { tag: string }[] };
    writeFileSync(jornal, JSON.stringify({ ...j, entries: j.entries.slice(0, 2) }));
    const conexao = await conectarPglite();
    const { drizzle } = await import('drizzle-orm/pglite');
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    if (conexao.tipo !== 'pglite') throw new Error('pglite');
    await migrate(drizzle(conexao.pg), { migrationsFolder: pasta });
    const db = conexao.db;
    const u1 = '01900000-0000-7000-8000-000000000001';
    const u2 = '01900000-0000-7000-8000-000000000002';
    const c1 = '01900000-0000-7000-8000-0000000000c1';
    await db.execute(sql`insert into usuarios (id, nome, email) values
      (${u1}, 'Ana', 'ana@exemplo.com'), (${u2}, 'Bia', 'bia@exemplo.com')`);
    await db.execute(sql`insert into tokens_senha (id, usuario_id, token_hash, expira_em, usado_em) values
      ('01900000-0000-7000-8000-0000000000a1', ${u1}, 'h1', '9999-12-31T00:00:00Z', '2026-11-01T12:00:00Z'),
      ('01900000-0000-7000-8000-0000000000a2', ${u2}, 'h2', '2026-11-02T00:00:00Z', '2026-11-01T12:00:00Z')`);
    await db.execute(sql`insert into condominios (id, cnpj, razao_social, nome_fantasia, tipo, endereco)
      values (${c1}, '11222333000181', 'Cond', 'Cond', 'residencial', '{}')`);
    await db.execute(sql`insert into assinaturas_saas (id, condominio_id, asaas_assinatura_id)
      values ('01900000-0000-7000-8000-0000000000b1', ${c1}, 'sub_1')`);

    await migrar(conexao);
    const us = linhas<{ id: string; em: string | null }>(
      await db.execute(sql`select id, email_confirmado_em::text as em from usuarios order by id`),
    );
    expect(us).toEqual([
      { id: u1, em: expect.stringContaining('2026-11-01') },
      { id: u2, em: null },
    ]);
    const [c] = linhas<{ acesso_manual: string | null; ambiente: string | null }>(
      await db.execute(sql`select c.acesso_manual, a.asaas_ambiente as ambiente
        from condominios c join assinaturas_saas a on a.condominio_id = c.id`),
    );
    expect(c).toEqual({ acesso_manual: null, ambiente: null });
    // A aplicação nunca lê as tabelas da plataforma; o histórico de preços só acrescenta.
    const privs = linhas<{ tabela: string; papel: string; priv: string }>(
      await db.execute(sql`select table_name as tabela, grantee as papel, privilege_type as priv
        from information_schema.role_table_grants
        where table_name in ('configuracoes_plataforma', 'precos_clientes', 'notas_clientes',
          'emails_plataforma', 'comunicados_plataforma', 'estado_plataforma')
          and grantee in ('kondify_aplicacao', 'kondify_plataforma')`),
    );
    expect(privs.filter((p) => p.papel === 'kondify_aplicacao')).toEqual([]);
    expect(
      privs.filter(
        (p) => p.tabela === 'configuracoes_plataforma' && ['UPDATE', 'DELETE'].includes(p.priv),
      ),
    ).toEqual([]);
    expect(privs.some((p) => p.tabela === 'precos_clientes' && p.priv === 'UPDATE')).toBe(true);
    await conexao.fechar();
  });
});
