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
| VPS compartilhada | impacto em outros projetos | containers sem root, `cap_drop ALL`, limites de memória/CPU/PIDs, só `127.0.0.1:3700`, limpeza só de `kondify-*` |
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

## 5. Rotação de chaves
- `CHAVE_MESTRA` tem `CHAVE_MESTRA_VERSAO`: cada valor cifrado guarda a versão; para rotacionar, a tarefa A2 implementa leitura com a versão antiga e regravação com a nova (procedimento a documentar aqui).
- `SESSION_SECRET`: trocar derruba todas as sessões (hash do token).
- Senhas do banco: trocar na URL do `.env` (hex) e rodar o deploy de novo (o `deploy.sh` faz `ALTER ROLE`).
