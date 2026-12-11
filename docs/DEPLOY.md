# Deploy do Kondify (GitHub Actions → VPS)

O deploy é **só pelo GitHub Actions** (push na `main` ou "Run workflow"); não rode `deploy.sh` à mão. Mesma VPS, mesmo modelo e mesmos scripts do Fuse Aprova, com prefixo `kondify` e porta `127.0.0.1:3800` (DECISOES D33).

## Visão geral

```
push na main
  ├─ Migrações imutáveis ─┐
  ├─ Lint, tipos e testes ├─> build api | worker | web (GHCR por digest + Trivy) ─┐
  ├─ Segurança ───────────┘   nginx do host e HTTPS (em paralelo) ──────────────────┼─> Deploy na VPS ─> Verificação pública
  └─ E2E (Playwright) ──────────────────────────────────────────────────────────────┘
```

- **Imagens** são construídas no GitHub e publicadas em `ghcr.io/fernandinhomartins40/kondify-{api,worker,web}`; a VPS só faz pull **por digest**.
- **Deploy** (`deploy/deploy.sh` na VPS): trava, pré-testa as imagens, cria/completa `.env` e `postgres.env`, sobe o postgres, **faz backup**, migra com o usuário dono, garante os usuários do banco (`kondify_api`, `kondify_backup`), troca api/worker/nginx e espera `/api/saude`. Se a saúde falhar, **volta sozinho** para as imagens anteriores.
- **Rollback manual:** "Run workflow" → `acao=rollback` e o SHA completo do commit para onde voltar (sem testes, sem build, sem migração).
- **Nada** mexe em containers, imagens, volumes, portas (3500, 3600, 3700) ou sites do nginx de outros projetos da VPS.

Arquivos na VPS:

| Caminho | O quê |
| --- | --- |
| `/root/kondify/deploy/` | pacote enviado pelo workflow (`deploy/` + `infra/backup` em `backup/`) |
| `/root/kondify/deploy/.env` | segredos da api e do worker (600; o rsync nunca envia nem apaga) |
| `/root/kondify/deploy/postgres.env` | só `POSTGRES_*` e a URL do dono (600; separado para não recriar o postgres a cada deploy) |
| `/root/kondify/deploy/worker.env` | só `DATABASE_URL_BACKUP` (usuário de backup), lido só pelo worker |
| `/root/kondify/arquivos/` | uploads (dono 1000, grupo 101 do nginx, 2750) |
| `/root/kondify/backups/` | `diario/`, `semanal/`, `arquivos/`, `ULTIMO_BACKUP` |
| `/root/kondify/estado/historico.log` | histórico de deploys |

---

## 1. O que o dono faz (uma vez só, nesta ordem)

### 1.1 Secret `DEPLOY_SSH_KEY`
Em **Settings → Secrets and variables → Actions → New repository secret**, crie `DEPLOY_SSH_KEY` com a **mesma chave privada de deploy do Fuse Aprova** (a pública já está no `authorized_keys` do root da VPS). A chave de host da VPS já está fixada em `.github/vps_known_hosts` (cópia exata do Fuse Aprova).

Variáveis opcionais do repositório (não são segredo, vão para o bundle): `VITE_SUPORTE_WHATSAPP`, `VITE_SUPORTE_EMAIL`.

### 1.2 Primeiro push na `main`
O merge deste PR dispara o workflow. Ele instala o que faltar no host (docker, nginx, certbot, rsync, age), cria `/root/kondify`, gera os segredos no `.env`/`postgres.env` e sobe a stack em `127.0.0.1:3800`. Antes do DNS apontar, a verificação pública só **avisa** (o deploy em si funciona).

### 1.3 Preencher o `.env` da VPS
O log do job "Deploy na VPS" lista o que falta. Na VPS:

```bash
nano /root/kondify/deploy/.env
#   (ASAAS_API_KEY vem da secret do GitHub: ver 1.6)
#   PRECO_BASE_CENTAVOS=... e PRECO_POR_UNIDADE_CENTAVOS=...
#   VELOMAIL_API_KEY=... (ou SMTP_HOST/SMTP_USER/SMTP_PASS) e SMTP_FROM
#   BACKUP_CHAVE_PUBLICA=age1...        (ver 1.4)
#   FUSAI_* e EVOLUTION_* (opcionais)
cd /root/kondify/deploy && docker compose up -d --force-recreate api worker
```

### 1.4 Chave do backup cifrado (age)
Na **sua máquina** (nunca na VPS): `age-keygen -o kondify-backup.txt`. Guarde esse arquivo em lugar seguro (é a chave privada). Copie a linha `public key: age1...` para `BACKUP_CHAVE_PUBLICA` no `.env` da VPS. Sem ela o backup sai sem cifra (D15).

### 1.5 DNS
Crie registros **A** de `kondify.com.br` e `www.kondify.com.br` para o IP da VPS (o mesmo do Fuse Aprova). Depois rode o workflow de novo (Actions → Kondify → Run workflow → `deploy`) ou faça um push: o job "nginx do host e HTTPS" emite o certificado e passa a fazer o 301 do apex.

### 1.6 Webhook do Asaas
No GitHub, abra **Settings → Secrets and variables → Actions → `ASAAS_API_KEY` → Update** e cole só a chave, sem aspas. Depois, rode o workflow com `deploy` (DECISOES D48). O deploy:
- grava a chave no `.env` da VPS;
- escolhe o ambiente pelo início dela: `$aact_prod_` (produção) ou `$aact_hmlg_` (sandbox);
- cria ou atualiza só o webhook do Kondify.

Para repetir só o webhook: `bash /root/kondify/deploy/asaas-webhook.sh`.

Não troque de sandbox para produção (ou o contrário) com assinaturas já criadas: os códigos delas só existem no ambiente de origem.

### 1.6.1 Primeiro superadmin (o dono)
O repositório é público: nenhum e-mail fica no código. Primeiro crie a conta pelo site (**Criar conta**), abra o link do e-mail e crie a senha (isso confirma o e-mail). Depois, na VPS:

```bash
cd /root/kondify/deploy
docker compose --profile ferramentas run --rm migrate \
  node node_modules/@kondify/db/dist/cli/superadmin.js promover seu-email@exemplo.com.br
# Conferir:
docker compose --profile ferramentas run --rm migrate \
  node node_modules/@kondify/db/dist/cli/superadmin.js listar
```

- Exige conta ativa, com senha e com o e-mail confirmado. Nunca cria conta nem senha.
- Repetir não muda nada. A promoção fica na auditoria (`super.superadmin_promovido`) e encerra as sessões abertas da conta.
- Entre de novo no site e ative o 2FA em **Minha conta**: o painel `/super` só abre com ele.
- Os outros superadmins são adicionados e removidos pelo painel (**Administradores**, com reautenticação). O último nunca pode ser removido.
- O comando usa só o que existe na imagem da API (`dist` e dependências de produção) e o `DATABASE_URL_MIGRACAO` do `postgres.env`.

### 1.7 Apps (Android e iOS)
Ver `docs/APP-MOBILE.md`: secrets `ANDROID_*` (keystore **nova** para este app) e `APPSTORE_*`/`APPLE_TEAM_ID` (pode ser a mesma chave de API e o mesmo time do Fuse Aprova); workflows "App Android" e "App iOS" manuais.

---

## 2. Operação

```bash
cd /root/kondify/deploy
docker compose ps
docker compose logs --tail=100 api
docker stats --no-stream $(docker compose ps -q)     # memória dentro do orçamento (plano §10.1)
tail -n 20 /root/kondify/estado/historico.log
```

**Certificado HTTPS:** o workflow "Certificado HTTPS" confere a validade todo dia às 08:17 (de fora,
sem entrar na VPS) e falha abaixo de 14 dias, avisando por e-mail do GitHub. O certbot renova com 30
dias de folga, no deploy e pelo timer do sistema; se o aviso chegar, confira na VPS
`systemctl list-timers | grep certbot` e `certbot renew --cert-name kondify.com.br --dry-run`.
À mão: `bash deploy/checar-certificado.sh www.kondify.com.br kondify.com.br`.

## 3. Backups

- **Automático:** worker às 04:15 (fora do horário do Fuse Aprova, 03:30), `pg_dump` + tar dos uploads, cifrado com age, 14 diários e 8 semanais. Também antes de toda migração.
- **Manual:** `bash /root/kondify/deploy/backup/backup.sh` (modo docker, a stack precisa estar no ar).
- **Cópia fora da VPS (lição R1-14):** numa máquina que não é a VPS (a sua ou outro servidor), com
  rsync, ssh e age, agende 1 vez por dia, depois das 04:15 (ex.: cron às 06:00):
  `bash infra/backup/copia-externa.sh --origem root@IP_DA_VPS:/root/kondify/backups/ --destino ~/backups-kondify --identidade ~/kondify-backup.txt`
  O script puxa só os arquivos `.age` (recusa com saída 2 se o último backup saiu sem cifra), nunca
  apaga nada no destino, confere que cada arquivo é age, abre o dump mais novo com a sua chave
  privada (que fica só nessa máquina) e grava o recibo `ULTIMA_COPIA_EXTERNA` na VPS. O /super →
  Saúde mostra "Cópia fora da VPS": atenção sem recibo ou com mais de 50 h, falha com mais de 8 dias.
  Porta ou chave SSH próprias: `RSYNC_RSH="ssh -p 2222 -i ~/.ssh/chave" bash infra/backup/copia-externa.sh ...`.

## 4. Restore e teste de restore

```bash
# Teste (não mexe na produção): restaura num banco temporário e compara as tabelas.
AGE_IDENTIDADE=/root/kondify-backup.txt bash /root/kondify/deploy/backup/teste-restore.sh
# Restore de verdade (pede confirmação; faz dump de segurança antes).
AGE_IDENTIDADE=/root/kondify-backup.txt bash /root/kondify/deploy/backup/restore.sh /root/kondify/backups/diario/kondify_AAAA-MM-DD_HHMMSS.dump.age
shred -u /root/kondify-backup.txt   # não deixe a chave privada na VPS
```

## 5. Problemas comuns

| Sintoma | O que fazer |
| --- | --- |
| "VPS inacessível" no primeiro contato SSH | A Hostinger filtra IPs de alguns runners: "Re-run all jobs". |
| "a porta 127.0.0.1:3800 já está em uso" | Algum outro processo usa a 3800. Defina `KONDIFY_PORTA` no `.env` e ajuste `deploy/nginx-host/kondify.com.br` (nunca 3500, 3600 nem 3700). |
| "o volume kondify-pgdata já existe, mas .env não" | Restaure o `.env`/`postgres.env` antigos; senhas novas não abrem o banco. |
| Verificação pública só avisa | DNS ainda não aponta para a VPS ou o certificado não saiu: veja o job "nginx do host e HTTPS". |

## 6. Checklist depois do primeiro deploy

- [ ] `curl -fsS https://www.kondify.com.br/api/saude` → `{"ok":true,...}`
- [ ] `https://kondify.com.br` → 301 para `https://www.kondify.com.br/`
- [ ] `.env` sem pendências no log do deploy
- [ ] Backup das 04:15 rodou (`cat /root/kondify/backups/ULTIMO_BACKUP` com `cifrado=sim`)
- [ ] Teste de restore OK
- [ ] `docker stats` dentro do orçamento (~1,0 GB no total)
