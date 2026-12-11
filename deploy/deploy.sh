#!/usr/bin/env bash
# =============================================================================
# Kondify: deploy na VPS (roda em /root/kondify/deploy, como root)
#
# Chamado SÓ pelo workflow .github/workflows/deploy.yml (job deploy; o deploy é só pelo
# GitHub Actions). Idempotente: rodar de novo com as mesmas imagens só confere a saúde.
# Copiado do deploy.sh do Fuse Aprova e adaptado (plano §2.1, §6.1, §10.4).
#
# Entrada (variáveis de ambiente):
#   KONDIFY_API_IMAGE     ghcr.io/fernandinhomartins40/kondify-api@sha256:...
#   KONDIFY_WEB_IMAGE     ghcr.io/fernandinhomartins40/kondify-web@sha256:...
#   KONDIFY_WORKER_IMAGE  ghcr.io/fernandinhomartins40/kondify-worker@sha256:...
#       (sem elas, usa as que já estão no .env: reimplanta a versão atual)
#   SKIP_MIGRATIONS=1     não roda backup nem migração (rollback)
#   GHCR_LOGIN_STDIN=1    lê o token do GHCR da 1ª linha da entrada padrão
#   ASAAS_STDIN=1         lê a chave do Asaas da 2ª linha (secret ASAAS_API_KEY, D48)
#   FUSE_STDIN=1          lê a chave do super painel da 3ª linha (secret FUSE_ADMIN_KEY, D64)
#   ASAAS_EMAIL           e-mail de aviso do webhook, só se ASAAS_WEBHOOK_EMAIL estiver vazio
#   GHCR_USUARIO          usuário do login no GHCR (padrão: github-actions)
#   DEPLOY_COMMIT         SHA do commit (só para o histórico)
#
# Passos:
#   1. trava (um deploy por vez) e confere as referências por digest;
#   2. login no GHCR num DOCKER_CONFIG temporário (logout no trap);
#   3. pull das imagens novas e pré-teste (arquivos de entrada, pg_dump, age, nginx -t);
#   4. cria/completa o .env e o postgres.env (gera segredos que faltam, mantém os existentes);
#   5. sobe o postgres, faz backup (pg_dump, cifrado com age) e roda a migração com o
#      usuário dono; garante os usuários kondify_api (sem BYPASSRLS) e kondify_backup;
#   6. troca api, worker e nginx e espera GET /api/saude em 127.0.0.1:3800;
#   7. se a saúde falhar, volta sozinho para as imagens anteriores;
#   8. grava as imagens no .env e limpa imagens antigas SÓ deste projeto.
#
# Nunca mexe em containers, redes, volumes ou imagens de outros projetos da VPS (fusai,
# fuseaprova e outros): tudo é filtrado pelo projeto compose `kondify` e pelo repositório
# ghcr.io/fernandinhomartins40/kondify-*. Nunca roda limpeza destrutiva.
# =============================================================================
set -euo pipefail
umask 077

export TZ=America/Sao_Paulo
RAIZ=/root/kondify
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$DIR/.env"
PG_ENV="$DIR/postgres.env"
# Credencial de backup (BYPASSRLS, só leitura): só o worker lê este arquivo.
WORKER_ENV="$DIR/worker.env"
MODELO="$DIR/env.modelo"
ESTADO="$RAIZ/estado"
BACKUPS="$RAIZ/backups"
ARQUIVOS="$RAIZ/arquivos"
PREFIXO_IMAGEM="ghcr.io/fernandinhomartins40/kondify-"
UID_APP=1000   # usuário `node` dos containers da api e do worker
GID_NGINX=101  # grupo do nginx da imagem web (lê /arquivos-protegidos/ pelo X-Accel)
TEMPO_SAUDE="${TEMPO_SAUDE:-180}"
# Portas locais de outros projetos da VPS: nunca usar (plano §1).
PORTAS_PROIBIDAS=(3500 3600 3700)

log()   { printf '[deploy %s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
aviso() { printf '[deploy %s] AVISO: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; }
fail()  { printf '[deploy %s] ERRO: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; exit 1; }

compose() { docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" "$@"; }

[[ "$(id -u)" == 0 ]] || fail "rode como root (o deploy cria diretórios em $RAIZ)"
command -v docker >/dev/null || fail "docker não encontrado. Rode o workflow Kondify (o job 'nginx do host e HTTPS' instala o docker)."
docker compose version >/dev/null 2>&1 || fail "o plugin 'docker compose' (v2) não está instalado"
command -v curl >/dev/null || fail "curl não encontrado (apt-get install -y curl)"
command -v openssl >/dev/null || fail "openssl não encontrado"
[[ -f "$DIR/docker-compose.yml" ]] || fail "não achei $DIR/docker-compose.yml"

# ---------------------------------------------------------------------------
# .env: leitura e escrita sem `source` (valores podem ter $, aspas e espaços)
# ---------------------------------------------------------------------------
ler_env() {
  local chave="$1" arquivo="${2:-$ENV_FILE}" linha
  [[ -f "$arquivo" ]] || return 0
  linha="$(grep -E "^${chave}=" "$arquivo" | tail -n 1 || true)"
  linha="${linha#*=}"
  if [[ ${#linha} -ge 2 && ( ( "${linha:0:1}" == "'" && "${linha: -1}" == "'" ) || ( "${linha:0:1}" == '"' && "${linha: -1}" == '"' ) ) ]]; then
    linha="${linha:1:${#linha}-2}"
  fi
  printf '%s' "$linha"
}

# definir_env CHAVE VALOR [ARQUIVO]: troca a linha CHAVE=... (ou acrescenta no fim).
# Só com valores gerados aqui (hex, base64url, digests) ou já validados: sem \ nem quebra de linha.
definir_env() {
  local chave="$1" valor="$2" arquivo="${3:-$ENV_FILE}" tmp
  tmp="$(mktemp "$DIR/.env.tmp.XXXXXX")"
  if grep -qE "^${chave}=" "$arquivo"; then
    awk -v k="$chave" -v v="$valor" 'index($0, k "=") == 1 { print k "=" v; next } { print }' "$arquivo" > "$tmp"
  else
    cat "$arquivo" > "$tmp"
    printf '%s=%s\n' "$chave" "$valor" >> "$tmp"
  fi
  chmod 600 "$tmp"
  mv -f "$tmp" "$arquivo"
}

# completar_env CHAVE VALOR [ARQUIVO]: só grava se a chave estiver vazia ou ausente.
completar_env() {
  local arquivo="${3:-$ENV_FILE}"
  if [[ -z "$(ler_env "$1" "$arquivo")" ]]; then
    definir_env "$1" "$2" "$arquivo"
    GERADOS+=("$1")
  fi
}

digest_valido() {
  [[ "$1" =~ ^ghcr\.io/fernandinhomartins40/kondify-(api|web|worker)@sha256:[0-9a-f]{64}$ ]]
}

# ---------------------------------------------------------------------------
# 1. Trava e referências
# ---------------------------------------------------------------------------
mkdir -p "$ESTADO"
chmod 700 "$RAIZ" "$ESTADO" 2>/dev/null || true
exec 9>"$ESTADO/deploy.lock"
if ! flock -w 600 9; then
  fail "outro deploy do Kondify está em andamento há mais de 10 min"
fi

# Porta local do nginx do projeto (só 127.0.0.1). Ambiente > .env > 3800.
PORTA="${KONDIFY_PORTA:-$(ler_env KONDIFY_PORTA)}"
PORTA="${PORTA:-3800}"
[[ "$PORTA" =~ ^[0-9]{2,5}$ ]] || fail "KONDIFY_PORTA inválida ($PORTA)"
for p in "${PORTAS_PROIBIDAS[@]}"; do
  [[ "$PORTA" != "$p" ]] || fail "KONDIFY_PORTA=$PORTA é de outro projeto da VPS (3500 fusai, 3600 fuseaprova, 3700 fuseagencia)"
done

ANT_API="$(ler_env KONDIFY_API_IMAGE)"
ANT_WEB="$(ler_env KONDIFY_WEB_IMAGE)"
ANT_WORKER="$(ler_env KONDIFY_WORKER_IMAGE)"

NOVA_API="${KONDIFY_API_IMAGE:-$ANT_API}"
NOVA_WEB="${KONDIFY_WEB_IMAGE:-$ANT_WEB}"
NOVA_WORKER="${KONDIFY_WORKER_IMAGE:-$ANT_WORKER}"

for ref in "$NOVA_API" "$NOVA_WEB" "$NOVA_WORKER"; do
  [[ -n "$ref" ]] || fail "imagem não informada (defina KONDIFY_API_IMAGE, KONDIFY_WEB_IMAGE e KONDIFY_WORKER_IMAGE)"
  digest_valido "$ref" || fail "imagem fora do padrão por digest (repo@sha256:...): $ref"
done
[[ "$NOVA_API" == *kondify-api@* && "$NOVA_WEB" == *kondify-web@* && "$NOVA_WORKER" == *kondify-worker@* ]] \
  || fail "as imagens estão trocadas entre api, web e worker"

TEM_ANTERIOR=0
if [[ -n "$ANT_API" && -n "$ANT_WEB" && -n "$ANT_WORKER" ]] \
   && digest_valido "$ANT_API" && digest_valido "$ANT_WEB" && digest_valido "$ANT_WORKER"; then
  TEM_ANTERIOR=1
fi

log "commit: ${DEPLOY_COMMIT:-(manual)}"
log "api:    $NOVA_API"
log "web:    $NOVA_WEB"
log "worker: $NOVA_WORKER"
[[ "${SKIP_MIGRATIONS:-0}" == 1 ]] && log "SKIP_MIGRATIONS=1: sem backup e sem migração (rollback)"

# ---------------------------------------------------------------------------
# 2. Login no GHCR (token pela entrada padrão; nunca em argumento nem em log)
# ---------------------------------------------------------------------------
# DOCKER_CONFIG temporário: o login não toca o ~/.docker/config.json do root,
# que outros projetos da VPS podem usar.
DOCKER_CONFIG_TMP=""
limpar() {
  if [[ -n "$DOCKER_CONFIG_TMP" ]]; then
    docker logout ghcr.io >/dev/null 2>&1 || true
    rm -rf -- "$DOCKER_CONFIG_TMP"
  fi
  rm -f -- "$DIR"/.env.tmp.* 2>/dev/null || true
}
trap limpar EXIT

if [[ "${GHCR_LOGIN_STDIN:-0}" == 1 ]]; then
  IFS= read -r GHCR_TOKEN || true
  [[ -n "${GHCR_TOKEN:-}" ]] || fail "GHCR_LOGIN_STDIN=1, mas nenhum token chegou pela entrada padrão"
  DOCKER_CONFIG_TMP="$(mktemp -d)"
  if [[ -d "$HOME/.docker/cli-plugins" ]]; then
    ln -s "$HOME/.docker/cli-plugins" "$DOCKER_CONFIG_TMP/cli-plugins"
  fi
  export DOCKER_CONFIG="$DOCKER_CONFIG_TMP"
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "${GHCR_USUARIO:-github-actions}" --password-stdin >/dev/null \
    || fail "login no ghcr.io falhou (o token do GitHub precisa de packages: read)"
  unset GHCR_TOKEN
  log "login no ghcr.io ok (config temporária)"
fi
# Pela entrada padrão, como o token: não aparece na linha de comando nem no log.
ASAAS_NOVA=""
if [[ "${ASAAS_STDIN:-0}" == 1 ]]; then
  IFS= read -r ASAAS_NOVA || true
  ASAAS_NOVA="${ASAAS_NOVA%$'\r'}"
fi
FUSE_NOVA=""
if [[ "${FUSE_STDIN:-0}" == 1 ]]; then
  IFS= read -r FUSE_NOVA || true
fi

# ---------------------------------------------------------------------------
# 3. Pull e pré-teste das imagens novas (o site atual segue no ar)
# ---------------------------------------------------------------------------
log "baixando as imagens ..."
# Prazo por imagem (VPS lenta): o que já baixou fica em cache; repetir continua de onde parou.
PRAZO_PULL="${PRAZO_PULL:-600}"
for ref in "$NOVA_API" "$NOVA_WEB" "$NOVA_WORKER"; do
  if ! docker image inspect "$ref" >/dev/null 2>&1; then
    codigo=0
    timeout "$PRAZO_PULL" docker pull --quiet "$ref" >/dev/null || codigo=$?
    [ "$codigo" -eq 124 ] && fail "o download de $ref passou de ${PRAZO_PULL}s (VPS lenta?). O que já baixou fica em cache; rode o deploy de novo."
    [ "$codigo" -eq 0 ] || fail "não consegui baixar $ref (sem login no ghcr.io? rode pelo workflow)"
  fi
done

log "pré-teste das imagens novas ..."
docker run --rm --network none --entrypoint sh "$NOVA_API" -c \
  'test -f /app/dist/index.js && test -f /app/node_modules/@kondify/db/dist/cli/migrar.js && test -d /app/node_modules/@kondify/db/drizzle' \
  || fail "pré-teste da api falhou (entrada ou migrações ausentes)"
docker run --rm --network none --entrypoint sh "$NOVA_WORKER" -c \
  'test -f /app/dist/index.js && test -x /app/infra/backup/backup.sh && pg_dump --version >/dev/null && age --version >/dev/null' \
  || fail "pré-teste do worker falhou (entrada, backup.sh, pg_dump ou age ausente)"
docker run --rm --network none --entrypoint nginx "$NOVA_WEB" -e /dev/stderr -t >/dev/null 2>&1 \
  || fail "pré-teste do nginx falhou (nginx -t)"
docker run --rm --network none --entrypoint sh "$NOVA_WEB" -c \
  'test -f /usr/share/nginx/html/index.html && test -f /usr/share/nginx/html/sw.js' \
  || fail "pré-teste da web falhou (index.html ou sw.js ausente)"

# ---------------------------------------------------------------------------
# 4. .env e postgres.env: cria no primeiro deploy e completa o que faltar
# ---------------------------------------------------------------------------
GERADOS=()
ENV_NOVO=0
VOLUME_EXISTE=0
docker volume inspect kondify-pgdata >/dev/null 2>&1 && VOLUME_EXISTE=1

if [[ ! -f "$ENV_FILE" ]]; then
  [[ -f "$MODELO" ]] || fail "não achei $MODELO"
  (( ! VOLUME_EXISTE )) || fail "o volume kondify-pgdata já existe, mas $ENV_FILE não. Restaure o .env antigo (cópia do dono) antes de continuar."
  install -m 600 "$MODELO" "$ENV_FILE"
  ENV_NOVO=1
  log "criei $ENV_FILE a partir de env.modelo"
fi
chmod 600 "$ENV_FILE"
if [[ ! -f "$PG_ENV" ]]; then
  (( ! VOLUME_EXISTE )) || fail "o volume kondify-pgdata já existe, mas $PG_ENV não. Restaure o postgres.env antigo antes de continuar."
  install -m 600 /dev/null "$PG_ENV"
fi
chmod 600 "$PG_ENV"
if [[ ! -f "$WORKER_ENV" ]]; then
  install -m 600 /dev/null "$WORKER_ENV"
fi
chmod 600 "$WORKER_ENV"

# postgres.env: só POSTGRES_* e a URL do dono (serviço migrate). Plano §10.4 (R5-06).
if [[ -z "$(ler_env POSTGRES_PASSWORD "$PG_ENV")" ]] && (( VOLUME_EXISTE )); then
  fail "POSTGRES_PASSWORD está vazio em $PG_ENV, mas o banco já existe. Coloque a senha original."
fi
completar_env POSTGRES_USER kondify "$PG_ENV"
completar_env POSTGRES_DB kondify "$PG_ENV"
completar_env POSTGRES_PASSWORD "$(openssl rand -hex 24)" "$PG_ENV"
PG_USUARIO="$(ler_env POSTGRES_USER "$PG_ENV")"
PG_BANCO="$(ler_env POSTGRES_DB "$PG_ENV")"
completar_env DATABASE_URL_MIGRACAO "postgres://$PG_USUARIO:$(ler_env POSTGRES_PASSWORD "$PG_ENV")@postgres:5432/$PG_BANCO" "$PG_ENV"

# .env da aplicação: usuário kondify_api (sem BYPASSRLS) e kondify_backup (só leitura).
completar_env DATABASE_URL "postgres://kondify_api:$(openssl rand -hex 24)@postgres:5432/$PG_BANCO"
# A URL do backup fica em worker.env (a api não recebe a credencial com BYPASSRLS).
if [[ -n "$(ler_env DATABASE_URL_BACKUP)" && -z "$(ler_env DATABASE_URL_BACKUP "$WORKER_ENV")" ]]; then
  definir_env DATABASE_URL_BACKUP "$(ler_env DATABASE_URL_BACKUP)" "$WORKER_ENV"
fi
completar_env DATABASE_URL_BACKUP "postgres://kondify_backup:$(openssl rand -hex 24)@postgres:5432/$PG_BANCO" "$WORKER_ENV"
completar_env SESSION_SECRET "$(openssl rand -hex 32)"
completar_env CHAVE_MESTRA "$(openssl rand -hex 32)"
completar_env CHAVE_MESTRA_VERSAO 1
completar_env ASAAS_WEBHOOK_TOKEN "$(openssl rand -hex 32)"
completar_env APP_URL "https://www.kondify.com.br"
completar_env NODE_ENV production
completar_env TZ America/Sao_Paulo
completar_env ARQUIVOS_DIR /srv/app/arquivos
completar_env BACKUP_DIR /srv/app/backups
completar_env ASAAS_BASE_URL "https://api-sandbox.asaas.com/v3"

# Chave do Asaas (secret do GitHub). O prefixo define o ambiente. Vazia, "PREENCHER" ou em outro
# formato: mantém a configuração atual. Entre aspas simples, o compose não expande o $.
RE_ASAAS='^\$aact_(prod|hmlg)_[A-Za-z0-9+/=:_-]{20,}$'
if (( ${#ASAAS_NOVA} <= 500 )) && [[ "$ASAAS_NOVA" =~ $RE_ASAAS ]]; then
  case "${BASH_REMATCH[1]}" in
    prod) ASAAS_URL_NOVA=https://api.asaas.com/v3; ASAAS_AMBIENTE=PRODUÇÃO ;;
    hmlg) ASAAS_URL_NOVA=https://api-sandbox.asaas.com/v3; ASAAS_AMBIENTE="testes (sandbox)" ;;
  esac
  if [[ "$(ler_env ASAAS_API_KEY)" != "$ASAAS_NOVA" || "$(ler_env ASAAS_BASE_URL)" != "$ASAAS_URL_NOVA" ]]; then
    definir_env ASAAS_API_KEY "'$ASAAS_NOVA'"
    definir_env ASAAS_BASE_URL "$ASAAS_URL_NOVA"
    log "chave do Asaas atualizada (valor não exibido): ambiente de $ASAAS_AMBIENTE"
  fi
elif [[ -n "$ASAAS_NOVA" && "$ASAAS_NOVA" != PREENCHER ]]; then
  aviso "a secret ASAAS_API_KEY não tem o formato do Asaas (\$aact_prod_... ou \$aact_hmlg_...): mantive a configuração atual"
fi
unset ASAAS_NOVA
if [[ "$FUSE_NOVA" =~ ^[0-9a-f]{64}$ ]]; then
  definir_env FUSE_ADMIN_KEY "$FUSE_NOVA"
fi
unset FUSE_NOVA
if [[ "${ASAAS_EMAIL:-}" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]]; then
  completar_env ASAAS_WEBHOOK_EMAIL "$ASAAS_EMAIL"
fi

# Senhas dos usuários do banco (hex gerado aqui), extraídas das URLs.
senha_da_url() {
  local url="$1" re="^postgres://$2:([0-9a-f]{32,})@"
  [[ "$url" =~ $re ]] || fail "$3 fora do padrão esperado (postgres://$2:<hex>@...). Ajuste o .env."
  printf '%s' "${BASH_REMATCH[1]}"
}
SENHA_API="$(senha_da_url "$(ler_env DATABASE_URL)" kondify_api DATABASE_URL)"
SENHA_BACKUP="$(senha_da_url "$(ler_env DATABASE_URL_BACKUP "$WORKER_ENV")" kondify_backup DATABASE_URL_BACKUP)"

# Chaves VAPID (Web Push) com openssl (P-256: privada de 32 bytes, pública não comprimida
# de 65 bytes, ambas em base64url sem "=").
if [[ -z "$(ler_env VAPID_PUBLIC_KEY)" || -z "$(ler_env VAPID_PRIVATE_KEY)" ]]; then
  b64url() { base64 -w0 | tr '+/' '-_' | tr -d '='; }
  der="$(mktemp)"
  openssl ecparam -name prime256v1 -genkey -noout -outform DER > "$der"
  definir_env VAPID_PUBLIC_KEY "$(tail -c 65 "$der" | b64url)"
  definir_env VAPID_PRIVATE_KEY "$(dd if="$der" bs=1 skip=7 count=32 status=none | b64url)"
  rm -f -- "$der"
  GERADOS+=(VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY)
fi

if ((${#GERADOS[@]})); then
  log "gerei (valores não exibidos): ${GERADOS[*]}"
fi
(( ENV_NOVO )) && log "ASAAS_WEBHOOK_TOKEN novo: depois de preencher ASAAS_API_KEY, rode bash $DIR/asaas-webhook.sh (docs/DEPLOY.md)."

FALTANDO=()
for chave in ASAAS_API_KEY SMTP_FROM PRECO_BASE_CENTAVOS PRECO_POR_UNIDADE_CENTAVOS BACKUP_CHAVE_PUBLICA; do
  [[ -n "$(ler_env "$chave")" ]] || FALTANDO+=("$chave")
done
if [[ -z "$(ler_env VELOMAIL_API_KEY)" ]]; then
  for chave in SMTP_HOST SMTP_USER SMTP_PASS; do
    [[ -n "$(ler_env "$chave")" ]] || FALTANDO+=("VELOMAIL_API_KEY ou $chave")
  done
fi
if ((${#FALTANDO[@]})); then
  aviso "================================================================"
  aviso "Faltam valores que só o dono pode preencher: ${FALTANDO[*]}"
  aviso "ASAAS_API_KEY: atualize a secret no GitHub e rode o workflow."
  aviso "Os outros: edite /root/kondify/deploy/.env na VPS e rode:"
  aviso "  cd /root/kondify/deploy && docker compose up -d --force-recreate api worker"
  aviso "Sem ASAAS_API_KEY a assinatura do SaaS não cobra; sem Velomail ou SMTP nenhum"
  aviso "e-mail sai; sem BACKUP_CHAVE_PUBLICA o backup sai SEM cifra."
  aviso "================================================================"
fi

# ---------------------------------------------------------------------------
# Diretórios de dados do host
# ---------------------------------------------------------------------------
mkdir -p "$ARQUIVOS" "$BACKUPS/diario" "$BACKUPS/semanal"
# Arquivos: dono node (1000), grupo do nginx (101) com setgid, para o X-Accel só ler.
chown -R "$UID_APP:$GID_NGINX" "$ARQUIVOS"
find "$ARQUIVOS" -type d -exec chmod 2750 {} +
find "$ARQUIVOS" -type f -exec chmod 640 {} +
chown -R "$UID_APP:$UID_APP" "$BACKUPS"
chmod 700 "$BACKUPS"

# Daqui em diante o compose usa as imagens NOVAS (o ambiente vence o .env).
usar_imagens() {
  export KONDIFY_API_IMAGE="$1" KONDIFY_WEB_IMAGE="$2" KONDIFY_WORKER_IMAGE="$3"
}
usar_imagens "$NOVA_API" "$NOVA_WEB" "$NOVA_WORKER"
export KONDIFY_PORTA="$PORTA"

# A porta local precisa estar livre ou ser do nosso nginx.
if ss -ltnH "sport = :$PORTA" 2>/dev/null | grep -q .; then
  dono_porta="$(docker ps --filter "publish=$PORTA" --format '{{.Label "com.docker.compose.project"}}' | head -n 1)"
  [[ "$dono_porta" == kondify ]] || fail "a porta 127.0.0.1:$PORTA já está em uso por outro processo/projeto (${dono_porta:-fora do Docker}). Escolha outra em KONDIFY_PORTA e ajuste o site do nginx do host."
fi

# ---------------------------------------------------------------------------
# 5. Postgres, backup, migração e usuários do banco
# ---------------------------------------------------------------------------
log "subindo o postgres ..."
compose up -d --wait --wait-timeout 120 postgres || fail "o postgres não ficou saudável (docker compose logs postgres)"

if [[ "${SKIP_MIGRATIONS:-0}" != 1 ]]; then
  if [[ -f "$DIR/backup/backup.sh" ]]; then
    log "backup antes da migração ..."
    # Falha só no tar dos uploads vira aviso aqui (o dump do banco é o que protege a migração).
    BACKUP_MODO=docker BACKUP_DIR="$BACKUPS" ARQUIVOS_DIR="$ARQUIVOS" COMPOSE_FILE="$DIR/docker-compose.yml" \
      BACKUP_ARQUIVOS_FALHA=aviso BACKUP_SEMANAL=0 BACKUP_CHAVE_PUBLICA="$(ler_env BACKUP_CHAVE_PUBLICA)" \
      bash "$DIR/backup/backup.sh" || fail "o backup falhou; nada foi migrado nem trocado"
    chown -R "$UID_APP:$UID_APP" "$BACKUPS"
  else
    fail "não achei $DIR/backup/backup.sh (o workflow envia infra/backup para cá)"
  fi

  log "aplicando migrações (usuário dono) ..."
  if ! compose run --rm --no-deps migrate; then
    fail "a migração falhou. As imagens antigas continuam no ar. Se o banco ficou inconsistente, restaure o backup acima com backup/restore.sh."
  fi
fi

# Usuários de login do banco (plano §6.1): a API e o worker usam kondify_api (NOINHERIT,
# sem BYPASSRLS, não é dono: só enxerga dados depois de SET LOCAL ROLE) e o backup do worker
# usa kondify_backup (INHERIT de pg_read_all_data + BYPASSRLS, só leitura). As senhas vão pela entrada
# padrão do psql, nunca na linha de comando.
log "garantindo os usuários do banco ..."
compose exec -T postgres sh -c 'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<SQL \
  || fail "não consegui criar/atualizar os usuários do banco (a migração 0001 rodou?)"
\set senha_api '$SENHA_API'
\set senha_backup '$SENHA_BACKUP'
SELECT format('CREATE ROLE kondify_api LOGIN PASSWORD %L', :'senha_api')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kondify_api') \gexec
ALTER ROLE kondify_api LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 15 PASSWORD :'senha_api';
GRANT kondify_aplicacao, kondify_plataforma TO kondify_api WITH INHERIT FALSE, SET TRUE;
ALTER ROLE kondify_api SET statement_timeout = '15s';
ALTER ROLE kondify_api SET idle_in_transaction_session_timeout = '30s';
SELECT format('CREATE ROLE kondify_backup LOGIN PASSWORD %L', :'senha_backup')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kondify_backup') \gexec
ALTER ROLE kondify_backup LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS CONNECTION LIMIT 2 PASSWORD :'senha_backup';
GRANT pg_read_all_data TO kondify_backup WITH INHERIT TRUE;
ALTER ROLE kondify_backup SET default_transaction_read_only = on;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
SQL
unset SENHA_API SENHA_BACKUP

# ---------------------------------------------------------------------------
# 6. Troca e saúde
# ---------------------------------------------------------------------------
esperar_saude() {
  local limite=$((SECONDS + TEMPO_SAUDE)) corpo
  while (( SECONDS < limite )); do
    corpo="$(curl -fsS --max-time 5 "http://127.0.0.1:$PORTA/api/saude" 2>/dev/null || true)"
    if [[ "$corpo" == *'"ok":true'* ]] \
       && curl -fsS --max-time 5 -o /dev/null "http://127.0.0.1:$PORTA/" 2>/dev/null; then
      worker_saudavel && return 0
    fi
    sleep 3
  done
  return 1
}

# O worker não responde HTTP: a saúde vem do healthcheck do container (e sem laço de reinícios).
worker_saudavel() {
  local id
  id="$(compose ps -q worker 2>/dev/null)" || return 1
  [[ -n "$id" ]] || return 1
  [[ "$(docker inspect -f '{{.State.Health.Status}} {{.RestartCount}}' "$id" 2>/dev/null)" == 'healthy 0' ]]
}

subir() {
  compose up -d --remove-orphans --no-build api worker nginx
}

log "trocando api, worker e nginx ..."
if subir && esperar_saude; then
  SAUDE=ok
else
  SAUDE=falhou
fi

if [[ "$SAUDE" != ok ]]; then
  aviso "a versão nova não respondeu saudável em ${TEMPO_SAUDE}s em http://127.0.0.1:$PORTA/api/saude"
  compose ps || true
  compose logs --tail=80 api worker nginx || true
  if (( TEM_ANTERIOR )) && [[ "$ANT_API|$ANT_WEB|$ANT_WORKER" != "$NOVA_API|$NOVA_WEB|$NOVA_WORKER" ]]; then
    aviso "VOLTANDO para as imagens anteriores ..."
    usar_imagens "$ANT_API" "$ANT_WEB" "$ANT_WORKER"
    if subir && esperar_saude; then
      aviso "voltei para a versão anterior, que está saudável. O deploy FALHOU."
    else
      aviso "a versão anterior também não ficou saudável. Veja: cd $DIR && docker compose logs"
    fi
    aviso "migrações já aplicadas NÃO são desfeitas (o backup de antes está em $BACKUPS/diario)."
  fi
  printf '%s FALHOU commit=%s api=%s web=%s worker=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" \
    "${DEPLOY_COMMIT:-manual}" "$NOVA_API" "$NOVA_WEB" "$NOVA_WORKER" >> "$ESTADO/historico.log"
  exit 1
fi

# ---------------------------------------------------------------------------
# 7. Grava a versão atual e limpa imagens antigas deste projeto
# ---------------------------------------------------------------------------
definir_env KONDIFY_API_IMAGE "$NOVA_API"
definir_env KONDIFY_WEB_IMAGE "$NOVA_WEB"
definir_env KONDIFY_WORKER_IMAGE "$NOVA_WORKER"
printf '%s OK commit=%s api=%s web=%s worker=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" \
  "${DEPLOY_COMMIT:-manual}" "$NOVA_API" "$NOVA_WEB" "$NOVA_WORKER" >> "$ESTADO/historico.log"

# Mantém a versão atual e a anterior. Remove só ghcr.io/fernandinhomartins40/kondify-*; uma
# imagem em uso não é removida. Sem `image prune`: imagem baixada por digest fica sem tag e o
# prune a apagaria. O cron de limpeza do host ainda apaga a anterior depois de 24 h sem uso, então
# o rollback de versão antiga baixa do GHCR (workflow_dispatch acao=rollback).
manter=" $NOVA_API $NOVA_WEB $NOVA_WORKER $ANT_API $ANT_WEB $ANT_WORKER "
removidas=0
while IFS='|' read -r repo dig; do
  [[ "$repo" == "$PREFIXO_IMAGEM"* && "$dig" == sha256:* ]] || continue
  ref="$repo@$dig"
  [[ "$manter" == *" $ref "* ]] && continue
  if docker image rm "$ref" >/dev/null 2>&1; then removidas=$((removidas + 1)); fi
done < <(docker image ls --digests --format '{{.Repository}}|{{.Digest}}')
log "imagens antigas removidas: $removidas"

# ---------------------------------------------------------------------------
# 8. Webhook do Asaas: só quando a chave, o token, as URLs, o e-mail ou o script mudam. A falha não
#    derruba o deploy, e a próxima execução tenta de novo (a marca só é gravada no sucesso).
# ---------------------------------------------------------------------------
if [[ -n "$(ler_env ASAAS_API_KEY)" ]]; then
  MARCA_ASAAS="$ESTADO/asaas-webhook.sha256"
  marca="$(
    {
      for chave in ASAAS_API_KEY ASAAS_BASE_URL ASAAS_WEBHOOK_TOKEN ASAAS_WEBHOOK_EMAIL APP_URL; do
        printf '%s=%s\n' "$chave" "$(ler_env "$chave")"
      done
      cat "$DIR/asaas-webhook.sh"
    } | sha256sum | cut -d' ' -f1
  )"
  if [[ "$(cat "$MARCA_ASAAS" 2>/dev/null || true)" != "$marca" ]]; then
    if ENV_FILE="$ENV_FILE" timeout 180 bash "$DIR/asaas-webhook.sh" </dev/null; then
      (umask 077; printf '%s\n' "$marca" > "$MARCA_ASAAS")
      log "webhook do Asaas configurado"
    else
      aviso "não consegui configurar o webhook do Asaas (veja acima). O site está no ar, e o próximo deploy tenta de novo."
    fi
  fi
fi

compose ps
log "deploy OK: http://127.0.0.1:$PORTA (público: https://www.kondify.com.br)"
