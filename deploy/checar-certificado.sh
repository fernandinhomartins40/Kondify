#!/usr/bin/env bash
# =============================================================================
# Kondify: dias que faltam para o certificado HTTPS vencer (ACEITE 30, P0 dos certificados).
#
# Uso: bash deploy/checar-certificado.sh www.kondify.com.br kondify.com.br
#   PORTA=443 (padrão), LIMITE_AVISO_DIAS=21, LIMITE_FALHA_DIAS=14
#
# O deploy roda `certbot --keep-until-expiring`, que renova com 30 dias de folga, e o timer do
# certbot na VPS faz o mesmo entre deploys. Abaixo de 21 dias a renovação já devia ter rodado
# (aviso); abaixo de 14, falha, e o GitHub avisa o dono pelo workflow agendado.
# Nome que não resolve no DNS é pulado (o domínio pode ainda não apontar para a VPS).
# Saída: 0 ok (ou só avisos); 1 algum certificado perto de vencer, vencido ou ilegível.
# =============================================================================
set -Eeuo pipefail

PORTA="${PORTA:-443}"
AVISO="${LIMITE_AVISO_DIAS:-21}"
FALHA="${LIMITE_FALHA_DIAS:-14}"
(($#)) || { echo "uso: $0 host [host...]" >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo "openssl não instalado" >&2; exit 1; }

# No Actions, ::warning:: e ::error:: viram anotações; fora dele, são só texto.
avisar() { echo "::warning title=Certificado::$*"; }
falhar() { echo "::error title=Certificado::$*"; ruim=1; }

ruim=0
agora="$(date -u +%s)"
for host in "$@"; do
  if ! getent hosts "$host" >/dev/null 2>&1; then
    echo "$host: não resolve no DNS; pulado."
    continue
  fi
  fim="$(openssl s_client -connect "$host:$PORTA" -servername "$host" </dev/null 2>/dev/null \
         | openssl x509 -noout -enddate 2>/dev/null | sed -n 's/^notAfter=//p' || true)"
  if [[ -z "$fim" ]]; then
    falhar "$host: não consegui ler o certificado na porta $PORTA."
    continue
  fi
  vence="$(date -u -d "$fim" +%s)" || { falhar "$host: data de validade ilegível ($fim)."; continue; }
  dias=$(( (vence - agora) / 86400 ))
  if (( vence <= agora )); then
    falhar "$host: o certificado VENCEU em $fim. Na VPS: certbot renew --cert-name kondify.com.br"
  elif (( dias < FALHA )); then
    falhar "$host: o certificado vence em $dias dias ($fim) e a renovação não rodou. Na VPS: systemctl list-timers | grep certbot; certbot renew --cert-name kondify.com.br --dry-run"
  elif (( dias < AVISO )); then
    avisar "$host: o certificado vence em $dias dias ($fim); a renovação automática já devia ter rodado."
  else
    echo "$host: ok, vence em $dias dias ($fim)."
  fi
done
exit "$ruim"
