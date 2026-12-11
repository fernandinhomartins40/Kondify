#!/usr/bin/env bash
# =============================================================================
# Kondify: cópia dos backups para FORA da VPS (lição R1-14, ACEITE 30)
#
# Roda numa máquina que NÃO é a VPS (o computador do dono ou outro servidor) e PUXA os backups:
# a VPS não guarda nenhuma credencial do lugar da cópia. Só arquivos cifrados (.age) saem da
# VPS; se o último backup não foi cifrado, nada é copiado e a saída é 2.
#
# Uso (cron diário na máquina da cópia, por exemplo às 06:00):
#   bash copia-externa.sh --origem root@IP_DA_VPS:/root/kondify/backups/ --destino ~/backups-kondify
#   bash copia-externa.sh ... --identidade ~/kondify-backup.txt   # também abre o dump mais novo
#
# O que faz:
#   1. lê o ULTIMO_BACKUP da origem e recusa backup sem cifra (cifrado=nao);
#   2. copia só *.age de diario/, semanal/ e arquivos/ (nunca apaga nada no destino);
#   3. confere que cada arquivo no destino é um arquivo age (cabeçalho age-encryption.org/v1);
#   4. com --identidade, decifra o dump mais novo para /dev/null (prova que a cópia restaura;
#      a chave privada nunca vai para a VPS);
#   5. grava na origem o recibo ULTIMA_COPIA_EXTERNA, que o /super/saude mostra.
#
# Saída: 0 ok; 1 erro; 2 último backup sem cifra (preencha BACKUP_CHAVE_PUBLICA na VPS).
# Para SSH com porta ou chave próprias, use a variável RSYNC_RSH (ex.: "ssh -p 2222 -i chave").
# =============================================================================
set -Eeuo pipefail
umask 077

log()  { printf '[copia-externa %s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
fail() { log "ERRO: $*" >&2; exit "${2:-1}"; }

ORIGEM="" DESTINO="" IDENTIDADE=""
while (($#)); do
  case "$1" in
    --origem) ORIGEM="${2:-}"; shift 2 ;;
    --destino) DESTINO="${2:-}"; shift 2 ;;
    --identidade) IDENTIDADE="${2:-}"; shift 2 ;;
    *) fail "opção desconhecida: $1 (use --origem, --destino e, se quiser, --identidade)" ;;
  esac
done
[[ -n "$ORIGEM" && -n "$DESTINO" ]] || fail "informe --origem (pasta de backups da VPS) e --destino (pasta local)"
ORIGEM="${ORIGEM%/}/"
command -v rsync >/dev/null 2>&1 || fail "rsync não instalado"
if [[ -n "$IDENTIDADE" ]]; then
  [[ -r "$IDENTIDADE" ]] || fail "não consigo ler a identidade age em $IDENTIDADE"
  command -v age >/dev/null 2>&1 || fail "age não instalado"
fi
mkdir -p "$DESTINO"
TEMP="$(mktemp -d)"
trap 'rm -rf -- "$TEMP"' EXIT

# 1. O último backup foi cifrado?
rsync -q "${ORIGEM}ULTIMO_BACKUP" "$TEMP/ULTIMO_BACKUP" 2>/dev/null \
  || fail "não achei ULTIMO_BACKUP em $ORIGEM (o backup já rodou?)"
read -r DATA_BACKUP _ <"$TEMP/ULTIMO_BACKUP" || true
grep -q 'cifrado=sim' "$TEMP/ULTIMO_BACKUP" \
  || fail "o último backup ($DATA_BACKUP) não está cifrado: preencha BACKUP_CHAVE_PUBLICA na VPS. Nada foi copiado." 2

# 2. Só .age, sem apagar nada no destino. A lista de mudanças vira a lista do passo 3.
log "copiando de $ORIGEM para $DESTINO ..."
rsync -a --prune-empty-dirs --out-format='%n' \
  --include='diario/' --include='semanal/' --include='arquivos/' \
  --include='diario/*.age' --include='semanal/*.age' --include='arquivos/*.age' \
  --exclude='*' "$ORIGEM" "$DESTINO/" >"$TEMP/novos" \
  || fail "o rsync falhou"

# 3. Cada arquivo do destino é mesmo um arquivo age (os antigos também: um arquivo ruim copiado
#    numa rodada anterior continua barrando a cópia até alguém olhar).
novos="$(grep -c '\.age$' "$TEMP/novos" || true)"
while IFS= read -r -d '' arq; do
  [[ "$(head -c 21 -- "$arq")" == 'age-encryption.org/v1' ]] \
    || fail "${arq#"$DESTINO"/} não é um arquivo age; confira a origem antes da próxima cópia"
done < <(find "$DESTINO" -type f -name '*.age' -print0)
total="$(find "$DESTINO" -type f -name '*.age' | wc -l)"
log "arquivos novos: $novos; total no destino: $total"
(( total > 0 )) || fail "nenhum arquivo .age no destino"

# 4. A cópia abre com a chave do dono?
RESTAURA=nao_testado
if [[ -n "$IDENTIDADE" ]]; then
  mais_novo="$(find "$DESTINO/diario" -type f -name 'kondify_*.dump.age' | sort | tail -n 1)"
  [[ -n "$mais_novo" ]] || fail "nenhum dump cifrado em $DESTINO/diario"
  age -d -i "$IDENTIDADE" -o /dev/null "$mais_novo" \
    || fail "a chave não abre $(basename "$mais_novo"): confira se é a privada da BACKUP_CHAVE_PUBLICA"
  RESTAURA=ok
  log "decifrado com sucesso: $(basename "$mais_novo")"
fi

# 5. Recibo na origem (lido pelo /super/saude): <data ISO> arquivos=<total> decifra=<ok|nao_testado>
printf '%s arquivos=%s decifra=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S%:z')" "$total" "$RESTAURA" >"$TEMP/recibo"
rsync -q "$TEMP/recibo" "${ORIGEM}ULTIMA_COPIA_EXTERNA" \
  || fail "copiei, mas não consegui gravar o recibo ULTIMA_COPIA_EXTERNA na origem"
log "ok: cópia externa em dia (backup de $DATA_BACKUP)"
