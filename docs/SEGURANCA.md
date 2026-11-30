# Segurança do Kondify

Referência: OWASP ASVS 5.0 nível 2 e OWASP Top 10 2025 (plano §9). Este documento nasce na Onda 0 com o modelo de ameaças, os controles já presentes e a matriz requisito → teste; cada tarefa acrescenta as linhas do seu módulo.

## 1. Modelo de ameaças (resumo)

| Ativo | Ameaça | Controle |
| --- | --- | --- |
| Dados de um condomínio | IDOR / vazamento entre condomínios | guarda `membro` + repositório com `condominioId` + **RLS** (`kondify_aplicacao`, `SET LOCAL app.condominio_id`) |
| Conta de gestão | roubo de senha | argon2id, 2FA obrigatório para gestão (D7), reautenticação em ações críticas, rate limit persistente |
| Credenciais bancárias | vazamento por log, resposta, dump | AES-256-GCM com versão de chave, redação de logs, contrato de resposta sem segredo, backup cifrado |
| Dinheiro | baixa falsa, valor divergente | webhook verificado (tempo constante, corpo bruto), idempotência `(provedor, id_evento)`, conferência de valor (R1-04) |
| Lançamentos | adulteração | imutáveis (trigger + REVOKE), estorno auditado |
| Votos | quebra de sigilo | `votos_secretos` sem identidade nem horário (D12) |
| Servidor | SSRF, upload malicioso | allowlist de hosts por integração, push só de origens conhecidas (R1-06), magic bytes, X-Accel |
| VPS compartilhada | impacto em outros projetos | containers sem root, `cap_drop ALL`, limites de memória/CPU/PIDs, só `127.0.0.1:3800`, limpeza só de `kondify-*` |
| Segredos | commit acidental | `.env`/`postgres.env` fora do git, gitleaks no CI |

## 2. Controles já presentes (Onda 0)

| Controle (plano §9.1) | Onde |
| --- | --- |
| 1. Guarda declarada em toda rota | `packages/shared/src/api/rotas.ts` (`Guarda`); teste `contratos.test.ts`; regra Semgrep `kondify-rota-sem-guarda` |
| 2. RLS | `packages/db/drizzle/0001_rls_imutabilidade.sql`; `packages/db/src/contexto.ts`; testes em `packages/db/test/banco.test.ts` |
| 3. SQL só parametrizado | Drizzle/`sql` template; regra Semgrep `kondify-sql-raw-concatenado` |
| 10. Logs com redação | `apps/api/src/app.ts` (`CAMINHOS_REDACAO`) |
| 11. Cabeçalhos | `infra/nginx/seguranca.conf` (CSP `default-src 'self'`, HSTS etc.) e `@fastify/helmet` |
| 12. CSRF | hook em `apps/api/src/app.ts`: mutação exige `X-Requested-With: kondify` (webhooks isentos) + cookie `SameSite=Lax` (A2) |
| 14. Segredos | `.env` 600 na VPS, gerados pelo `deploy.sh`; nunca na imagem (dockerignore) nem no bundle |
| 15. Containers | `deploy/docker-compose.yml` |
| Dinheiro em centavos | `packages/shared/src/dinheiro.ts`; regra Semgrep `kondify-parsefloat-dinheiro` |
| Date em SQL cru (A-02) | `dataSql` em `packages/db/src/contexto.ts`; regra `kondify-date-em-sql` |

Pendentes por tarefa: sessões/2FA/rate limit/cifra/uploads (A2), webhooks e conferência de valor (A6/A7), IA com contexto delimitado (A10), anonimização com limpeza da auditoria (A2/A5).

## 3. Gates do CI (plano §9.2)

Job `seguranca` em `.github/workflows/deploy.yml`: gitleaks (`.gitleaks.toml`), `pnpm audit --prod --audit-level high`, Semgrep (`p/typescript`, `p/nodejs`, `p/owasp-top-ten`, `p/secrets` + `.semgrep/`), Trivy `config` em `infra/` e `deploy/`. No build, Trivy `image` em cada imagem publicada (HIGH/CRITICAL corrigíveis barram o deploy). Sem Dependabot (D20): o audit roda em todo push.

### Exceções do `pnpm audit`
Nenhuma (audit de produção limpo em 29/11/2026, DECISOES D16).

## 4. Matriz requisito → teste (Onda 0)

| Requisito | Teste |
| --- | --- |
| Toda rota tem guarda; rota de membro declara papéis | `packages/shared/src/api/contratos.test.ts` › "registro de rotas" |
| Lançamento sem edição/exclusão na API | idem › "lançamento financeiro não tem edição nem exclusão" |
| Ações críticas com reautenticação; credencial só síndico | idem |
| Morador/porteiro fora do financeiro | idem › "morador e porteiro nunca acessam rotas do financeiro" |
| Push só de origens conhecidas (R1-06) | idem › "push só aceita serviços conhecidos" |
| Multa ≤ 2% | idem › "multa nunca passa de 2%" |
| RLS isola leitura e escrita; sem contexto não vê nada | `packages/db/test/banco.test.ts` › "RLS por condomínio" |
| Aplicação não lê segredos de usuários nem sessões | idem › "a aplicação não lê segredos de usuários" |
| Índice em toda FK (R5-13) | idem › "índices" |
| Lançamento imutável e mês fechado no banco | idem › "lançamento imutável e mês fechado" |
| Logs ocultam segredos; produção exige segredos fortes; CSRF | `apps/api/test/saude.test.ts` |
| Bundle do app sem rotas proibidas | `apps/web/scripts/verificar-bundle-app.mjs` (no `build:app` e no CI) |
| Isolamento: TODA rota de membro com `X-Condominio` alheio → 403 (gerado de `rotasDeCondominio()`); recurso de outro condomínio pelo id → 404 (RLS) | `apps/api/test/isolamento.test.ts` (PGlite e Postgres real) |
| 2FA obrigatório para gestão em toda rota de condomínio (D7); sessão parcial até o TOTP; superadmin com 2FA | `apps/api/test/acesso.test.ts` › "2FA" |
| Reautenticação (senha + TOTP) vale 10 min nas ações críticas | idem › "reautenticação (10 min)" |
| Rate limit persistente após recriar o app; bloqueio da conta após 5 falhas, progressivo; TOTP 5 erros → 15 min | idem › "login (R1-08)" e "2FA" |
| Login, recuperação e convite não revelam e-mail/CPF (R1-08) | idem › "login", "recuperação de senha", "convite" |
| Sessão: cookie httpOnly/Secure/SameSite=Lax, só hash no banco, 12 h sem uso para gestão, 30 dias, revogação | idem › "login" e "sair" |
| Assinatura vencida há mais de 15 dias → 402 nas mutações | idem › "assinatura do SaaS vencida" |
| CSRF: mutação sem `X-Requested-With` recusada | idem › "CSRF"; `apps/api/test/saude.test.ts` |
| Convite não troca a senha de conta existente; token de uso único com hash | idem › "convite" |
| Upload por magic bytes, limites por tipo, nome aleatório, download autorizado com X-Accel (R1-12) | `apps/api/test/conta.test.ts` › "arquivos"; `apps/api/test/servicos.test.ts` › "magic bytes" |
| Exclusão de conta anonimiza perfil e auditoria (R1-09); exportação sem segredos | `apps/api/test/conta.test.ts` › "LGPD" |
| Senhas, tokens e códigos fora das respostas e dos logs | idem › "logs sem segredos", "GET /me"; `acesso.test.ts` › "login" |
| Resposta validada pelo contrato (campo extra removido); rota sem handler → 501 depois das guardas | `apps/api/test/conta.test.ts` › "registrador" |
| TOTP (vetores RFC 4226/6238), AES-256-GCM com versão e AAD, rotação de chave, argon2id, senhas comuns | `apps/api/test/servicos.test.ts` |

## 5. Rotação de chaves
- `CHAVE_MESTRA` tem `CHAVE_MESTRA_VERSAO`: cada valor cifrado guarda a versão (`v<versão>.<nonce>.<tag>.<dados>`). Para rotacionar: copie a chave atual para `CHAVE_MESTRA_ANTERIOR` (e a versão para `CHAVE_MESTRA_ANTERIOR_VERSAO`), gere uma nova `CHAVE_MESTRA` (`openssl rand -hex 32`) com versão +1 e recrie api e worker. A anterior só decifra; um job de recifragem (tarefa futura) regrava os valores com a versão nova e então a anterior pode ser apagada.
- `SESSION_SECRET`: trocar derruba todas as sessões (hash do token).
- Senhas do banco: trocar na URL do `.env` (hex) e rodar o deploy de novo (o `deploy.sh` faz `ALTER ROLE`).
