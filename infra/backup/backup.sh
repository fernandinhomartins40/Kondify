#!/usr/bin/env bash
# =============================================================================
# Kondify: backup do PostgreSQL (pg_dump -Fc)
#
# Cifra (lição R1-14 do Fuse Aprova, plano §9.4): com BACKUP_CHAVE_PUBLICA (chave pública
# age1...), o dump e o tar dos arquivos saem cifrados com age (.age); a chave privada fica só
# com o dono, fora da VPS. Sem a chave, sai sem cifra e o ULTIMO_BACKUP marca cifrado=nao.
#
# Onde roda:
#   1) Dentro do container do worker (job das 04:15, PRD §13.4):
#        /app/infra/backup/backup.sh            (caminho em $BACKUP_SCRIPT)
#      Usa o pg_dump 16 da imagem e o DATABASE_URL_BACKUP do .env (usuário kondify_backup,
#      só leitura com BYPASSRLS; o kondify_api não enxerga as tabelas sem SET ROLE).
#   2) No host da VPS, manualmente ou por cron, com a stack no ar:
#        bash /root/kondify/deploy/backup/backup.sh
#      Usa `docker compose exec postgres pg_dump`.
#   O modo é detectado sozinho; force com BACKUP_MODO=local|docker.
#
# Layout em $BACKUP_DIR (padrão /srv/app/backups no container e
# /root/kondify/backups no host da VPS, que é o mesmo diretório montado):
#   diario/kondify_AAAA-MM-DD_HHMMSS.dump[.age]   mantém os 14 dias mais recentes
#   semanal/kondify_AAAA-Wss.dump[.age]           1 por semana ISO, mantém 8
#   ULTIMO_BACKUP                        data e caminho do último sucesso
#
#   arquivos/kondify_arquivos_AAAA-MM-DD.tar.gz[.age]  uploads (1 por dia)
#                                        ($ARQUIVOS_DIR), mantém os KEEP_DAILY mais recentes
# Variáveis: BACKUP_DIR, KEEP_DAILY (14), KEEP_WEEKLY (8), TZ, DATABASE_URL_BACKUP,
#            COMPOSE_FILE (modo docker), BACKUP_MODO, ARQUIVOS_DIR, BACKUP_CHAVE_PUBLICA.
# Saída: 0 em sucesso; diferente de 0 em qualquer falha (o worker deve logar).
# =============================================================================
set -Eeuo pipefail
umask 077

export TZ="${TZ:-America/Sao_Paulo}"
BACKUP_DIR="${BACKUP_DIR:-$( [[ -f /.dockerenv ]] && echo /srv/app/backups || echo /root/kondify/backups )}"
KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_WEEKLY="${KEEP_WEEKLY:-8}"
ARQUIVOS_DIR="${ARQUIVOS_DIR:-$( [[ -f /.dockerenv ]] && echo /srv/app/arquivos || echo /root/kondify/arquivos )}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHAVE="${BACKUP_CHAVE_PUBLICA:-}"
URL_DUMP="${DATABASE_URL_BACKUP:-${DATABASE_URL:-}}"
COMPOSE_FILE="${COMPOSE_FILE:-$SCRIPT_DIR/../docker-compose.yml}"

log()  { printf '[backup %s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S %Z')" "$*"; }
fail() { log "ERRO: $*" >&2; exit 1; }

if [[ -n "${BACKUP_MODO:-}" ]]; then
  MODO="$BACKUP_MODO"
elif [[ -f /.dockerenv ]] && command -v pg_dump >/dev/null 2>&1 && [[ -n "$URL_DUMP" ]]; then
  MODO=local
else
  MODO=docker
fi

compose() { docker compose -f "$COMPOSE_FILE" "$@"; }

# Escreve o dump em formato custom na saída padrão.
fazer_dump() {
  case "$MODO" in
    local)  pg_dump --dbname="$URL_DUMP" --format=custom --compress=6 --no-password ;;
    docker) compose exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=6' ;;
    *)      fail "BACKUP_MODO inválido: '$MODO' (use local ou docker)" ;;
  esac
}

# Lê um dump da entrada padrão e lista o índice (valida o arquivo).
listar_dump() {
  case "$MODO" in
    local)  pg_restore --list ;;
    docker) compose exec -T postgres pg_restore --list ;;
  esac
}

# Mantém os arquivos dos N dias mais recentes (vários backups no mesmo dia
# contam como um dia só, para um backup manual não empurrar um diário fora).
podar_diarios() {
  local dir="$1" manter="$2" corte f nome dia
  local -a dias
  mapfile -t dias < <(find "$dir" -maxdepth 1 -type f -name 'kondify_*.dump*' -printf '%f\n' \
                        | sed -n 's/^kondify_\([0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}\)_.*\.dump\(\.age\)\{0,1\}$/\1/p' \
                        | sort -u -r)
  (( ${#dias[@]} > manter )) || return 0
  corte="${dias[manter-1]}"
  for f in "$dir"/kondify_*.dump*; do
    [[ -e "$f" ]] || continue
    nome="$(basename "$f")"; dia="${nome:8:10}"
    if [[ "$dia" < "$corte" ]]; then rm -f -- "$f"; log "removido (retenção diária): $nome"; fi
  done
}

# Mantém os N arquivos mais recentes (nomes ordenáveis por data).
podar_por_quantidade() {
  local dir="$1" manter="$2" i
  local -a arquivos
  mapfile -t arquivos < <(find "$dir" -maxdepth 1 -type f -name 'kondify_*.dump*' | sort)
  local total=${#arquivos[@]}
  (( total > manter )) || return 0
  for (( i = 0; i < total - manter; i++ )); do
    rm -f -- "${arquivos[i]}"; log "removido (retenção semanal): $(basename "${arquivos[i]}")"
  done
}

# ---------------------------------------------------------------------------
[[ "$KEEP_DAILY" =~ ^[1-9][0-9]*$ && "$KEEP_WEEKLY" =~ ^[1-9][0-9]*$ ]] \
  || fail "KEEP_DAILY e KEEP_WEEKLY precisam ser inteiros positivos"
if [[ -n "$CHAVE" ]]; then
  [[ "$CHAVE" =~ ^age1[0-9a-z]{58}$ ]] || fail "BACKUP_CHAVE_PUBLICA não é uma chave pública age (age1...)"
  command -v age >/dev/null 2>&1 || fail "age não instalado (o setup-host.sh e a imagem do worker instalam)"
  EXT=".age"; CIFRADO=sim
else
  log "AVISO: BACKUP_CHAVE_PUBLICA vazia: backup SEM cifra (preencha no .env; docs/DEPLOY.md)"
  EXT=""; CIFRADO=nao
fi

# cifrar ORIGEM DESTINO: grava DESTINO cifrado com age (ou copia, sem chave) e apaga ORIGEM.
cifrar() {
  if [[ -n "$CHAVE" ]]; then
    age -r "$CHAVE" -o "$2" "$1" || return 1
    rm -f -- "$1"
  else
    mv -f -- "$1" "$2"
  fi
}
mkdir -p "$BACKUP_DIR/diario" "$BACKUP_DIR/semanal" \
  || fail "não foi possível criar $BACKUP_DIR (dono deve ser 1000:1000)"
[[ -w "$BACKUP_DIR/diario" ]] || fail "sem permissão de escrita em $BACKUP_DIR/diario"

if command -v flock >/dev/null 2>&1; then
  exec 9>"$BACKUP_DIR/.backup.lock"
  flock -n 9 || fail "já existe um backup em andamento"
fi

CARIMBO="$(date '+%Y-%m-%d_%H%M%S')"
SEMANA="$(date '+%G-W%V')"
DESTINO="$BACKUP_DIR/diario/kondify_${CARIMBO}.dump${EXT}"
TEMP="$BACKUP_DIR/diario/.kondify_${CARIMBO}.parcial"
trap 'rm -f -- "$TEMP" "$TEMP.tar"' EXIT

log "início (modo $MODO) -> $DESTINO"
inicio=$SECONDS
fazer_dump > "$TEMP" || fail "pg_dump falhou"
[[ -s "$TEMP" ]] || fail "o dump saiu vazio"

INDICE="$(listar_dump < "$TEMP")" || fail "o arquivo gerado não é um dump válido (pg_restore --list falhou)"
TABELAS="$(grep -c ' TABLE DATA ' <<<"$INDICE" || true)"
cifrar "$TEMP" "$DESTINO" || fail "não consegui cifrar o dump com age"

SEMANAL="$BACKUP_DIR/semanal/kondify_${SEMANA}.dump${EXT}"
# O backup do deploy não vira semanal: no primeiro deploy ele é o banco ainda vazio.
if [[ "${BACKUP_SEMANAL:-1}" == 1 && ! -e "$SEMANAL" ]]; then
  ln -- "$DESTINO" "$SEMANAL" 2>/dev/null || cp -p -- "$DESTINO" "$SEMANAL"
  log "cópia semanal: $(basename "$SEMANAL")"
fi

podar_diarios "$BACKUP_DIR/diario" "$KEEP_DAILY"
podar_por_quantidade "$BACKUP_DIR/semanal" "$KEEP_WEEKLY"

# Uploads (auditoria PIE R5-03 do Fuse Aprova): sem eles, o banco restaurado aponta para
# anexos que não existem.
# Um por dia (o do deploy e o das 04:15 se sobrescrevem), mantém os KEEP_DAILY dias mais
# recentes. S-09 (R5-11): falha aqui = backup com falha (código 3), com o ULTIMO_BACKUP gravado
# (o dump do banco está salvo e validado) e marcado `arquivos=falhou`. O deploy, que não pode
# travar por isso, passa BACKUP_ARQUIVOS_FALHA=aviso e recebe só o aviso, como antes.
ARQUIVOS_ESTADO=ausente
if [[ -d "$ARQUIVOS_DIR" ]]; then
  mkdir -p "$BACKUP_DIR/arquivos"
  ARQ="$BACKUP_DIR/arquivos/kondify_arquivos_$(date '+%Y-%m-%d').tar.gz${EXT}"
  rc=0
  tar -czf "$TEMP.tar" -C "$ARQUIVOS_DIR" . 2>/dev/null || rc=$?
  # tar 1 = "arquivo mudou durante a leitura" (upload no meio): o pacote é utilizável.
  if (( rc <= 1 )) && [[ -s "$TEMP.tar" ]] && cifrar "$TEMP.tar" "$ARQ"; then
    log "arquivos: $(basename "$ARQ") ($(du -h "$ARQ" | cut -f1))"
    ARQUIVOS_ESTADO=ok
  else
    rm -f -- "$TEMP.tar"
    log "ERRO: falha ao compactar $ARQUIVOS_DIR (tar $rc); o dump do banco foi salvo"
    ARQUIVOS_ESTADO=falhou
  fi
  mapfile -t antigos < <(find "$BACKUP_DIR/arquivos" -maxdepth 1 -type f -name 'kondify_arquivos_*.tar.gz*' \
                           | sort -r | tail -n +"$(( KEEP_DAILY + 1 ))")
  for f in "${antigos[@]}"; do rm -f -- "$f"; log "removido (retenção de arquivos): $(basename "$f")"; done
  find "$BACKUP_DIR/arquivos" -maxdepth 1 -type f -name '*.parcial' -delete 2>/dev/null || true
else
  log "aviso: $ARQUIVOS_DIR não existe; uploads fora do backup"
fi

# <data ISO> <dump> arquivos=<ok|falhou|ausente> cifrado=<sim|nao> (lido pelo /super/saude).
printf '%s %s arquivos=%s cifrado=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S%:z')" "$DESTINO" "$ARQUIVOS_ESTADO" "$CIFRADO" > "$BACKUP_DIR/ULTIMO_BACKUP"
TAMANHO="$(du -h "$DESTINO" | cut -f1)"
if [[ "$ARQUIVOS_ESTADO" == falhou && "${BACKUP_ARQUIVOS_FALHA:-erro}" != aviso ]]; then
  log "ERRO: banco salvo ($(basename "$DESTINO"), $TAMANHO), mas os arquivos falharam" >&2
  exit 3
fi
log "ok: $(basename "$DESTINO") ($TAMANHO, $TABELAS tabelas com dados, arquivos=$ARQUIVOS_ESTADO, cifrado=$CIFRADO, $(( SECONDS - inicio ))s)"
