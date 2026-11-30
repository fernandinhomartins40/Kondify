# Plano de implementação: Kondify

> Como construir o que o `docs/PRD.md` descreve, com **a mesma stack, a mesma forma de implementar, o mesmo deploy e os mesmos builds de Android e iOS do Fuse Aprova**, na **mesma VPS**, com segurança e uso consciente de recursos desde o primeiro commit, para não haver retrabalho.
>
> Repositório de referência (somente leitura): `fernandinhomartins40/fuseaprova`, clonado em `../fuseaprova`. Sempre que este plano disser "copie do Fuse Aprova", abra o arquivo lá, copie e adapte só o que a tabela manda mudar.

---

## 1. Identidade do projeto (definitiva)

| Item | Valor | Onde aparece |
|---|---|---|
| Nome comercial | `Kondify` | interface, e-mails, manifest, App Store/Play |
| Slug técnico | `kondify` | projeto compose, containers, rede, volume, pastas `/root/kondify`, imagens GHCR, pacotes `@kondify/*` |
| Prefixo de variáveis | `KONDIFY` | `KONDIFY_API_IMAGE` etc. |
| Domínio canônico | `www.kondify.com.br` | nginx do host, certbot, `APP_URL`, workflow |
| Domínio apex | `kondify.com.br` | 301 para o `www` |
| Porta local | `3800` | `127.0.0.1:3800` do nginx do projeto |
| App ID | `br.com.kondify.app` | Capacitor, Play Store, App Store |

- O código já nasce com esses valores; não há codinome nem script de renomeação.
- O deploy funciona antes do DNS apontar: a verificação pública só avisa (igual ao Fuse Aprova). Quando o DNS apontar, o job "nginx do host e HTTPS" emite o certificado.
- **Portas já usadas na VPS:** 3500 (fusai), 3600 (fuseaprova) e 3700 (fuseagencia). O `deploy.sh` e o `setup-host.sh` recusam essas portas e conferem se `3800` está livre (lógica já existente no Fuse Aprova; acrescente a 3600 à lista proibida).

---

## 2. Princípio: espelho do Fuse Aprova

**Copie a estrutura, os scripts e as convenções do Fuse Aprova. Não reinvente.** Diferenças só onde o domínio exige (financeiro, bancos, assembleia) ou onde a auditoria PIE do Fuse Aprova apontou melhoria (seções 9.4 e 10.4).

### 2.1 Mapa de cópia

| Fuse Aprova | Kondify | O que muda |
|---|---|---|
| `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `eslint.config.js`, `vitest.config.ts`, `vitest.shared.ts`, `.prettierrc*`, `.editorconfig`, `.gitattributes` | idem | nome do pacote raiz; `packageManager` igual; workspace inclui `packages/bancos` |
| `packages/shared` (estrutura, condição `@fuse/source` de D4) | `packages/shared` | domínio: dinheiro, rateio, encargos, feriados, quórum, CPF/CNPJ, schemas Zod de todas as rotas |
| `packages/db` (Drizzle, PGlite nos testes, migrate, seed idempotente com UUID v5) | `packages/db` | schema do PRD §16, RLS, índice em toda FK |
| `packages/crawler` | — (não existe) | substituído por `packages/bancos` |
| `apps/api` (Fastify, `app.ts`, `contexto.ts`, `config.ts`, `rotas/`, `servicos/`, `integracoes/`, `http/`, CLI) | `apps/api` | módulos do PRD; guardas novas (membro, 2FA, reautenticação); integração Asaas adaptada para assinatura |
| `apps/worker` (node-cron, backup 03:30) | `apps/worker` | jobs do PRD §13.4 + fila no Postgres |
| `apps/web` (React 18 + Vite + Router + Query + PWA, `src/ui`, `src/nativo`, `src/offline`, builds `web` e `app`) | `apps/web` | telas do PRD §5; build `app` sem `/novo-condominio`, `/assinatura`, `/super` e marketing |
| `apps/mobile` (Capacitor 8, `capacitor.config.ts`, `scripts/gerar-assets.mjs`) | `apps/mobile` | `appId: br.com.kondify.app`, `appName: Kondify`, cores da marca |
| `e2e/` (Playwright, API real com PGlite, Asaas falso) | `e2e/` | fluxos do PRD §19 com adaptador bancário `simulado` |
| `infra/docker/{api,worker,web}.Dockerfile` + `.dockerignore` | idem | prefixos; runtime sem dependências de desenvolvimento (§10.4); a api **não** precisa de `poppler-utils` |
| `infra/nginx/fuseaprova.conf`, `seguranca.conf` | `infra/nginx/kondify.conf`, `seguranca.conf` | CSP igual; `location /api/assembleias/` com `proxy_buffering off` para SSE; X-Accel para `/arquivos-protegidos/` |
| `infra/backup/{backup,restore,teste-restore}.sh` | idem | prefixos; **backup cifrado** (§9.4) |
| `infra/docker-compose.build.yml` | idem | prefixos |
| `deploy/docker-compose.yml` | idem | prefixos, porta, limites de CPU/PIDs, `env_file` separado do postgres (§10) |
| `deploy/deploy.sh` | idem | prefixos; pré-testes sem `pdftotext`/coletor; gerar `CHAVE_MESTRA` e `ASAAS_WEBHOOK_TOKEN`; aviso dos valores do dono |
| `deploy/setup-host.sh`, `deploy/nginx-host/fuseaprova.com.br` | `deploy/setup-host.sh`, `deploy/nginx-host/kondify.com.br` | domínios, porta, `client_max_body_size 20m`, sem `poppler-utils` |
| `deploy/env.modelo` | idem | variáveis do §7 (anexo A) |
| `deploy/asaas-webhook.sh` | idem | URL e eventos da assinatura |
| `.github/workflows/deploy.yml` | idem | nome do workflow, `IMAGEM_PREFIXO`, `DIR_REMOTO`, domínios, verificação pública (rotas `/gestao` e `/m` no fallback SPA), secret `DEPLOY_SSH_KEY`, **jobs de segurança** (§9.2) |
| `.github/workflows/app-android.yml`, `app-ios.yml` | idem | nomes de artefato e filtro `@kondify/mobile`; **o resto idêntico** (macOS do GitHub, assinatura automática pela chave de API do App Store Connect) |
| `.github/actions/preparar-ssh/action.yml` | idem | nome da chave em disco |
| `.github/vps_known_hosts` | **cópia exata** | mesma VPS |
| `docs/DEPLOY.md`, `docs/APP-MOBILE.md`, `docs/ACEITE.md`, `docs/DECISOES.md` | idem | reescritos para o Kondify no mesmo formato |
| `CLAUDE.md` | `CLAUDE.md` (deste kit) | — |

### 2.2 Mesma VPS
- `VPS_HOST`, `VPS_USUARIO` e `VPS_HOST_FINGERPRINT`: **copie os valores do `deploy.yml` do Fuse Aprova**. `.github/vps_known_hosts`: cópia exata.
- Pastas: `/root/kondify/{deploy,backups,arquivos,estado}`. Projeto compose `kondify`; containers `kondify-postgres`, `kondify-api`, `kondify-worker`, `kondify-nginx`; rede `kondify-interna`; volume `kondify-pgdata`; site do nginx `kondify.com.br`; rótulo `com.kondify.projeto=kondify` para a limpeza de imagens.
- **Nada** neste projeto mexe em containers, imagens, volumes, sites do nginx, sshd, firewall ou portas de outros projetos (fusai, fuseaprova, palmital e demais).

### 2.3 O que o dono faz (fica em `docs/DEPLOY.md`)
1. Criar o repositório no GitHub e dar push.
2. Criar a secret `DEPLOY_SSH_KEY` com a **mesma chave privada de deploy do Fuse Aprova** (a pública já está no `authorized_keys` do root da VPS).
3. Variáveis do repositório (opcionais): `VITE_SUPORTE_WHATSAPP`, `VITE_SUPORTE_EMAIL`.
4. O primeiro push na `main` instala tudo, gera os segredos no `.env` da VPS e sobe a stack em `127.0.0.1:3800`.
5. Preencher no `.env` da VPS o que só o dono tem (Asaas, Velomail/SMTP, Fusai, Evolution) e recriar api e worker (o `deploy.sh` lista o que falta, como no Fuse Aprova).
6. Apontar o DNS de `kondify.com.br` e `www.kondify.com.br` (registros A) para o IP da VPS e rodar o workflow de novo (ou dar push). O job "nginx do host e HTTPS" emite o certificado.
7. Apps: secrets `ANDROID_*` (keystore **nova** para este app) e `APPSTORE_*`/`APPLE_TEAM_ID` (pode ser a mesma chave de API e o mesmo time do Fuse Aprova); rodar os workflows "App Android" e "App iOS" manualmente.

---

## 3. Estrutura do repositório

```
.
├─ CLAUDE.md
├─ apps/
│  ├─ web/        React + Vite + PWA (gestão, morador, portaria, prestador, /super, landing)
│  ├─ api/        Fastify
│  ├─ worker/     node-cron + fila no Postgres + backup
│  └─ mobile/     Capacitor 8 (Android e iOS) sobre apps/web/dist-app
├─ packages/
│  ├─ shared/     Zod, regras puras (financeiro, quórum, datas, feriados, CPF/CNPJ), contratos de rota
│  ├─ db/         Drizzle: schema, migrações, RLS, seed
│  └─ bancos/     adaptadores do conector bancário + CNAB + OFX
├─ e2e/           Playwright
├─ infra/         docker/, nginx/, backup/, docker-compose.build.yml
├─ deploy/        docker-compose.yml, deploy.sh, setup-host.sh, env.modelo, nginx-host/, asaas-webhook.sh
├─ scripts/       utilitários
├─ docs/          PLANO-DE-NEGOCIO.md, PRD.md, PLANO-DE-IMPLEMENTACAO.md, DECISOES.md, ACEITE.md, DEPLOY.md, APP-MOBILE.md, SEGURANCA.md, VPS.md, auditoria/
├─ .github/       workflows/, actions/preparar-ssh/, vps_known_hosts, dependabot.yml
└─ .env.example
```

---

## 4. Convenções (iguais ao Fuse Aprova)

- ESM, TypeScript `strict`, `moduleResolution: NodeNext`, imports relativos com `.js`; pacotes internos exportam o fonte pela condição `@kondify/source` (Fuse Aprova D4).
- Domínio em português (`cobranca`, `rateio`, `assembleia`, `unidade`), consistente.
- Toda entrada da API validada por Zod de `packages/shared`; o mesmo schema no front.
- Erros `{ erro, codigo? }` em português, prontos para o usuário.
- Dinheiro só em centavos (`bigint` no banco; no TS, `number` inteiro validado por `z.number().int().safe()`; somas acima de 2^53 são impossíveis no domínio, mas valide).
- Datas de negócio como `date` e funções de `packages/shared/src/datas.ts` com fuso `America/Sao_Paulo` (nunca `new Date()` solto em SQL cru: lição A-02 do Fuse Aprova; use o helper `dataSql`).
- Migrações versionadas são imutáveis (o job "Migrações imutáveis" do workflow, copiado do Fuse Aprova, garante); válvula `[migracao-revertida]`.
- Commits pequenos: `feat(api): webhook Sicredi idempotente`.
- Nunca grave segredo no repositório; `.env.example` documentado.
- Dependências novas só com justificativa em `DECISOES.md` (preferir pequenas, mantidas e sem binário nativo). Já previstas: `pdf-lib` (PDF de ata/manifesto), `otplib` ou implementação TOTP própria testada, `exceljs` **ou** `read-excel-file` para XLSX (escolher a menor que atenda), parser OFX próprio (formato simples).

---

## 5. Ondas de trabalho com agentes

O agente principal (líder) orquestra. Subagentes trabalham em paralelo **com donos de pasta definidos** para não colidir, de preferência em git worktrees separados. Só o líder altera os contratos compartilhados (`packages/shared/src/api/*` e o schema base do `packages/db`) e faz o merge. Cada agente, antes de terminar: `pnpm lint`, `pnpm typecheck` e `pnpm test` do(s) pacote(s) dele verdes, mais a revisão de segurança do próprio diff (§9.3).

### Onda 0: fundação (líder, sequencial)
1. Clonar `../fuseaprova` (referência) e copiar o esqueleto do monorepo (mapa §2.1) já com a identidade Kondify (§1).
2. Copiar `infra/`, `deploy/`, `.github/` e adaptar (mapa §2.1, §9.2, §10). O CI deve passar com um app mínimo: `GET /api/saude`, uma página web, um teste por pacote, a imagem buildando.
3. `packages/shared`: tipos base, dinheiro, datas, e **todos os contratos de rota** (schemas Zod de entrada e saída das rotas do PRD §17), mesmo que as rotas ainda não existam.
4. `packages/db`: schema completo do PRD §16, migração inicial, RLS, seed de desenvolvimento (2 condomínios fictícios com unidades, moradores, papéis, cobranças, assembleia).
5. `docs/DECISOES.md` iniciado (D1: espelho do Fuse Aprova; D2: identidade Kondify; D3: fila no Postgres; D4: SSE na assembleia; D5: vídeo externo; D6: assinatura própria sem biometria).

### Onda 1: núcleos (paralelo)
| Agente | Dono de | Entrega |
|---|---|---|
| A1 Regras | `packages/shared/src/{financeiro,quorum,feriados,documentos}` | rateio (maior resto), encargos, segunda via, acordos, feriados móveis, quórum; **100% de cobertura** e testes de propriedade |
| A2 Acesso | `apps/api/src/{http,contexto.ts}`, `apps/api/src/servicos/{auth,sessao,totp,ratelimit,auditoria,arquivos,cripto}` | auth, sessões, 2FA, reautenticação, rate limit persistente, contexto multi-inquilino com `SET LOCAL`, auditoria, upload com magic bytes, cifra AES-256-GCM |
| A3 Bancos | `packages/bancos` | interface, `simulado`, Sicredi, PJBank, CondoConta, Cora, Efí, CNAB 240/400, OFX; testes por fixtures |
| A4 Web base | `apps/web/src/{ui,app,styles,nativo,offline}` | design system, layout, roteamento por área, seletor de condomínio, cliente de API tipado pelos contratos, PWA, builds `web` e `app` |

### Onda 2: módulos (paralelo; cada agente é dono da rota/serviço e das telas do seu módulo)
| Agente | Módulo |
|---|---|
| A5 | Condomínio, unidades, membros, convites, importação |
| A6 | Financeiro: cobranças, rateios, lançamentos, contas a pagar e aprovação, acordos, conciliação, fechamento, prestação de contas, orçamento, consumo, garantidora, exportação |
| A7 | Conexões bancárias (API + telas), webhooks, remessas/retornos |
| A8 | Assembleia, procurações, votos, SSE, ata, assinatura eletrônica, verificação pública |
| A9 | Comunidade: comunicados, reservas, ocorrências, multas, documentos; portaria; manutenção; contratos |
| A10 | Cotações e prestadores; IA (Fusai) com proteções; assinatura do SaaS (Asaas); `/super` |
| A11 | Worker: fila, todos os jobs do PRD §13.4, régua, notificações (e-mail, push, WhatsApp opcional), backup |
| A12 | Telas do morador e da transparência (`/m/*`) e da portaria (`/portaria/*`) |

### Onda 3: integração (paralelo)
- **E2E** (`e2e/`): todos os fluxos do PRD §19 com o `simulado`.
- **Mobile**: `apps/mobile`, assets, workflows Android/iOS verdes (sem secrets: AAB não assinado e build de simulador).
- **Docs**: `DEPLOY.md`, `APP-MOBILE.md`, `SEGURANCA.md`, `VPS.md`, `ACEITE.md`.
- **Infra**: medição do orçamento de recursos com `docker compose` local (§10.5).

### Onda 4: banca de auditoria (agentes novos, que não escreveram o código)
Seguindo o modelo PIE usado no Fuse Aprova (`../fuseaprova/docs/pie/`): R1 Segurança/LGPD, R3 Arquitetura, R4 Qualidade, R5 SRE/VPS. Cada banca produz achados com severidade, evidência (arquivo:linha) e teste de aceite → correções → validação por outro agente → `docs/auditoria/VEREDITO_PRE_DEPLOY.md`. **Nenhum achado ALTO ou CRÍTICO em aberto** para concluir.

### Definição de pronto
Todos os critérios do PRD §19 com evidência em `docs/ACEITE.md`; workflow principal verde (testes, E2E, segurança, build, deploy, verificação); workflows de app verdes; veredito da banca sem ALTO/CRÍTICO; `docs/DEPLOY.md` com o passo a passo do dono.

---

## 6. Detalhes técnicos por área

### 6.1 Multi-inquilino com RLS
- Usuário de banco da aplicação **sem** `BYPASSRLS` e não dono das tabelas; migrações rodam com o usuário dono (serviço `migrate`).
- Toda requisição de condomínio abre transação e faz `SET LOCAL app.condominio_id = $1` e `SET LOCAL app.usuario_id = $2`; políticas `USING (condominio_id = current_setting('app.condominio_id')::uuid)`.
- Rotas de plataforma (`/super`, auth) usam um papel separado e explícito.
- Teste de isolamento gerado a partir da lista de rotas dos contratos (cada rota × recurso de outro condomínio).

### 6.2 Fila de jobs no Postgres
Tabela `jobs`; worker pega lotes com `FOR UPDATE SKIP LOCKED`, `bloqueado_ate` para lease, backoff exponencial (máx. 8 tentativas), dead-letter visível em `/super`. A API só enfileira (resposta rápida em webhooks).

### 6.3 SSE da assembleia
`GET /api/assembleias/:id/eventos` com `text/event-stream`, heartbeat a cada 25 s, limite de conexões por usuário (3) e por assembleia; eventos publicados via `LISTEN/NOTIFY` do Postgres (sem Redis). nginx do container com `proxy_buffering off` e `proxy_read_timeout 1h` só nessa rota; o nginx do host já repassa `Connection`/`Upgrade` e precisa de `proxy_read_timeout` maior nessa location (adicionar no modelo do site).

### 6.4 Conector bancário
Cada adaptador puro (sem acesso a banco de dados), recebendo credenciais já decifradas e devolvendo resultados tipados; HTTP com `undici` (já usado no Fuse Aprova), timeout de 15 s, allowlist de hosts por adaptador, mTLS onde o banco exigir (certificado guardado cifrado). Fixtures em `packages/bancos/fixtures/<banco>/`.

### 6.5 PDFs
`pdf-lib` para manifesto de assinatura e prestação de contas (layout simples e legível). PDFs gerados no worker quando pesados.

### 6.6 Build `app` (Capacitor)
Igual ao Fuse Aprova: `pnpm --filter @kondify/web build:app` gera `dist-app`; `CapacitorHttp` e `CapacitorCookies` habilitados; API em `https://www.kondify.com.br`. Teste que falha se o bundle `app` contiver as rotas proibidas.

---

## 7. Variáveis de ambiente (anexo A, para o `deploy/env.modelo`)

```
# Geral
NODE_ENV=production
TZ=America/Sao_Paulo
APP_URL=https://www.kondify.com.br
LOG_LEVEL=info
# Banco (postgres.env separado, ver §10.4)
DATABASE_URL=                 # [gerado] usuário da aplicação (sem BYPASSRLS)
DATABASE_URL_MIGRACAO=        # [gerado] usuário dono, só para o serviço migrate
# API
SESSION_SECRET=               # [gerado]
CHAVE_MESTRA=                 # [gerado] 32 bytes hex para AES-256-GCM (credenciais, TOTP)
CHAVE_MESTRA_VERSAO=1
COOKIE_SECURE=1
# Assinatura do SaaS (Asaas)
ASAAS_API_KEY=                # [dono] entre aspas simples
ASAAS_BASE_URL=https://api-sandbox.asaas.com/v3
ASAAS_WEBHOOK_TOKEN=          # [gerado]
PRECO_BASE_CENTAVOS=
PRECO_POR_UNIDADE_CENTAVOS=
# E-mail
VELOMAIL_API_KEY=             # [dono] ou SMTP_*
SMTP_HOST= SMTP_PORT=587 SMTP_USER= SMTP_PASS= SMTP_FROM=
# Push
VAPID_PUBLIC_KEY= VAPID_PRIVATE_KEY=   # [gerado]
VAPID_SUBJECT=mailto:contato@kondify.com.br
# IA (opcional)
FUSAI_API_KEY= FUSAI_BASE_URL=https://api.fusai.com.br/v1 FUSAI_MODELO= FUSAI_MODELO_VISAO=
# WhatsApp (opcional)
EVOLUTION_URL= EVOLUTION_API_KEY= EVOLUTION_INSTANCIA=
# Arquivos e backup
ARQUIVOS_DIR=/srv/app/arquivos
BACKUP_DIR=/srv/app/backups
BACKUP_CHAVE_PUBLICA=         # [dono] chave pública age para cifrar backups
# Imagens (o deploy.sh mantém)
KONDIFY_API_IMAGE= KONDIFY_WEB_IMAGE= KONDIFY_WORKER_IMAGE=
```

---

## 8. Workflow principal (`.github/workflows/deploy.yml`)

Copie o do Fuse Aprova (single workflow) e mantenha: `migracoes` (imutáveis) → `testes` (lint, tipos, Vitest com PGlite, segunda rodada da API e do worker num Postgres 16 real) + `e2e` → `build` (matrix api/worker/web, GHCR por digest, cache do Actions) + `host` (setup-host, nginx e certbot) → `imagens` → `deploy` (rsync do pacote, `deploy.sh` com token do GHCR pela entrada padrão, backup antes da migração, volta automática se a saúde falhar) → `verificacao` (DNS, HTTPS, saúde, CSP, HSTS, cache, fallback SPA, 301 do apex). `workflow_dispatch` com `acao=deploy|rollback`.

**Acrescente o job `seguranca`** (roda em paralelo com `testes`, e o `build` depende dele): ver §9.2.

---

## 9. Segurança

Objetivo: **nenhuma brecha típica de código gerado por IA** (IDOR, autorização faltando, SQL cru inseguro, segredos em log, webhooks sem verificação, upload confiando no `mimetype`, SSRF, enumeração de contas, dependências vulneráveis). Referência de requisitos: **OWASP ASVS 5.0 nível 2** e **OWASP Top 10 2025**. Gere `docs/SEGURANCA.md` com o modelo de ameaças e a matriz requisito → teste.

### 9.1 Controles no código (obrigatórios)
1. **Autorização em toda rota** por guardas declaradas no contrato da rota (o contrato em `packages/shared` declara a guarda; um teste falha se uma rota não tiver guarda).
2. **RLS** (§6.1) e teste de isolamento para todas as rotas.
3. **Consultas só pelo Drizzle** ou `sql` com template tag parametrizado; proibido concatenar SQL (regra Semgrep própria).
4. **Sessão e 2FA** como no PRD §13.1; reautenticação para ações críticas.
5. **Rate limit persistente** no Postgres por IP e por conta.
6. **Cifra AES-256-GCM** com nonce aleatório e versão de chave para credenciais bancárias e TOTP; rotação documentada.
7. **Webhooks:** verificação por provedor com comparação em tempo constante, corpo bruto, idempotência, conferência de valor e de referência.
8. **Uploads:** magic bytes, limites, nome aleatório, fora do webroot, download autorizado via X-Accel.
9. **Sem SSRF:** chamadas de saída só para hosts em allowlist por integração; endpoint de push validado por origem conhecida.
10. **Logs** com redação automática (pino `redact`) de senha, token, cookie, `authorization`, credenciais, CPF, payloads de webhook.
11. **Cabeçalhos:** CSP `default-src 'self'` (copiar do Fuse Aprova), HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`; `helmet` na API.
12. **CSRF:** cookies `SameSite=Lax` + exigir `Content-Type: application/json` e header `X-Requested-With` nas mutações; rotas de webhook isentas e verificadas por token.
13. **IA:** contexto delimitado, instruções em documentos tratadas como dado, saída validada, limite por condomínio, sem dados de unidades no assistente do morador.
14. **Segredos:** só no `.env` da VPS (600) e nas secrets do GitHub; nunca em imagem, log ou bundle.
15. **Containers:** usuário não root (como no Fuse Aprova), `read_only: true` onde der, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, sem portas públicas além de `127.0.0.1:3800`.

### 9.2 Gates automáticos no CI (job `seguranca`)
| Ferramenta | O que faz | Falha quando |
|---|---|---|
| **gitleaks** | segredos no histórico e no diff | qualquer achado |
| **pnpm audit --prod --audit-level high** | dependências de produção vulneráveis | high ou critical sem exceção documentada em `SEGURANCA.md` |
| **Semgrep** (`p/typescript`, `p/nodejs`, `p/owasp-top-ten`, `p/secrets` + regras próprias em `.semgrep/`) | padrões inseguros | achado de severidade ERROR |
| **Trivy** (`image` nas 3 imagens e `config` nos Dockerfiles/compose) | CVEs e más configurações | HIGH/CRITICAL corrigíveis |
| **Dependabot** (`.github/dependabot.yml`) | atualizações semanais de npm, actions e docker | — |
| **CodeQL** | análise semântica | só se o repositório for público (no privado exige GitHub Advanced Security) |

Regras próprias mínimas em `.semgrep/`: SQL concatenado; `LIKE` com CPF; `console.log`/`log.*` com `req.body` ou `headers`; rota Fastify sem guarda; `Math.random` em token; `parseFloat` em valor monetário; `fetch`/`undici` com URL vinda de entrada.

### 9.3 Skills e revisões com IA durante a implementação
- **Antes de começar:** instalar o marketplace de skills da Trail of Bits no Claude Code (`/plugin marketplace add trailofbits/skills`) e habilitar os plugins `static-analysis` (CodeQL/Semgrep/SARIF), `insecure-defaults`, `sharp-edges`, `differential-review`, `variant-analysis` e `entry-point-analyzer`. **Leia o SKILL.md de cada plugin antes de habilitar** (são de terceiros e carregam instruções no contexto).
- **Ao fim de cada agente/onda:** rodar o comando nativo `/security-review` do Claude Code sobre o diff e a skill `differential-review`; corrigir antes do merge.
- **Ao fim da Onda 2:** `entry-point-analyzer` para listar todas as rotas que mudam estado e conferir guarda, validação e auditoria de cada uma; `variant-analysis` a partir de cada achado (procurar o mesmo erro no resto do código).
- **Onda 4:** banca R1 com as skills acima + testes de PoC para cada achado (como `BANCA_R1_SEGURANCA.md` do Fuse Aprova).
- Ferramentas de terceiros nunca recebem segredos reais; rodam contra o código e o ambiente local/CI.

### 9.4 Lições da auditoria do Fuse Aprova, já incorporadas
| Achado no Fuse Aprova | Como já nasce resolvido aqui |
|---|---|
| R1-03 estorno revogava acesso com outro pedido pago | baixa/estorno por cobrança específica; teste dedicado |
| R1-04 valor pago não conferido | conferência de valor obrigatória na baixa |
| R1-05 admin sem 2FA com poder total | 2FA obrigatório para papéis de gestão; reautenticação; superadmin sem acesso financeiro sem concessão |
| R1-06 push aceitava URL arbitrária (SSRF) | allowlist de origens de push |
| R1-07 dependências com avisos high | gate `pnpm audit` + Dependabot; versões atuais desde o início (avaliar Fastify 5 e zod atual e registrar em DECISOES) |
| R1-08 cadastro revelava CPF existente | respostas neutras |
| R1-09 anonimização não limpava auditoria | anonimização inclui auditoria; retenção definida |
| R1-10 rate limit só por IP e em memória | rate limit persistente por IP e por conta |
| R1-11 busca de CPF por `LIKE` | só igualdade por hash |
| R1-12 upload confiava no `mimetype` | magic bytes |
| R1-14 backup sem cifra e só na VPS | backup cifrado com `age` + guia de cópia externa |
| A-02 `Date` solto em SQL cru | helper `dataSql` + regra Semgrep |
| A-03 backup das 03:30 falhando | teste do job de backup no CI + alerta se `ULTIMO_BACKUP` tiver mais de 26 h |

---

## 10. Otimização e uso consciente da VPS

A VPS é compartilhada (2 vCPU, ~7,8 GB de RAM, **sem swap**, ~45 containers de ~12 projetos na última medição do Fuse Aprova). Siga o `PROTOCOLO_UNIVERSAL_OTIMIZACAO_VPS.md` do dono (copie de `../vox-celular` ou `../dubena` para `docs/VPS.md` e aplique as seções 8 a 21) e os achados R5 do Fuse Aprova.

### 10.1 Orçamento de recursos (limites no `deploy/docker-compose.yml`)
| Serviço | `mem_limit` | `cpus` | `pids_limit` | Observação |
|---|---|---|---|---|
| postgres | 384m | 1.0 | 200 | `shared_buffers=96MB`, `effective_cache_size=256MB`, `work_mem=4MB`, `maintenance_work_mem=48MB`, `max_connections=30`, `pg_stat_statements` |
| api | 320m | 1.0 | 200 | `NODE_OPTIONS=--max-old-space-size=224`; pool `max=8`, `idle_timeout=30s`, `connect_timeout=10s`, `statement_timeout=15s` |
| worker | 256m | 0.5 | 150 | `--max-old-space-size=160`; pool `max=3`; jobs em lotes pequenos |
| nginx | 48m | 0.25 | 100 | estático pré-comprimido (gzip + brotli no build), cache imutável nos assets |
| **Total** | **~1,0 GB** | | | Fuse Aprova usa ~230 MiB reais com limites de ~1,5 GB |

`migrate` roda e sai (perfil `ferramentas`, como no Fuse Aprova).

### 10.2 Imagens
- Build sempre no GitHub Actions; a VPS só faz pull por digest.
- `turbo prune` + `pnpm deploy --prod` no estágio final: **runtime sem devDependencies** (achado R5-14: imagens de ~0,5 GB no Fuse Aprova). Meta: api e worker abaixo de 250 MB, web abaixo de 60 MB.
- `node:24-bookworm-slim` e `nginx-unprivileged` alpine, como no Fuse Aprova; sem `poppler-utils` (não há coletor de PDF).
- Limpeza só das imagens com prefixo do projeto (lógica do `deploy.sh` do Fuse Aprova); nunca `docker system prune -a`.

### 10.3 Execução
- Sem Redis: fila e notificações de SSE no Postgres (`SKIP LOCKED`, `LISTEN/NOTIFY`).
- Healthchecks a cada 60 s com `start_interval` 5 s (como no Fuse Aprova).
- Logs `json-file` com `max-size 10m` e `max-file 3`; nível `info`; sem log de acesso no nginx do host (como no Fuse Aprova).
- Worker com `node-cron` e janelas de jobs pesados fora do horário de pico (geração de cobranças 06:00, retenção domingo 04:00), espaçados dos jobs do Fuse Aprova (backup às 03:30): **backup deste projeto às 04:15**.
- Índice em toda FK e nas colunas de filtro frequente (`cobrancas (condominio_id, competencia)`, `(condominio_id, status, vencimento)`, `lancamentos (condominio_id, data)`), conferidos com `pg_stat_statements` após o piloto.
- Paginação por cursor em todas as listas; respostas sem campos desnecessários; compressão na API desligada (o nginx comprime).

### 10.4 Melhorias sobre o Fuse Aprova
- **`env_file` do postgres separado** (`postgres.env`, só com `POSTGRES_*`): o `deploy.sh` grava os digests no `.env` e isso não recria mais o postgres a cada deploy (achado R5-06).
- `cpus` e `pids_limit` em todos os serviços (achado A-25, aprovado pelo dono para este projeto).
- Timeouts de pool (achado R5-17) e `pg_stat_statements` ligado (R5-12).

### 10.5 Medição antes de concluir
Na Onda 3, subir a stack de produção localmente (`docker compose -f deploy/docker-compose.yml -f infra/docker-compose.build.yml up`), rodar o seed e um teste de carga leve (k6 ou `autocannon` em dev: 50 usuários simultâneos navegando, 1 condomínio de 500 unidades gerando cobranças) e registrar em `docs/VPS.md`: RAM em repouso e no pico por container, CPU, tamanho das imagens, p95 da API, tempo de geração de 500 cobranças. Se algum número passar do orçamento, otimizar antes da Onda 4.

---

## 11. Riscos de implementação
| Risco | Mitigação |
|---|---|
| Contratos mudando no meio das ondas | só o líder altera contratos; mudanças comunicadas aos agentes afetados |
| APIs bancárias diferentes da documentação | adaptadores isolados, fixtures, "a validar em homologação" registrado |
| Merge conflitante entre agentes | donos de pasta, worktrees, merges frequentes pelo líder |
| Regressão de segurança em correções | `/security-review` e `differential-review` em todo diff |
| Estouro de recursos na VPS | orçamento §10.1 e medição §10.5 |

---

## Anexo B: ordem do primeiro dia do dono
1. Criar o repositório vazio no GitHub e abrir no VS Code.
2. Colocar na raiz: `CLAUDE.md`, `docs/PLANO-DE-NEGOCIO.md`, `docs/PRD.md`, `docs/PLANO-DE-IMPLEMENTACAO.md`.
3. Clonar o Fuse Aprova na pasta irmã (`../fuseaprova`).
4. Abrir o Claude Code e colar o conteúdo de `PROMPT-INICIAL.md`.
