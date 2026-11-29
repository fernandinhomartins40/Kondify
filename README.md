# Kondify

Plataforma de autogestão condominial (web + PWA + app Android/iOS): **www.kondify.com.br**.

- O que construir: `docs/PRD.md` · como construir: `docs/PLANO-DE-IMPLEMENTACAO.md` · por quê: `docs/PLANO-DE-NEGOCIO.md`
- Instruções para agentes: `CLAUDE.md` (Claude Code) e `AGENTS.md` (Codex), com o mesmo conteúdo
- **Comece por `docs/ESTADO-ATUAL.md`** (o que já existe e as próximas tarefas)
- Decisões: `docs/DECISOES.md` · aceite: `docs/ACEITE.md` · deploy: `docs/DEPLOY.md` · segurança: `docs/SEGURANCA.md` · VPS: `docs/VPS.md`

## Rodar localmente

```bash
corepack enable
pnpm install
cp .env.example .env          # DATABASE_URL=pglite://./.pglite (sem Docker)
pnpm db:seed                  # migra e cria 2 condomínios fictícios
pnpm dev                      # API em :3000, PWA em :5173
pnpm lint && pnpm typecheck && pnpm test
```

## Estrutura

```
apps/{web,api,worker,mobile}   packages/{shared,db}   e2e/
infra/{docker,nginx,backup}    deploy/   docs/   .github/   .semgrep/
```

`packages/bancos` (conector bancário) chega na tarefa A3.
