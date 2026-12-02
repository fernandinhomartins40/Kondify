# Estado atual do Kondify (ponto de partida para continuar)

Atualizado em 29/11/2026, fim da **Onda 0** (fundação, plano §5). Use este documento junto com `CLAUDE.md`/`AGENTS.md` e `docs/` para continuar a implementação no seu computador.

**Regra do repositório:** só existe a branch `main`. Trabalhe, faça commit e push direto nela. Cada push na `main` dispara o workflow de deploy na VPS (`.github/workflows/deploy.yml`).

---

## 1. Documentos do kit (fonte da verdade)

| Arquivo | O quê |
| --- | --- |
| `CLAUDE.md` / `AGENTS.md` | instruções do projeto para o Claude Code e o Codex (mesmo conteúdo) |
| `PROMPT-INICIAL.md` | prompt original do kit |
| `docs/PRD.md` | o que construir (regras, modelo de dados, API, critérios de aceite) |
| `docs/PLANO-DE-IMPLEMENTACAO.md` | como construir (stack, deploy, ondas, segurança, VPS) |
| `docs/PLANO-DE-NEGOCIO.md` | por quê e para quem |
| `docs/kit/kit-kondify.zip` | o kit original enviado, sem alteração |

Documentos criados na Onda 0: `docs/DECISOES.md` (D1–D19), `docs/ACEITE.md` (critérios do PRD §19 com a situação de cada um), `docs/DEPLOY.md` (passo a passo do dono), `docs/SEGURANCA.md` (ameaças, controles, matriz de testes), `docs/APP-MOBILE.md`, `docs/VPS.md` (protocolo de otimização da VPS).

## 2. Como rodar no seu computador

Requisitos: Node 22+, `corepack enable` (pnpm 10.28), Docker opcional.

```bash
git clone https://github.com/fernandinhomartins40/Kondify.git && cd Kondify
corepack enable
pnpm install
cp .env.example .env            # DATABASE_URL=pglite://./.pglite: Postgres em WebAssembly, sem Docker
pnpm db:seed                    # migra e cria 2 condomínios fictícios
pnpm dev                        # API em http://localhost:3000, PWA em http://localhost:5173
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter @kondify/e2e exec playwright install chromium && pnpm e2e
```

Testes num Postgres 16 real (como no CI): `TESTE_DATABASE_URL=postgres://usuario:senha@localhost:5432/postgres pnpm --filter @kondify/db test`.

Imagens Docker: `docker compose -f deploy/docker-compose.yml -f infra/docker-compose.build.yml build`.

## 3. O que já existe

| Parte | Situação |
| --- | --- |
| Monorepo (pnpm + Turborepo + TS estrito, ESM, `@kondify/source`) | pronto, espelhado do Fuse Aprova |
| `packages/shared` | domínio (`dominio.ts`), grupos de papéis (`papeis.ts`), dinheiro em centavos, datas em São Paulo, feriados (2026–2035 testados), CPF/CNPJ, **rateio pelo maior resto, encargos de atraso, segunda via e acordos** (`src/financeiro/`), **elegibilidade de voto e quórum** (`src/quorum/`) e **contratos Zod de todas as rotas do PRD §17** (`src/api/rotas.ts`: registro `ROTAS` com guarda em cada rota). 100% de linhas e funções cobertas |
| `packages/db` | schema completo do PRD §16 (`src/schema/tabelas.ts`), migrações `0000_inicial` e `0001_rls_imutabilidade` (papéis `kondify_aplicacao`/`kondify_plataforma`, RLS em toda tabela com `condominio_id`, lançamento e assinatura imutáveis, mês fechado), `comCondominio`/`comPlataforma` (`src/contexto.ts`), seed idempotente |
| `apps/api` | Fastify 5 só com a base: `GET /api/saude`, helmet, CSRF (`X-Requested-With: kondify`), logs com redação, erros em pt-BR. **Guardas, registrador de rotas e módulos ainda não existem** |
| `apps/worker` | agenda completa do PRD §13.4 (`src/agenda.ts`); só o backup (04:15) está implementado, os outros jobs registram "pendente" |
| `apps/web` | React 18 + Vite + PWA só com landing, `/entrar` (provisória) e 404; builds `web` e `app` com verificador de rotas proibidas |
| `apps/mobile` | Capacitor 8 com `br.com.kondify.app`, projetos Android/iOS e ícones provisórios |
| `e2e` | Playwright com teste de fumaça |
| `infra/`, `deploy/` | Dockerfiles (runtime sem devDependencies), compose com limites do plano §10.1, `deploy.sh`, `setup-host.sh`, nginx (interno e do host), backup cifrado com age, restore |
| `.github/` | workflow único (testes, segurança, build por digest com Trivy, deploy, rollback, verificação), workflows Android/iOS, `vps_known_hosts` (sem Dependabot, D20) |
| `.semgrep/` | regras próprias (SQL concatenado, LIKE com CPF, log de corpo, rota sem guarda, Math.random, parseFloat em dinheiro, SSRF, Date em SQL) |

Não existe ainda: `packages/bancos`, `scripts/`, as telas do PRD §5 e toda a lógica dos módulos (Ondas 1 e 2).

## 4. Convenções que o código já segue (mantenha)
- Contratos só em `packages/shared/src/api/*`; toda rota nova entra no `ROTAS` com guarda. O teste `contratos.test.ts` confere guardas, reautenticação em ações críticas e ausência de PATCH/DELETE em lançamentos.
- Toda migração nova: `pnpm db:generate` (nunca editar migração versionada) e, se criar tabela com `condominio_id`, terminar com `SELECT kondify_aplicar_rls();`. O teste `packages/db/test/banco.test.ts` falha se faltar RLS ou índice em FK.
- Acesso a dados de condomínio sempre por `comCondominio(db, { condominioId, usuarioId }, fn)`; rotas de plataforma por `comPlataforma`.
- Dinheiro em centavos (`number` inteiro, `bigint` no banco); datas de negócio com as funções de `packages/shared/src/datas.ts`; `dataSql(d)` em SQL cru.
- Antes de cada commit: `pnpm lint`, `pnpm typecheck`, `pnpm test` e revisão de segurança do próprio diff.

## 5. O que depende do dono (antes/depois do primeiro deploy)
1. Secret `DEPLOY_SSH_KEY` no GitHub (mesma chave de deploy do Fuse Aprova). Sem ela os jobs de host e deploy falham.
2. Preencher `/root/kondify/deploy/.env` na VPS: Asaas, `ASAAS_WEBHOOK_EMAIL`, preços, Velomail ou SMTP, `BACKUP_CHAVE_PUBLICA` (age).
3. DNS A de `kondify.com.br` e `www.kondify.com.br` para a VPS e rodar o workflow de novo.
4. Secrets `ANDROID_*` (keystore nova) e `APPSTORE_*`/`APPLE_TEAM_ID`.
5. Validação jurídica da assinatura eletrônica e da ata (D6).

Detalhes em `docs/DEPLOY.md`.

## 6. Pendências conhecidas da Onda 0
- Skills de segurança da Trail of Bits não instaladas (D17): instalar onde houver marketplace de plugins.
- Rulesets `p/*` do Semgrep, a cifra com age do backup e a imagem final do worker só serão exercitados no primeiro run do CI/deploy.
- Asaas e bancos estão só como contrato (D9): conferir a documentação oficial antes de codar.

## 7. Próximas tarefas (Ondas 1 e 2)

Prontas para colar numa nova tarefa (Claude Code ou Codex). Regras comuns: só a tarefa líder altera `packages/shared/src/api/*` e o schema base (se precisar mudar contrato, descreva); migração nova termina com `SELECT kondify_aplicar_rls();`; entregar com lint, tipos, testes e revisão de segurança verdes; commit direto na `main`.

**Onda 1 (em paralelo)**

- **A1 Regras:** (rateio, encargos, segunda via, acordos e quórum já existem em `src/financeiro/` e `src/quorum/`; falta só o que esses módulos não cobrirem, como correção monetária e desconto de pontualidade) implemente as regras financeiras puras em `packages/shared/src/{financeiro,quorum,feriados,documentos}` (só essas pastas e testes). PRD §7.2 (rateio por fração, igual e por tipo, maior resto e half-even), §7.3 (multa ≤ 2%, juros 1% a.m. pro rata die, correção manual, desconto, próximo dia útil), §7.4 (segunda via), §7.7 (acordos e quebra após 30 dias), §9.3 (quórum por fração e unidade, procurações, inadimplente, secreto). Pronto: 100% de linhas, teste de propriedade com 10 mil cenários (soma = total), fronteiras de mês e bissexto, casos de quórum de referência, nada de float.
- **A2 Acesso:** implemente acesso e segurança da API em `apps/api/src/{http,contexto.ts}` e `apps/api/src/servicos/{auth,sessao,totp,ratelimit,auditoria,arquivos,cripto}`, com as rotas de auth, `/me`, 2FA, push e `POST /arquivos`. PRD §3 (guardas, 2FA conforme D7, reautenticação, assinatura ativa), §13.1–§13.3, §14, plano §9.1: argon2id, sessão com hash (30 dias; 12 h para gestão), TOTP cifrado AES-256-GCM com versão de chave, rate limit em `tentativas_acesso`, magic bytes com X-Accel, auditoria anonimizável. Pronto: registrador que valida entrada e resposta e falha sem guarda; gerador do teste de isolamento por rota; testes de reautenticação, rate limit após reinício e respostas neutras; Postgres real também.
- **A3 Bancos:** crie `packages/bancos` com a interface `ProvedorBancario` (PRD §8.2) e os adaptadores do §8.3 (simulado, Sicredi, PJBank, CondoConta, Cora, Efí, CNAB 240/400 por banco) e o parser OFX (§8.5). Confira a documentação oficial atual de cada banco e registre a versão em `docs/DECISOES.md`; sem credencial, "a validar em homologação". Adaptadores puros, `undici` com timeout de 15 s, allowlist de hosts, mTLS onde exigido. Pronto: fixtures por banco com registro, consulta, cancelamento e webhook válido e inválido; CNAB conferido com layout; retorno baixando as cobranças certas.
- **A4 Web base:** em `apps/web/src/{ui,app,styles,nativo,offline}`: design system (tokens, componentes acessíveis, fontes no bundle), layouts por área (`/gestao`, `/m`, `/portaria`, `/p`, `/super`), guarda de papel, seletor de condomínio, cliente de API tipado por `ROTAS` (com `X-Condominio` e `X-Requested-With`), telas `/entrar`, `/recuperar`, `/convite/:token`, `/2fa/configurar`; build `app` como no Fuse Aprova. Pronto: testes de componentes e rotas, `build:app` passando no verificador, CSP sem inline.

**Onda 2 (em paralelo, depois da Onda 1)**

- **A5 Condomínio:** API `apps/api/src/{rotas,servicos}/condominio*` e telas `apps/web/src/gestao/{unidades,membros,configuracoes,transicao}`. PRD §6 (CNPJ, blocos, unidades e frações somando 1,000000, convites com token de 32 bytes, 7 dias, uso único), §6.3 (importação CSV/XLSX tudo ou nada, 5 MB, 20 mil linhas; registre a dependência em DECISOES), §5.2 (membros, configurações, transição, economia, acesso de suporte de 72 h, troca de síndico).
- **A6 Financeiro:** API `apps/api/src/{rotas,servicos}/financeiro*` e telas `apps/web/src/gestao/financeiro/*`, usando a A1. PRD §7 inteiro: cobranças, rateios, lançamentos imutáveis com estorno, contas a pagar com aprovação, acordos, inadimplência, conciliação OFX, fechamento, prestação de contas com PDF (pdf-lib), orçamento, plano de contas, consumo, garantidora, exportação ao contador, `/m/cobrancas` e `/m/transparencia`. Pronto: critérios "Financeiro" do PRD §19 e o ciclo completo com o `simulado`.
- **A7 Bancos (módulo):** API `apps/api/src/{rotas,servicos}/bancos*` e telas `apps/web/src/gestao/bancos`. PRD §8.4 e §8.6: conexões só do síndico com reautenticação, credencial cifrada e nunca devolvida; remessas e retornos CNAB; webhook `POST /webhooks/bancos/:provedor/:contaId` com corpo bruto, validação, idempotência e fila. Pronto: webhook duplicado não baixa duas vezes, valor divergente vira pendência, estorno de uma cobrança não altera outra, credencial ausente de respostas, logs e dump.
- **A8 Assembleia:** API `apps/api/src/{rotas,servicos}/{assembleias,assinatura}*` e telas de assembleia. PRD §9 inteiro: edital, sessão, presença, fala, chat, votação com troca, procurações, inadimplente, voto secreto (D12), SSE com LISTEN/NOTIFY (D4), ata em PDF com hash e manifesto, assinatura com código de 6 dígitos (D6), `/verificar/:codigo`. Pronto: quórum de referência, sigilo do voto, documento alterado não valida, SSE em menos de 2 s.
- **A9 Comunidade:** comunicados, reservas (taxa na próxima cobrança), ocorrências, multas, documentos, encomendas, visitantes com QR de uso único, livro da portaria, manutenção e contratos (PRD §10.1–§10.7), API e telas `/gestao/*`. Pronto: guardas e isolamento; testes de reserva e de notificação de encomenda.
- **A10 Cotações, IA e SaaS:** cotações e prestadores (PRD §10.8), IA com Fusai (PRD §11, só sugere, limite em `uso_ia`), assinatura do SaaS no Asaas (PRD §15; confira a documentação atual e ajuste `deploy/asaas-webhook.sh`), `/super` (PRD §5.6). Pronto: testes com Asaas e Fusai falsos, webhook sem duplicar, 402 após 15 dias.
- **A11 Worker:** em `apps/worker/src`: fila no Postgres (SKIP LOCKED, lease, backoff, 8 tentativas, dead-letter) e todos os jobs de `agenda.ts`, régua, retenção LGPD, alerta de backup > 26 h, notificações (e-mail, Web Push, WhatsApp opcional). Pronto: testes no PGlite e no Postgres real, sem duplicar na concorrência.
- **A12 Morador e portaria:** telas `apps/web/src/m/*` e `apps/web/src/portaria/*` (PRD §5.3, §5.4, §7.9, §18) sobre o cliente tipado da A4. Pronto: testes de tela, acessibilidade básica, nenhuma dívida de terceiros exibida, build `app` sem rotas proibidas.

**Depois:** Onda 3 (E2E de todos os fluxos do PRD §19, mobile, docs, medição de recursos em `docs/VPS.md`) e Onda 4 (banca de auditoria até zerar ALTO/CRÍTICO).

---

## 8. Atualização: Onda 1 concluída (29/11/2026)

Feita com agentes em paralelo (A2, A3, A4) e integrada pelo líder; 563 testes verdes, E2E verde, audit limpo.

| Tarefa | Situação | Onde |
| --- | --- | --- |
| A1 Regras | pronta: rateio pelo maior resto, encargos (multa, juros, correção, desconto, dia útil), segunda via, acordos, quórum | `packages/shared/src/{financeiro,quorum}` |
| A2 Acesso | pronta: argon2id, sessões, 2FA TOTP, reautenticação, rate limit persistente, auditoria, upload com magic bytes, registrador de TODAS as rotas com guardas (sem handler → 501) e teste de isolamento gerado para as 210 rotas de membro | `apps/api/src/{http,servicos,rotas}` |
| A3 Bancos | pronta com ressalvas: Sicredi, PJBank, Cora e Efí "a validar em homologação" (documentação inacessível no ambiente); CondoConta falha fechado; CNAB a conferir com arquivo-teste de cada banco | `packages/bancos` (D22–D26) |
| A4 Web base | pronta: design system, cliente tipado por `ROTAS`, sessão e seletor de condomínio, áreas por papel, telas de conta | `apps/web/src` (D30–D32) |

Pendências deixadas pelos agentes para a Onda 2: A11 processar jobs `email.enviar` e apagar o payload depois; A5 criar convites com `hashToken` e implementar o acesso de suporte na guarda; módulos com anexos registram `verificadoresArquivo`; A7 valida a assinatura do webhook bancário com `req.corpoBruto` e o nginx não deve registrar a query de `/api/webhooks/bancos/`; coluna `usuarios.totp_ultimo_passo` (hoje em `tentativas_acesso`); corrida no `CREATE ROLE` da migração 0001 quando vários testes migram ao mesmo tempo num cluster novo (rodar de novo passa).

**Próximo passo:** Onda 2 (A5 a A12), com os prompts da seção 7.

---

## 9. Atualização: preparação da Onda 2 (29/11/2026)

- Pontos de extensão criados para os módulos não colidirem:
  - API: um arquivo de handlers por módulo em `apps/api/src/rotas/{condominio,financeiro,bancos,assembleias,comunidade,cotacoes,ia,saas,super}.ts` (todos vazios, já ligados em `HANDLERS` no `app.ts`). Cada módulo preenche o seu objeto `handlersX` com chaves = nomes de rota de `ROTAS`.
  - Web: um arquivo de rotas por módulo em `apps/web/src/modulos/{condominio,financeiro,bancos,assembleias,comunidade,cotacoes,morador,portaria,prestador}.tsx` (devolvem `<Route>` com caminho relativo à área; o agregador `modulos/index.tsx` já está ligado em `app/rotas.tsx`).
  - Dependências já instaladas: `pdf-lib` (api e worker), `nodemailer` e `web-push` (worker).
- **A Onda 2 (A5 a A12) ainda não foi implementada.** Os 8 agentes lançados em paralelo pararam logo no início por limite de uso e o ambiente foi reiniciado; nenhum código deles ficou. Recomece pelos prompts da seção 7, cada tarefa editando só os próprios arquivos acima.
- **Depois desta nota, a A5 começou: ver a seção 10.**
- Divisão sugerida das telas: A5, A6, A7, A8, A9 e A10 fazem as telas da gestão (`/gestao/*`) do próprio módulo; A12 faz todas as telas de `/m/*` e `/portaria/*`; A6 implementa também os handlers `m*` (cobranças, transparência, unidade) e A9 os de encomendas, visitantes e livro da portaria.

---

## 10. Atualização: CI corrigido e início da A5

**CI** (os runs da `main` falhavam antes do build, então o deploy não rodava):
- E2E fixado em `ubuntu-24.04` (o Playwright 1.56.1 não suporta o Ubuntu 26.04 do `ubuntu-latest`).
- `.gitleaksignore` com 2 falsos positivos conferidos, pelo fingerprint exato.
- Sair da conta: a tela logada é desmontada antes de limpar o cache (`flushSync` + `useTransitions={false}`).
- Teste de conversão de dinheiro em `packages/bancos`: mesmos valores, com um `expect` só (estourava 5 s).

**Contratos:** no Zod 4, `.partial()` preenche os `.default()` ausentes. Seis rotas PATCH sobrescreveriam dados. Em PATCH derivado de um schema com padrões, use `semPadroes(Schema).partial()`; `contratos.test.ts` confere todas as rotas PATCH.

**A5 Condomínio:**

| Etapa | Situação |
| --- | --- |
| 1. API de blocos, unidades, frações, veículos e pets | pronta (`apps/api/src/rotas/condominio.ts`, `apps/api/test/condominio.test.ts`) |
| 2. Membros, convites, troca de síndico e acesso de suporte | a fazer |
| 3. Condomínio, painel, transição, economia e auditoria | a fazer |
| 4. Importação CSV/XLSX | a fazer |
| 5. Telas da gestão | a fazer |

A6 a A12 não foram iniciadas.

**Para os próximos módulos:** a FK do Postgres não passa pelo RLS. Todo id recebido precisa ser buscado na transação do condomínio antes de gravar (`exigirUnidade` em `servicos/unidades.ts`). Para 23505 e 23503, use `comErroDoBanco` (`http/erros.ts`). Ao implementar uma rota, troque os testes que esperavam 501 dela.

---

## 11. Atualização: A5, A6 e A11 integradas

Feitas por 3 agentes em worktrees e juntadas na `main`. Também foram removidos 67 arquivos `.whl` (87 MB) commitados por engano na A3; eles continuam no histórico. Decisões: D33 a D36.

| Tarefa | Situação |
| --- | --- |
| A5 Condomínio | API e telas prontas. Escolher a ata, a convenção e o regimento depende de `documentosListar` (A9) |
| A6 Financeiro | API e telas da gestão prontas, além das rotas `mCobranca*`, `mTransparencia` e `mUnidade` (`mInicio` em 501). Registro em banco real depende da A7 |
| A11 Worker | fila, e-mail (Velomail ou SMTP), Web Push, WhatsApp opcional e agenda prontos. Devolvem "pendente": `gerar-cobrancas`, `consultar-cobrancas` e `assinaturas-saas` |
| A7, A8, A9, A10 e A12 | não iniciadas |

**Para os próximos módulos**
- **Líder:** mover ou exportar `gerarCobrancasMensais` e `quebrarAcordos` (`apps/api/src/servicos/financeiroCobrancas.ts`) para o worker poder usá-las, porque ele não importa `apps/api`.
- **A7:** usar `baixarCobranca()`; trocar `registrarNoBanco` e `exigirBancoAlteravel` (`financeiroBanco.ts`); tratar cobranças importadas sem `provedor`; corrigir `lerOfx` em `packages/bancos` (profundidade das tags e comentários sem fechamento).
- **A8:** ao votar, travar o item e conferir se está aberto e no prazo; gravar `votos.peso` como 1 no voto por unidade; tratar itens com opções personalizadas, que o worker não encerra.
- **A9:** implementar `documentosListar` e `documentoBaixar` (os PDFs de prestação e nada consta já são gerados).
- **A10:** criar a conta do síndico novo (não existe rota de cadastro, então ele não chega a `/novo-condominio`); definir o prazo do piloto (`piloto_ate` nasce nulo); abrir no `/super` um condomínio com acesso de suporte; ao reprocessar um job, zerar `tentativas`, manter o payload e `envioIniciado` e recusar payload vazio.
- **A12:** criar `mInicio` (API) e o listener `push` no service worker (`{ titulo, corpo, url, tag }`); testar os downloads no app nativo.
- **Notificações:** os módulos enfileiram `notificacao.enviar` (tipo `Notificacao` em `apps/worker/src/notificacoes.ts`) com `condominio_id` e `chave_unica`.

**Pendências para o líder**
- **Segurança e privacidade:** `condominioObter` mostra configurações financeiras ao porteiro; o link manual de convite permite criar conta com o e-mail de outra pessoa; `meExcluir` não limpa `notificacoes`; `importacaoPreview` não tem limite de requisições.
- **Contrato:** e-mail em `authConviteAceitar` (hoje, convite sem e-mail responde 400); descrição de `membroRevogar` (não encerra sessões); `planoContaId` em `ResolverPendenciaEntrada`; valores por tipo de unidade; várias unidades em `mUnidade`; anexo no pagamento; paginação em consumo e conciliação; modelos de mensagem; modelo de importação em XLSX.
- **Schema:** índice mensal de correção (hoje, correção zero mesmo se ligada), dados do pagamento na pendência e QR do Pix.
- **Outros:** o e-mail do convite entra na fila antes do commit; o painel e o balancete precisam tratar do mesmo jeito os "Saldos iniciais" e os estornos (A5 e A6 foram testadas separadamente); conferir o contrato da Evolution API antes de ligar o WhatsApp.
- **Sem teste nesta etapa:** E2E, Semgrep, imagens Docker e envio real. No Postgres real, só a A6 foi testada.

---

## 12. Atualização: A7, A8 e A9 integradas, e site no ar

**Produção:** https://www.kondify.com.br, com HTTPS, na porta local 3800. O primeiro deploy foi o `e1b53bc`. Faltam no `.env` da VPS: `BACKUP_CHAVE_PUBLICA` (**sem ela, o backup fica sem cifra: não cadastre dados reais**), Velomail ou SMTP, `ASAAS_API_KEY` e os preços.

| Tarefa | Situação |
| --- | --- |
| A7 Bancos | prontos: conexões, boletos, webhooks, retorno CNAB, remessa automática e telas. `remessaCriar` em 501; webhook da Efí pendente. **Nenhum adaptador foi homologado** |
| A8 Assembleia | pronta, menos o voto secreto (501, D40) e a assinatura de procuração pela tela (contrato) |
| A9 Comunidade | API e telas da gestão prontas. Defesa de multa com anexos responde 400 (falta schema) |
| Worker | `gerar-cobrancas` e `consultar-cobrancas` ligados. `assinaturas-saas` depende da A10 |
| A10 e A12 | não iniciadas nesta atualização |

**Verificação:** os testes rodaram no PGlite e, para api, db e worker, também num Postgres 16 real. Continuam sem teste: bancos reais, envio real de e-mail e push, SSE pelo nginx, e login e download em produção.

**Validação jurídica obrigatória antes de usar com clientes** (além da D6)
- **Voto:** quórum personalizado baixo pode aprovar mesmo com mais "não" que "sim"; regra de maioria nas opções personalizadas; inadimplentes na base do quórum e na presença; coproprietários e procurador trocando votos; gestão ou inadimplente como procurador; falta de segunda convocação; voto sem presença.
- **Edital:** contagem dos 10 dias; unidades sem proprietário com conta; **quem desligou os avisos pode não receber a convocação** (falta envio obrigatório); falta o registro de leitura (PRD §9.2); bloqueio do encerramento antecipado.
- **Ata e assinatura:** dados públicos na ata; quem saiu do condomínio ainda pode assinar; CPF opcional; a API aceita 1 signatário (a tela exige 2).
- **LGPD:** nome, e-mail e IP nas evidências imutáveis, mesmo após excluir a conta; a verificação de uma procuração revogada continua válida.

**Para a A10:** "Pedir cotação" abre `/gestao/cotacoes?manutencao=<id>`, que deve virar `itemManutencaoId`. Valem também as pendências da A10 na seção 11.

**Para a A12**
- No `mInicio`, use `comunicadosVisiveis()` (`servicos/comunidadeLeitura.ts`): comunicado agendado tem `publicado_em` no futuro. Valem também as pendências da A12 na seção 11.
- Não chame `visitanteEntrada` depois de `visitanteValidar`.
- Na ocupação dos vizinhos, a reserva vem com rótulo "Ocupado", `unidadeId` de zeros e taxa 0.
- Na assembleia, use `useEventos` e `Assinar`: `EventSource` não envia `X-Condominio`. No app nativo, a tela consulta a cada 5 s e não mostra o chat.

**Pendências para o líder**
- **Contrato:**
  - Assembleia: `documentoId` e `hashSha256` em `ProcuracaoResposta`; `anexos` em `AssembleiaResposta` e um verificador de arquivo (**hoje o morador não baixa os anexos do edital**); `quorumPersonalizadoPontosBase` em `ItemPautaResposta`; limpar prazo e link no PATCH; GET e moderação do chat; hash da versão com manifesto em `VerificacaoResposta`; papel na mesa.
  - Comunidade: `unidadeId` anulável e motivo em `ReservaResposta`; foto em `EncomendaResposta`; público-alvo em `ComunicadoResposta`; rótulo da unidade na multa; `alertaDiasAntes` no contrato; `ativo`, observação e histórico na manutenção.
  - Bancos: `emAndamento` e `testadoEm` nulo em `conexaoTestar`; campos por provedor; resolução de registro sem resposta; cancelamento de boleto externo.
- **Schema:** regras e pesos de voto congelados por assembleia; trigger em `votos`; procuração ativa única por unidade; outorgante sem conta; `multas.defesa_anexos`; vínculo de documento com unidade; constraint de exclusão nas reservas; `cobrancas.id_externo`; tipos próprios de pendência; `remessas_cnab.criado_por` opcional.
- **Regras:** impedir mudança de frações e de regras de voto com item aberto (A5); recusar `versaoDe` de documento em assinatura; mover a apuração de opções personalizadas para `shared/quorum`; a troca de síndico só aceita a ata original, mas a tela mostra também a versão com manifesto.
- **Bancos:** webhook da Efí (a API recusa formulário com 415); `remessaCriar` (a API não lê CPF); upload de `.ret`, `.rem` e `.txt`; fila dos bancos separada da de e-mails; aviso quando a baixa CNAB for recusada.
- **Arquivos:** remover documento ou comunicado mantém o arquivo no disco, e ele volta à regra geral de acesso. Falta uma regra de retenção.

---

## 13. Atualização: A10 e A12, nova landing e identidade em todo o sistema

Todas as tarefas da Onda 2 (A5 a A12) foram integradas. Ficaram as pendências abaixo e as das seções 11 e 12 que não foram resolvidas. Decisões: D43 a D47.

| Parte | Situação |
| --- | --- |
| Landing | feita pelo Codex, revisada e corrigida depois de aberta no navegador (D43, D44) |
| Identidade | petróleo e dourado nas telas, nos e-mails, na PWA e nos ícones do site e dos apps |
| A10 | prontos: cadastro, assinatura, /super, cotações, área do prestador e API da IA. `iaLerDocumento` em 501 |
| A12 | prontas: telas do morador e da portaria, push e arquivos no app. **Sem teste em aparelho** |

**Resolvido das seções 11 e 12:** conta do síndico novo, `assinaturas-saas`, `mInicio`, push no service worker, configurações financeiras visíveis ao porteiro e ao morador, e "Pedir cotação" com `itemManutencaoId`.

**Depende do dono**
- `BACKUP_CHAVE_PUBLICA` (**sem ela, o backup fica sem cifra: não cadastre dados reais**).
- `ASAAS_API_KEY`, `ASAAS_BASE_URL` de produção, preços e webhook (`deploy/asaas-webhook.sh`).
- **Prazo do piloto:** o PRD não define. Sem ele, `piloto_ate` fica nulo, e não há cobrança nem prazo até o superadmin definir.
- Validação jurídica (seção 12) e homologação dos bancos e do Asaas.

**E-mail configurado em 30/11/2026:** `kondify.com.br` verificado no Velomail (MX e SPF em `uz-mail`, DKIM em `default._domainkey` e DMARC `p=none`, no DNS da Hostinger). A chave `kondify-producao` só envia e-mails e fica no `.env` da VPS. O Velomail aceitou um teste enviado pelo worker de produção. O DMARC pode ficar mais rígido depois de 7 a 14 dias de acompanhamento.

**Pendências novas**
- **Apps (antes de publicar):** não foi achada chamada a `SplashScreen.hide()` com `launchAutoHide: false` (o app pode travar na abertura); falta `NSCameraUsageDescription` no iOS (tirar foto pode fechar o app); faltam leitor de QR e permissão de câmera.
- **Schema:** `usuarios.email_confirmado_em` (migrar os tokens 9999 já usados e trocar `emailConfirmado()`), `prestadores.documento` anulável, `cotacoes.aprovacoes_necessarias` e texto dos documentos para a IA.
- **Contrato:** resposta reduzida de `condominioObter` (D47); `assinaturaCancelar`; faturas no /super; `condominioId` em `SuperAcessoSuporteResposta`; `cotacaoReprovar`; `planoContaId` e `vencimento` em `cotacaoContratar`; arquivos e contrato do prestador; **aceite dos termos em `pCadastro` (hoje sem registro)**; várias unidades em `mUnidade`; `meuVoto` por unidade; ids na procuração; código curto de visitante; chave de idempotência nos cadastros.
- **Telas:** IA na gestão; avaliação do prestador; novos códigos de recuperação do 2FA; perfil para quem não é morador (o porteiro não consegue ligar o push). Nas telas do assistente, a fonte vem no texto, e `citacoes` fica vazia.
- **Regras:** preço na virada do mês (PRD §15, a conferir no Asaas); retenção de eventos do Asaas não processados; trocar a senha não remove o push dos outros aparelhos; para gestores, parte das telas de `/m` filtra só na tela.
- **Testes:** aparelhos reais, leitor de tela, E2E dos fluxos do PRD §19 (hoje só há testes básicos), Asaas e Fusai em sandbox. `agenda.test.ts` do worker precisa do Git Bash antes do `bash.exe` do Windows no PATH.

**Próximo:** pendências, Onda 3 (E2E, apps e medição na VPS) e Onda 4 (auditoria).

---

## 14. Atualização: e-mails e painel do dono (A13 e A14, 01/12/2026)

- **E-mails:** 30 modelos de conta e condomínio e 20 da plataforma, com a logo e as cores (D49, D50), gravados na transação da ação e testados do link do e-mail até o fim (cadastro, recuperação, convites, código de assinatura), também no navegador.
- **Painel /super:** visão geral, clientes, assinaturas, pagamentos, usuários, planos e preços, comunicação, Asaas, saúde, jobs, suporte, auditoria e administradores. Primeiro acesso do dono: DEPLOY.md §1.6.1.
- **Asaas:** a chave vem da secret `ASAAS_API_KEY` (D48). **Nada foi testado no sandbox ainda.** Mudar o preço de uma assinatura é manual no Asaas (D50).
- **Sem teste próprio:** avisos de prestação de contas, acordo e proposta de cotação. A baixa por retorno CNAB não avisa o morador. Quem é só da gestão não tem tela de preferências de aviso.

## 15. Atualização: ambiente de demonstração (01/12/2026)
- Os condomínios Vila Serena (96 unidades, completo) e Solar dos Ipês (20 unidades), ambos "(DEMO)", têm mais de 150 contas de teste e 6 meses de histórico. Contas, senha, cenários e roteiro: **docs/TESTES.md**. Decisão: D51.
- Comando na VPS: `docker compose --profile ferramentas run --rm migrate node node_modules/@kondify/db/dist/cli/demo.js`.

## 16. Atualização: pendências das seções 11 a 14 (02/12/2026)
Decisões: D52 a D55. Migração nova: `0003_convite_envio_defesa_anexos` (`convites.envio` e `multas.defesa_anexos`).

**Fechadas:** link manual de convite (a senha da conta nova só sai pelo e-mail do convite); `meExcluir` apaga `notificacoes`; limite de requisições em `importacaoPreview`; aceite dos termos no cadastro do prestador; anexos do edital para o morador; defesa de multa com anexos; perfil, avisos e push para gestão e portaria; novos códigos de recuperação do 2FA pela tela; rótulos do /super; aviso ao morador na baixa por retorno CNAB; testes dos avisos de prestação de contas, acordo e proposta; `remessaCriar` (põe o pedido na fila do worker).

**Já estavam resolvidas:** o e-mail do convite entra na fila na mesma transação (D50); configurações financeiras para o porteiro (D47).

**Continuam abertas:** `iaLerDocumento` em 501 (D54); voto secreto (D40) e os itens de validação jurídica da seção 12; as demais pendências de contrato, schema e testes das seções 11 a 14 que não estão na lista acima.

## 17. Atualização: Onda 3 e Onda 4 concluídas (02/12/2026)
- **Onda 3:** apps (splash, câmera, leitor de QR; Android e iOS verdes no CI, D56), aceite reescrito com evidência (docs/ACEITE.md) e E2E dos fluxos principais (ciclo financeiro, SSE da assembleia, morador sem dívida alheia, PWA). Pendências antigas fechadas (D52 a D55); `remessaCriar` implementada. `iaLerDocumento` continua em 501 (D54).
- **Onda 4 (banca):** nenhum CRÍTICO. Corrigidos: cota de uploads e limpeza de arquivos soltos, limites da demonstração, arquivo restrito não vira público, 2FA com reautenticação, `/me` na sessão parcial (D57 a D61); desconto e segunda via no boleto, regras de atraso gravadas na cobrança, régua, cancelamento, conselheiros elegíveis, meses fechados em ordem, correção monetária recusada, quórum personalizado (D62, D63); saúde do worker no deploy, sem prune da imagem anterior, semanal só do backup diário. Restauração do backup testada (docs/VPS.md).
- **Medição na VPS:** Kondify ~163 MiB de RAM de ~1 GB orçado, CPU perto de 0, banco 16 MB. A máquina inteira está sem swap e com limites somando ~14 GB em 7,8 GB (outros projetos); disco a 79%.
- **Depende do dono:** `BACKUP_CHAVE_PUBLICA` e cópia do backup fora da VPS; monitor externo de disponibilidade; chave sandbox do Asaas; preços e dias de teste; validação jurídica (quórum de instalação, D63); homologação dos bancos; secrets de assinatura das lojas; teste em aparelho real (docs/APP-MOBILE.md).
- **Outros projetos da VPS (não mexidos):** o `certbot renew` do sistema falha por certificados vencidos de outros sites (o do makucho vence por volta de 12/12/2026).
