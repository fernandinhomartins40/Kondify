# CLAUDE.md: Kondify

Você vai implementar o **Kondify** inteiro, do zero, neste repositório: uma plataforma de autogestão condominial (web + PWA + app Android/iOS). Leia este arquivo inteiro antes de começar.

## Documentos de referência (fonte da verdade)
1. `docs/PRD.md`: o que construir, com regras exatas, modelo de dados, API e critérios de aceite.
2. `docs/PLANO-DE-IMPLEMENTACAO.md`: stack, mapa de cópia do Fuse Aprova, deploy, ondas de agentes, segurança e orçamento da VPS.
3. `docs/PLANO-DE-NEGOCIO.md`: contexto do negócio (para decidir casos não cobertos).
4. `../fuseaprova/` (repositório `fernandinhomartins40/fuseaprova`, somente leitura): **a referência de implementação**. Stack, estrutura, scripts de deploy, Dockerfiles, nginx, backup, workflows de CI e de app, convenções e formato dos docs são copiados de lá.

Se o PRD e o plano divergirem, **o PRD vale para o comportamento e o plano vale para a infraestrutura**. O que nenhum dos dois cobre: decida pelo jeito do Fuse Aprova e registre em `docs/DECISOES.md` (D1, D2...).

## Regras inegociáveis
- **Stack, deploy e builds de app idênticos ao Fuse Aprova:** pnpm + Turborepo, TypeScript estrito, React 18 + Vite + PWA, Fastify, Drizzle + PostgreSQL 16, node-cron, Capacitor 8, Docker Compose na mesma VPS, GHCR por digest, workflow único com rollback, builds Android e iOS no GitHub Actions (macOS do GitHub para iOS).
- **Sem fases internas na entrega:** implemente tudo o que está marcado ✅ no PRD. O que está ⏭️ fica fora (só deixe o modelo preparado quando o PRD disser).
- **Identidade:** nome Kondify, slug `kondify`, domínio `www.kondify.com.br` (apex `kondify.com.br` com 301), porta local 3700, app ID `br.com.kondify.app` (plano §1).
- **O dinheiro do condomínio nunca passa pela plataforma.** Valores sempre em centavos inteiros. Lançamento financeiro é imutável.
- **Isolamento entre condomínios em três camadas** (guarda, repositório, RLS) com teste automatizado em todas as rotas.
- **Segurança desde o primeiro commit:** siga o plano §9 (controles, gates de CI, skills de segurança, lições da auditoria do Fuse Aprova). Rode `/security-review` no seu diff antes de concluir qualquer tarefa.
- **VPS compartilhada:** respeite o orçamento de recursos do plano §10. Nunca mexa em containers, imagens, volumes, portas, sites do nginx, sshd ou firewall de outros projetos. Nunca rode limpeza destrutiva (`docker system prune -a`, `volume prune`, `DROP`, `TRUNCATE`).
- **Nada de Supabase, Firebase, Vercel, Clerk, Auth0, Sentry SaaS, Google Analytics, Google Fonts ou CDN.** Fontes e ícones no próprio bundle.
- **Português do Brasil** em toda a interface, erros e e-mails. **Fuso America/Sao_Paulo** em toda regra de data.
- **O servidor é a fonte da verdade.** O cliente só exibe.
- **APIs externas (bancos, Asaas):** confira a documentação oficial atual antes de codar cada integração e registre a versão em `DECISOES.md`.

## Estrutura esperada
```
apps/{web,api,worker,mobile}   packages/{shared,db,bancos}   e2e/
infra/{docker,nginx,backup}    deploy/   scripts/   docs/   .github/
```
Detalhe no plano §3.

## Ordem de implementação
Siga as ondas do plano §5:
0. Fundação (líder, sequencial): esqueleto copiado do Fuse Aprova, infra e CI verdes com app mínimo, contratos Zod de todas as rotas, schema completo com RLS, seed.
1. Núcleos em paralelo: regras puras (100% de cobertura), acesso e segurança da API, conector bancário, base da web.
2. Módulos em paralelo: condomínio, financeiro, bancos, assembleia/assinatura, comunidade/portaria/manutenção, cotações/IA/SaaS, worker, telas do morador e portaria.
3. Integração: E2E, mobile, docs, medição de recursos.
4. Banca de auditoria com agentes novos (segurança, arquitetura, qualidade, SRE/VPS) até zerar achados ALTO/CRÍTICO.

Ao usar subagentes: cada um tem pastas de dono definidas no plano; só o agente líder altera `packages/shared/src/api/*` (contratos) e o schema base; cada subagente entrega com lint, tipos, testes e revisão de segurança do próprio diff verdes.

## Convenções
- Código em português para o domínio (`cobranca`, `rateio`, `assembleia`), consistente.
- Toda entrada da API validada com Zod de `packages/shared`; o mesmo schema no front.
- Erros da API: `{ erro: string, codigo?: string }`, mensagem pronta para o usuário.
- Migrações versionadas são imutáveis; gere sempre uma nova (`pnpm db:generate`).
- Commits pequenos: `feat(api): webhook Sicredi idempotente`.
- Nunca grave segredo no repositório; tudo no `.env`, com `.env.example` documentado.
- Dependência nova só com justificativa em `DECISOES.md`.

## Comandos (iguais ao Fuse Aprova)
- `pnpm install` · `pnpm dev` · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm e2e`
- `pnpm db:generate` · `pnpm db:migrate` · `pnpm db:seed`
- Build local das imagens: `docker compose -f deploy/docker-compose.yml -f infra/docker-compose.build.yml build`
- O deploy é **só pelo GitHub Actions** (push na `main`); não rode `deploy.sh` à mão.
