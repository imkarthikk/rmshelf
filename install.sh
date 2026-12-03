#!/bin/sh
# rmshelf installer: curl -fsSL https://raw.githubusercontent.com/imkarthikk/rmshelf/master/install.sh | sh
# Non-interactive: RMSHELF_YES=1 RMSHELF_EMAIL=.. RMSHELF_PASSWORD=.. [RMSHELF_PORT=3100] [RMSHELF_DOMAIN=..] [RMSHELF_BINARY=/path] sh install.sh
#   S3 blobs: RMSHELF_STORAGE=s3 RMSHELF_S3_ENDPOINT=.. RMSHELF_S3_BUCKET=.. RMSHELF_S3_KEY=.. RMSHELF_S3_SECRET=.. [RMSHELF_S3_REGION=auto] [RMSHELF_S3_PATH_STYLE=true] [RMSHELF_S3_PREFIX=folder/]
# Pure POSIX sh + ANSI. Honors NO_COLOR and TERM=dumb. Verbose output goes to /tmp/rmshelf-install.log.
set -eu
# shellcheck disable=SC3040 # pipefail where the shell has it (bash, dash >= 0.5.11)
(set -o pipefail) 2>/dev/null && set -o pipefail

REPO=imkarthikk/rmshelf
BIN=/usr/local/bin/rmshelf
ENV_FILE=/etc/rmshelf.env
UNIT=/etc/systemd/system/rmshelf.service
DATADIR=/var/lib/rmshelf
LOG=/tmp/rmshelf-install.log
STEPS="Admin Network Storage Review Install Done"

# --- terminal -------------------------------------------------------------
setup_term() {
  YES=${RMSHELF_YES:-0} INTER=0 FANCY=0 T=${TERM:-dumb}
  if [ "$YES" != 1 ] && (: </dev/tty) 2>/dev/null; then INTER=1; fi
  if [ "$INTER" = 1 ] && [ -t 1 ] && [ "$T" != dumb ]; then FANCY=1; fi
  ESC=$(printf '\033') NL='
' DEL=$(printf '\177') BS=$(printf '\b') CU=$(printf '\025')
  B='' D='' N='' RED='' GRN='' YEL='' ACC='' EL='' SC='' RC=''
  if [ "$T" != dumb ] && [ -t 1 ]; then
    B="${ESC}[1m" D="${ESC}[2m" N="${ESC}[0m"
    if [ -z "${NO_COLOR:-}" ]; then
      RED="${ESC}[31m" GRN="${ESC}[32m" YEL="${ESC}[33m" ACC="${ESC}[34m"
      case $T in *256*) ACC="${ESC}[38;5;27m" ;; esac
      case ${COLORTERM:-} in truecolor | 24bit) ACC="${ESC}[38;2;0;97;254m" ;; esac
    fi
  fi
  [ "$FANCY" = 0 ] || EL="${ESC}[K" SC="${ESC}7" RC="${ESC}8"
  case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} in
    *[Uu][Tt][Ff]-8* | *[Uu][Tt][Ff]8*)
      G_OK=✓ G_X=✗ G_DOT=• G_ACT=◆ G_FIN=◇ G_BAR=│ G_END=└ G_ON=● G_OFF=○ G_CUR=◉ G_MID=· G_ELL=…
      H=─ HH=━ BX='╭╮╰╯─│' KEYS='↑/↓' SPIN='⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏' LOGO1='▐▛▀▜▌' LOGO2='▐▙▄▟▌' ;;
    *)
      G_OK=+ G_X=x G_DOT='*' G_ACT='>' G_FIN='+' G_BAR='|' G_END="'" G_ON='(*)' G_OFF='( )' G_CUR='@' G_MID='-' G_ELL='...'
      H=- HH='=' BX='++++-|' KEYS='up/down' SPIN='| / - \' LOGO1='[==]' LOGO2='[==]' ;;
  esac
  COLS=$( (stty size </dev/tty) 2>/dev/null | awk '{print $2}') || true
  [ -n "$COLS" ] && [ "$COLS" -gt 0 ] 2>/dev/null || COLS=$(tput cols 2>/dev/null) || COLS=80
  [ "$COLS" -le 100 ] || COLS=100
}

out() { printf '%s%s\n' "$*" "$EL"; }
dots() { _d='' _i=0; while [ "$_i" -lt "$1" ] && [ "$_i" -lt $((COLS - 24)) ]; do _d=$_d$G_DOT _i=$((_i + 1)); done; printf '%s' "$_d"; }
restore_term() {
  [ -z "${STTY:-}" ] || stty "$STTY" </dev/tty 2>/dev/null || true
  STTY=
  if [ "${ALT:-0}" = 1 ]; then printf '%s[?1049l' "$ESC" >/dev/tty; ALT=0; fi
  [ "$FANCY" = 0 ] || printf '%s[?25h' "$ESC" >/dev/tty
}
die() { restore_term; printf '%s%s %s%s\n' "$RED" "$G_X" "$*" "$N" >&2; exit 1; }
cleanup() {
  if [ -n "${JOB:-}" ]; then pkill -P "$JOB" 2>/dev/null || true; kill "$JOB" 2>/dev/null || true; fi
  restore_term
  rm -rf "${TMP:-/nonexistent}"
}
on_int() {
  restore_term
  if [ "${STAGE:-}" = install ]; then
    printf '\n\n  %sStopped.%s Run the installer again to finish. It keeps your secret and data.\n\n' "$YEL" "$N"
  else
    printf '\n  %sCancelled.%s Nothing was changed.\n\n' "$D" "$N"
  fi
  exit 130
}

# --- drawing --------------------------------------------------------------
header() {
  out ""
  out "  ${ACC}${LOGO1}${N}  ${B}rmshelf${N}  ${D}${VERSION}${N}"
  out "  ${ACC}${LOGO2}${N}  ${D}Your reMarkable library, on your own server.${N}"
}
stepper() {
  _i=0 _r='' _name=''
  for _s in $STEPS; do
    _i=$((_i + 1))
    if [ "$_i" -lt "$STEP" ]; then _g="$ACC$G_FIN$N" _l="$D$_s$N" _c="$ACC$HH$HH$N"
    elif [ "$_i" -eq "$STEP" ]; then _g="$ACC$G_CUR$N" _l="$B$_s$N" _c="$D$H$H$N" _name=$_s
    else _g="$D$G_OFF$N" _l="$D$_s$N" _c="$D$H$H$N"; fi
    [ "$_i" -eq 1 ] || { [ "$COLS" -ge 78 ] && _r="$_r $_c " || _r="$_r$_c$_c"; }
    [ "$COLS" -ge 78 ] && _r="$_r$_g $_l" || _r="$_r$_g"
  done
  out "  ${D}Step $STEP of 6 ${G_MID}${N} ${B}${_name}${N}"
  out "  $_r"
}
# begin N: start a wizard step. Fancy mode redraws the whole screen per field.
begin() {
  STEP=$1 DONE=''
  [ "$FANCY" = 1 ] || [ "$INTER" = 0 ] || printf '\n%s== Step %s of 6: %s ==%s\n' "$B" "$1" "$(echo "$STEPS" | cut -d' ' -f"$1")" "$N"
}
frame() {
  printf '%s[H' "$ESC"
  header; out ""; stepper; out ""
  printf '%s%s[J' "$DONE" "$ESC"
}
# record LABEL VALUE: a finished field, drawn above the active one.
record() { DONE="$DONE  $ACC$G_FIN$N  $D$1$N$EL$NL  $D$G_BAR$N  $2$EL$NL  $D$G_BAR$N$EL$NL"; }
field() { # label help error
  out "  ${ACC}${G_ACT}${N}  ${B}$1${N}"
  [ -z "$2" ] || out "  ${ACC}${G_BAR}${N}  ${D}$2${N}"
  out ""
  if [ -n "$3" ]; then printf '  %s%s  %s %s%s%s' "$RED" "$G_END" "$G_X" "$3" "$N" "$EL"; else printf '  %s%s%s%s' "$ACC" "$G_END" "$N" "$EL"; fi
  printf '%s[1A' "$ESC"
}
# key: one read from the raw tty (a whole escape sequence or paste). EOF means the terminal is gone.
key() { K=$(dd bs=64 count=1 2>/dev/null </dev/tty; printf x); K=${K%x}; [ -n "$K" ] || exit 1; }
strength() {
  [ ${#1} -ge 8 ] || { printf '%s%s too short%s' "$D" "$G_MID" "$N"; return; }
  _p=0
  case $1 in *[a-z]*) case $1 in *[A-Z]*) _p=$((_p + 1)) ;; esac ;; esac
  case $1 in *[0-9]*) _p=$((_p + 1)) ;; esac
  case $1 in *[!a-zA-Z0-9]*) _p=$((_p + 1)) ;; esac
  [ ${#1} -lt 14 ] || _p=$((_p + 1))
  case $_p in 0 | 1) printf '%s%s%s %sweak%s' "$D" "$G_MID" "$N" "$RED" "$N" ;; 2) printf '%s%s%s %sfair%s' "$D" "$G_MID" "$N" "$YEL" "$N" ;; *) printf '%s%s%s %sstrong%s' "$D" "$G_MID" "$N" "$GRN" "$N" ;; esac
}
# edit PLACEHOLDER MASK: line editor on the raw tty, edits $buf. MASK 1 = dots + strength, 2 = dots.
# shortcut: append-only with backspace and ^U, a UTF-8 char needs one backspace per byte. Enough for these fields.
edit() {
  while :; do
    if [ -n "$buf" ]; then
      _h=''
      case $2 in
        0) _s=$buf; [ ${#_s} -lt $((COLS - 8)) ] || _s="$G_ELL$(printf '%s' "$buf" | tail -c $((COLS - 12)))" ;;
        1) _s=$(dots ${#buf}) _h="  $(strength "$buf")" ;;
        *) _s=$(dots ${#buf}) ;;
      esac
      printf '\r  %s%s%s  %s%s%s%s%s' "$ACC" "$G_BAR" "$N" "$_s" "$SC" "$_h" "$EL" "$RC"
    else
      printf '\r  %s%s%s  %s%s%s%s%s%s' "$ACC" "$G_BAR" "$N" "$SC" "$D" "$1" "$N" "$EL" "$RC"
    fi
    key
    case $K in "$ESC"*) continue ;; esac
    while [ -n "$K" ]; do
      _c=${K%"${K#?}"} K=${K#?}
      case $_c in
        "$NL") return ;;
        "$DEL" | "$BS") buf=${buf%?} ;;
        "$CU") buf='' ;;
        [[:cntrl:]]) ;;
        *) buf=$buf$_c ;;
      esac
    done
  done
}

# --- prompts --------------------------------------------------------------
# ask VAR LABEL HELP DEFAULT VALIDATOR [MASK]: env presets skip the prompt unless EDIT=1.
ask() {
  eval "_cur=\${$1:-}"
  _m=${6:-0} ERR=${PENDING:-} PENDING=''
  if [ "$INTER" = 0 ] || { [ -n "$_cur" ] && [ "$EDIT" = 0 ] && [ -z "$ERR" ]; }; then
    V=${_cur:-$4} ERR=''
    "$5" "$V"
    if [ -z "$ERR" ]; then eval "$1=\$V"; [ "$_m" = 0 ] && record "$2" "$V" || record "$2" "$(dots 8)"; return; fi
    [ "$INTER" = 1 ] || die "$2: $ERR"
  fi
  _def=${_cur:-$4} buf=''
  [ "$_m" = 0 ] && _ph=$_def || { [ -z "$_def" ] && _ph='' || _ph="$(dots 8)  enter keeps it"; }
  while :; do
    if [ "$FANCY" = 1 ]; then
      frame; field "$2" "$3" "$ERR"; edit "$_ph" "$_m"
    else
      [ -z "$ERR" ] || printf '  %s%s %s%s\n' "$RED" "$G_X" "$ERR" "$N"
      [ -z "$3" ] || printf '  %s%s%s\n' "$D" "$3" "$N"
      printf '%s%s%s%s: ' "$B" "$2" "$N" "${_ph:+ [$_ph]}"
      [ "$_m" = 0 ] || stty -echo </dev/tty
      read -r buf </dev/tty || buf=''
      [ "$_m" = 0 ] || { stty echo </dev/tty; echo; }
    fi
    V=${buf:-$_def} ERR=''
    "$5" "$V"
    [ -n "$ERR" ] || break
  done
  eval "$1=\$V"
  [ "$_m" = 0 ] && record "$2" "$V" || record "$2" "$(dots 8)"
}
# choose VAR DEFAULT LABEL "Option|hint"...: VAR = picked index. Arrow keys, j/k, digits, Enter.
choose() {
  _v=$1 _sel=$2 _lab=$3; shift 3
  _w=0; for _o; do _l=${_o%%|*}; [ ${#_l} -le "$_w" ] || _w=${#_l}; done
  if [ "$FANCY" = 1 ]; then
    frame; out "  ${ACC}${G_ACT}${N}  ${B}${_lab}${N}"
    printf '%s[?25l' "$ESC"
    _first=1
    while :; do
      [ "$_first" = 1 ] || printf '\r%s[%sA' "$ESC" "$#"
      _first=0 _i=0
      for _o; do
        _i=$((_i + 1)) _l=${_o%%|*} _h=${_o#*|}
        [ "$COLS" -ge 60 ] || _h=''
        if [ "$_i" = "$_sel" ]; then
          printf "  %s%s%s  %s%s%s %s%-${_w}s%s  %s%s%s%s\n" "$ACC" "$G_BAR" "$N" "$ACC" "$G_ON" "$N" "$B" "$_l" "$N" "$D" "$_h" "$N" "$EL"
        else
          printf "  %s%s%s  %s%s %-${_w}s  %s%s%s\n" "$ACC" "$G_BAR" "$N" "$D" "$G_OFF" "$_l" "$_h" "$N" "$EL"
        fi
      done
      printf '  %s%s%s  %s%s move %s enter select %s 1-%s pick%s%s' "$ACC" "$G_END" "$N" "$D" "$KEYS" "$G_MID" "$G_MID" "$#" "$N" "$EL"
      key
      case $K in
        "${ESC}[A" | "${ESC}OA" | k) _sel=$((_sel > 1 ? _sel - 1 : $#)) ;;
        "${ESC}[B" | "${ESC}OB" | j) _sel=$((_sel < $# ? _sel + 1 : 1)) ;;
        [1-9]) [ "$K" -gt $# ] || { _sel=$K; break; } ;;
        *"$NL"*) break ;;
      esac
    done
    printf '%s[?25h' "$ESC"
  else
    printf '%s%s%s\n' "$B" "$_lab" "$N"
    _i=0; for _o; do _i=$((_i + 1)); printf "  %s) %-${_w}s  %s%s%s\n" "$_i" "${_o%%|*}" "$D" "${_o#*|}" "$N"; done
    while :; do
      printf 'Choose 1-%s [%s]: ' "$#" "$_sel"
      read -r _a </dev/tty || _a=''
      case ${_a:-$_sel} in [1-9]) [ "${_a:-$_sel}" -gt $# ] || { _sel=${_a:-$_sel}; break; } ;; esac
      printf '  %s%s Type a number from 1 to %s.%s\n' "$RED" "$G_X" "$#" "$N"
    done
  fi
  eval "$_v=\$_sel"
  _i=0; for _o; do _i=$((_i + 1)); [ "$_i" != "$_sel" ] || record "$_lab" "${_o%%|*}"; done
}

# --- validators: read $1, may rewrite V, set ERR ----------------------------
v_req() { [ -n "$1" ] || ERR="This is required."; }
v_port() {
  case $1 in '' | *[!0-9]*) ERR="Use a number from 1 to 65535."; return ;; esac
  [ ${#1} -le 5 ] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ] || { ERR="Use a number from 1 to 65535."; return; }
  V=$(($1))
  [ "$V" != "$OLDPORT" ] || return 0
  _rc=0; curl -s -m 2 -o /dev/null "http://127.0.0.1:$V/" || _rc=$?
  [ "$_rc" != 7 ] || return 0
  # A running rmshelf on that port is the one we upgrade.
  [ "$(curl -s -m 2 "http://127.0.0.1:$V/health" || true)" = ok ] || ERR="Port $V is in use. Pick another one."
}
v_email() {
  case $1 in
    '') ERR="This is required." ;;
    *[[:space:]]* | *@*@* | @* | *@) ERR="That does not look like an email address." ;;
    *@*) ;;
    *) ERR="That does not look like an email address." ;;
  esac
}
v_pw() { [ -n "$1" ] || { ERR="This is required."; return; }; [ "$INTER" = 0 ] || [ ${#1} -ge 8 ] || ERR="Use at least 8 characters."; }
v_domain() {
  V=${1#http://} V=${V#https://} V=${V%%/*}
  case $V in '' | *[!A-Za-z0-9.-]* | .* | *. | *..*) ERR="Use a host name like shelf.example.com." ;; *.*) ;; *) ERR="Use a host name like shelf.example.com." ;; esac
}
v_url() { case $1 in http://?* | https://?*) V=${1%/} ;; *) ERR="Start with https:// (or http://)." ;; esac; }
v_bool() { case $1 in true | false) ;; *) ERR="Use true or false." ;; esac; }
v_prefix() { case /$1/ in *[[:cntrl:]]* | */../* | */./*) ERR="Use a plain folder name, for example rmshelf/." ;; esac; }

# --- wizard ---------------------------------------------------------------
w_admin() {
  begin 1
  ask EMAIL "Admin email" "You sign in to the web UI with this." "" v_email
  if [ "$INTER" = 0 ] || { [ -n "$PASSWORD" ] && [ "$EDIT" = 0 ]; }; then
    [ -n "$PASSWORD" ] || die "RMSHELF_PASSWORD is required in non-interactive mode."
    record "Admin password" "$(dots 8)"; return
  fi
  _keep=$DONE
  while :; do
    DONE=$_keep P1='' P2=''
    ask P1 "Admin password" "At least 8 characters." "$PASSWORD" v_pw 1
    [ "$P1" != "$PASSWORD" ] || break
    ask P2 "Confirm password" "Type it once more." "" v_req 2
    [ "$P1" != "$P2" ] || break
    PENDING="Passwords do not match. Enter both again."
  done
  PASSWORD=$P1 DONE=$_keep
  record "Admin password" "$(dots 8)"
}
w_network() {
  begin 2
  ask PORT "Port" "rmshelf listens on this port." "${OLDPORT:-3100}" v_port
  if [ "$INTER" = 1 ] && { [ -z "$DOMAIN" ] || [ "$EDIT" = 1 ]; }; then
    _d=1; [ -z "$DOMAIN" ] || _d=2
    choose NET "$_d" "How will you reach it?" "LAN only|http://${IP:-localhost}:$PORT" "My own domain|HTTPS through your reverse proxy"
    if [ "$NET" = 1 ]; then DOMAIN=''; else ask DOMAIN "Domain" "Point its DNS at this server first." "" v_domain; fi
  elif [ -n "$DOMAIN" ]; then
    ask DOMAIN "Domain" "" "" v_domain
  fi
  URL="http://${IP:-localhost}:$PORT"
  [ -z "$DOMAIN" ] || URL="https://$DOMAIN"
}
w_storage() {
  begin 3
  if [ "$INTER" = 1 ] && { [ -z "$STORAGE" ] || [ "$EDIT" = 1 ]; }; then
    _d=1; [ "$STORAGE" != s3 ] || _d=2
    choose ST "$_d" "Where should files live?" "Local disk|$DATADIR on this server" "S3 or R2|Any S3-compatible bucket"
    STORAGE=local; [ "$ST" = 1 ] || STORAGE=s3
  else
    STORAGE=${STORAGE:-local}
    case $STORAGE in local | s3) record "Where should files live?" "$STORAGE" ;; *) die "Blob storage must be local or s3." ;; esac
  fi
  [ "$STORAGE" = s3 ] || return 0
  ask S3_ENDPOINT "S3 endpoint" "R2: https://<account>.r2.cloudflarestorage.com" "" v_url
  ask S3_BUCKET "Bucket" "" "" v_req
  ask S3_KEY "Access key ID" "" "" v_req
  ask S3_SECRET "Secret access key" "" "" v_req 2
  ask S3_REGION "Region" "R2 uses auto." auto v_req
  ask S3_PREFIX "Folder in the bucket (optional)" "Share one bucket between several servers. Leave empty for the bucket root." "" v_prefix
  if [ "$INTER" = 1 ] && { [ -z "$S3_PATH_STYLE" ] || [ "$EDIT" = 1 ]; }; then
    _d=1; [ "$S3_PATH_STYLE" != false ] || _d=2
    choose PS "$_d" "URL style" "Path-style|R2, MinIO, most self-hosted" "Virtual-hosted|AWS S3"
    S3_PATH_STYLE=true; [ "$PS" = 1 ] || S3_PATH_STYLE=false
  else
    ask S3_PATH_STYLE "Path-style URLs" "" true v_bool
  fi
}
summary() { # LABEL|VALUE rows
  echo "Admin|$EMAIL"
  echo "Password|$(dots 8)"
  echo "Open at|$URL"
  [ -z "$DOMAIN" ] || echo "|http://${IP:-localhost}:$PORT on your network"
  if [ "$STORAGE" = s3 ]; then echo "Storage|S3 bucket $S3_BUCKET${S3_PREFIX:+, folder $S3_PREFIX}"; echo "|$S3_ENDPOINT ($S3_REGION)"; echo "S3 secret|$(dots 8)"; else echo "Storage|Local disk, $DATADIR"; fi
  echo "Binary|$SRC_DESC"
  [ ! -f "$ENV_FILE" ] || echo "Upgrade|Found an install. Pairings stay."
}
w_review() {
  begin 4
  DONE="  $ACC$G_FIN$N  ${D}Summary$N$EL$NL  $D$G_BAR$N$EL$NL"
  _rail=''; [ "$FANCY" = 0 ] || _rail="$D$G_BAR$N  "
  _rows=$(summary | while IFS='|' read -r _a _b; do printf '  %s%s%-10s%s %s%s\n' "$_rail" "$D" "$_a" "$N" "$_b" "$EL"; done)
  DONE="$DONE$_rows$NL  $D$G_BAR$N$EL$NL"
  if [ "$INTER" = 0 ]; then
    printf '%s\n' "$_rows"; REVIEW=1; return
  fi
  [ "$FANCY" = 1 ] || printf '\n%s\n\n' "$_rows"
  choose REVIEW 1 "Ready to install?" "Install|Write the config and start rmshelf" "Edit|Change an answer" "Cancel|Exit, nothing is written"
}
wizard() {
  EDIT=0
  w_admin; w_network; w_storage
  while :; do
    w_review
    case $REVIEW in
      1) return ;;
      2)
        EDIT=1
        choose SEC 1 "What do you want to change?" "Admin|Email and password" "Network|Port and domain" "Storage|Local disk or S3"
        case $SEC in 1) w_admin ;; 2) w_network ;; 3) w_storage ;; esac
        ;;
      *) restore_term; printf '\n  %sCancelled.%s Nothing was changed.\n\n' "$D" "$N"; exit 0 ;;
    esac
  done
}

# --- install steps (run in the background, output to $LOG) ----------------
fail() { printf '%s' "$*" >"$TMP/why"; exit 1; }
note() { printf '%s' "$*" >"$TMP/note"; }
s_local() { cp "$RMSHELF_BINARY" "$TMP/rmshelf"; $SUDO install -m 755 "$TMP/rmshelf" "$BIN"; }
s_download() { curl -fsSL -o "$TMP/rmshelf" "$DL" || fail "Download failed: $DL"; $SUDO install -m 755 "$TMP/rmshelf" "$BIN"; }
s_build() {
  git clone -q --depth 1 "https://github.com/$REPO.git" "$TMP/src" || fail "git clone failed."
  if command -v pnpm >/dev/null; then (cd "$TMP/src/ui" && pnpm install --frozen-lockfile && pnpm build); else echo "pnpm not found, the build uses the UI it ships with."; fi
  (cd "$TMP/src" && cargo build --release) || fail "cargo build failed."
  $SUDO install -m 755 "$TMP/src/target/release/rmshelf" "$BIN"
}
s_env() {
  printf 'PORT=%s\nDATADIR=%s\nJWT_SECRET_KEY=%s\nSTORAGE_URL=%s\nRUST_LOG=info\n' "$PORT" "$DATADIR" "$SECRET" "$URL" >"$TMP/env"
  [ "$STORAGE" != s3 ] || printf 'STORAGE_BACKEND=s3\nS3_ENDPOINT=%s\nS3_BUCKET=%s\nS3_KEY=%s\nS3_SECRET=%s\nS3_REGION=%s\nS3_PATH_STYLE=%s\n' \
    "$S3_ENDPOINT" "$S3_BUCKET" "$S3_KEY" "$S3_SECRET" "$S3_REGION" "$S3_PATH_STYLE" >>"$TMP/env"
  [ "$STORAGE" != s3 ] || [ -z "$S3_PREFIX" ] || printf 'S3_PREFIX=%s\n' "$S3_PREFIX" >>"$TMP/env"
  $SUDO install -m 600 -o root -g root "$TMP/env" "$ENV_FILE"
  [ -z "$KEPT" ] || note "secret kept"
}
s_unit() {
  cat >"$TMP/unit" <<EOF
[Unit]
Description=rmshelf (self-hosted reMarkable cloud)
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=$BIN
EnvironmentFile=$ENV_FILE
DynamicUser=yes
StateDirectory=rmshelf
Restart=always
RestartSec=2
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
EOF
  $SUDO install -m 644 "$TMP/unit" "$UNIT"
  $SUDO systemctl daemon-reload
  $SUDO systemctl enable -q rmshelf
}
s_start() { $SUDO systemctl restart rmshelf; }
s_health() {
  _n=0
  until curl -fs -o /dev/null "http://127.0.0.1:$PORT/health"; do
    _n=$((_n + 1))
    if [ "$_n" -ge 30 ]; then $SUDO journalctl -u rmshelf -n 12 -o cat --no-pager || true; fail "rmshelf did not answer on port $PORT. See: journalctl -u rmshelf"; fi
    sleep 1
  done
}
json_str() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
s_admin() {
  # Body goes through stdin so the password never shows in the process list.
  _code=$(printf '{"email":"%s","password":"%s"}' "$(json_str "$EMAIL")" "$(json_str "$PASSWORD")" |
    curl -s -o "$TMP/reg" -w '%{http_code}' -H 'Content-Type: application/json' --data-binary @- "http://127.0.0.1:$PORT/ui/api/register")
  case $_code in
    200) ;;
    400) note "already exists, password unchanged" ;;
    *) fail "Admin registration failed (HTTP $_code): $(cat "$TMP/reg")" ;;
  esac
}
mb() { printf '%s.%s' $(($1 / 1048576)) $(($1 * 10 / 1048576 % 10)); }
bar() { # live download progress
  _got=0; [ ! -f "$TMP/rmshelf" ] || _got=$(($(wc -c <"$TMP/rmshelf")))
  _pc=$((_got * 100 / TOTAL)) _f=$((_got * 20 / TOTAL)) _b='' _i=0
  while [ "$_i" -lt 20 ]; do if [ "$_i" -lt "$_f" ]; then _b="$_b$ACC$HH$N"; else _b="$_b$D$H$N"; fi; _i=$((_i + 1)); done
  printf '  %s  %3s%%  %s%s / %s MB%s' "$_b" "$_pc" "$D" "$(mb "$_got")" "$(mb "$TOTAL")" "$N"
}
# step DOING DONE FN: spinner + elapsed time in fancy mode, one plain line otherwise.
step() {
  : >"$TMP/why"; : >"$TMP/note"
  [ -z "$SUDO" ] || [ "$INTER" = 0 ] || sudo -v </dev/tty
  _t0=$(date +%s)
  printf '\n== %s\n' "$1" >>"$LOG"
  "$3" >>"$LOG" 2>&1 &
  JOB=$!
  if [ "$FANCY" = 1 ]; then
    printf '%s[?25l' "$ESC"
    while kill -0 "$JOB" 2>/dev/null; do
      _f=${SPIN%% *} SPIN="${SPIN#* } ${SPIN%% *}"
      _x=''; [ "$3" != s_download ] || [ "$TOTAL" -le 0 ] || _x=$(bar)
      printf '\r  %s%s%s %s%s  %s%ss%s%s' "$ACC" "$_f" "$N" "$1" "$_x" "$D" $(($(date +%s) - _t0)) "$N" "$EL"
      sleep 0.1 2>/dev/null || sleep 1
    done
    printf '%s[?25h' "$ESC"
  fi
  _rc=0; wait "$JOB" || _rc=$?
  JOB='' _el=$(($(date +%s) - _t0)) _note=$(cat "$TMP/note")
  [ "$_el" -ge 1 ] && _el="${_el}s" || _el=''
  if [ "$_rc" = 0 ]; then
    _det=$_note; [ -z "$_el" ] || _det="${_det:+$_det $G_MID }$_el"
    [ -z "$_det" ] || _det=$(printf '%*s%s%s%s' $((34 - ${#2})) '' "$D" "$_det" "$N")
    printf '\r  %s%s%s %s %s%s\n' "$GRN" "$G_OK" "$N" "$2" "$_det" "$EL"
    return
  fi
  _why=$(cat "$TMP/why"); [ -n "$_why" ] || _why="exit code $_rc"
  printf '\r  %s%s %s%s%s\n    %s\n\n' "$RED" "$G_X" "$1" "$N" "$EL" "$_why"
  printf '  %sLast lines of %s:%s\n' "$D" "$LOG" "$N"
  tail -n 12 "$LOG" | cut -c 1-$((COLS - 8)) | sed "s/^/    $D$G_BAR$N /"
  printf '\n'
  exit 1
}
# box: frame stdin lines in a rounded card that fits its content (byte-safe width count).
box() {
  if [ "$FANCY" = 0 ]; then sed '/./s/^/  /'; return; fi
  LC_ALL=C awk -v bx="$BX" -v d="$D" -v n="$N" -v cols="$COLS" '
    function chars(s, t) { t = s; gsub(/\033\[[0-9;]*m/, "", t); gsub(/[\200-\277]/, "", t); return length(t) }
    function part(i) { return substr(bx, (i - 1) * u + 1, u) }
    BEGIN { u = (length(bx) == 6) ? 1 : 3 }
    { l[NR] = $0; w[NR] = chars($0); if (w[NR] > m) m = w[NR] }
    END {
      if (m + 8 > cols) { for (i = 1; i <= NR; i++) print "  " l[i]; exit }
      line = ""; for (i = 0; i < m + 4; i++) line = line part(5)
      print "  " d part(1) line part(2) n
      for (i = 1; i <= NR; i++) printf "  %s%s%s  %s%*s  %s%s%s\n", d, part(6), n, l[i], m - w[i], "", d, part(6), n
      print "  " d part(3) line part(4) n
    }'
}
card() {
  echo ""
  echo "$GRN$G_OK$N ${B}rmshelf is running$N"
  echo ""
  echo "${D}Open      $N$B$URL$N"
  [ -z "$DOMAIN" ] || echo "          ${D}http://${IP:-localhost}:$PORT on your network$N"
  echo "${D}Sign in   $N$EMAIL"
  echo ""
  echo "${B}Pair a tablet$N"
  echo "Open Pair in the web UI, then enter the"
  echo "code it shows on your reMarkable."
  echo ""
  echo "${D}Config    $N$ENV_FILE"
  if [ "$STORAGE" = s3 ]; then echo "${D}Data      $N$DATADIR + s3://$S3_BUCKET"; else echo "${D}Data      $N$DATADIR"; fi
  echo "${D}Log       $N$LOG"
  echo ""
  echo "${D}Status    $N${SUDO:+sudo }systemctl status rmshelf"
  echo "${D}Logs      $N${SUDO:+sudo }journalctl -u rmshelf -f"
  echo "${D}Upgrade   ${N}run this installer again"
  echo ""
}

# --- main -----------------------------------------------------------------
main() {
  setup_term
  [ "$(uname -s)" = Linux ] || die "rmshelf installs on Linux with systemd."
  command -v systemctl >/dev/null || die "systemd is required."
  command -v curl >/dev/null || die "curl is required."
  SUDO=''
  [ "$(id -u)" -eq 0 ] || SUDO=sudo
  [ "$YES" = 1 ] || [ "$INTER" = 1 ] || die "No terminal. Set RMSHELF_YES=1 and the RMSHELF_* variables."
  case $(uname -m) in
    x86_64 | amd64) ARCH=x86_64 ;;
    aarch64 | arm64) ARCH=aarch64 ;;
    *) die "Unsupported CPU: $(uname -m)" ;;
  esac
  TMP=$(mktemp -d) JOB='' STTY='' ALT=0 STAGE=wizard
  trap cleanup EXIT
  trap on_int INT TERM
  rm -f "$LOG" 2>/dev/null || true
  (umask 077 && : >"$LOG") 2>/dev/null || LOG=$TMP/install.log

  # Where the binary comes from. One HEAD request gives the version and the size.
  TOTAL=0 VERSION='' DL="https://github.com/$REPO/releases/latest/download/rmshelf-$ARCH-linux"
  if [ -n "${RMSHELF_BINARY:-}" ]; then
    [ -r "$RMSHELF_BINARY" ] || die "RMSHELF_BINARY is not readable: $RMSHELF_BINARY"
    SRC=local VERSION='local build' SRC_DESC=$RMSHELF_BINARY
  elif _head=$(curl -fsIL -m 8 "$DL" 2>/dev/null | tr -d '\r'); then
    SRC=download
    VERSION=$(printf '%s\n' "$_head" | sed -n 's#^[Ll]ocation: .*/download/\([^/]*\)/.*#\1#p' | head -n 1) || true
    TOTAL=$(printf '%s\n' "$_head" | sed -n 's/^[Cc]ontent-[Ll]ength: *\([0-9]*\).*/\1/p' | tail -n 1) || true
    TOTAL=${TOTAL:-0} VERSION=${VERSION:-latest}
    SRC_DESC="Release $VERSION ($ARCH)"
  else
    command -v cargo >/dev/null || die "No release binary yet, and no cargo to build one. Install Rust (https://rustup.rs) and run again."
    command -v git >/dev/null || die "git is required to build from source."
    SRC=build VERSION='source build' SRC_DESC="Build from source (a few minutes)"
  fi

  IP=$(hostname -I 2>/dev/null | awk '{print $1}') || IP=''
  # Re-run: the old port is the default, and "in use" by our own service is fine.
  OLDPORT=$($SUDO ${SUDO:+-n} sed -n 's/^PORT=//p' "$ENV_FILE" 2>/dev/null) || OLDPORT=''
  PORT=${RMSHELF_PORT:-} DOMAIN=${RMSHELF_DOMAIN:-} EMAIL=${RMSHELF_EMAIL:-} PASSWORD=${RMSHELF_PASSWORD:-}
  STORAGE=${RMSHELF_STORAGE:-} S3_ENDPOINT=${RMSHELF_S3_ENDPOINT:-} S3_BUCKET=${RMSHELF_S3_BUCKET:-} S3_KEY=${RMSHELF_S3_KEY:-}
  S3_SECRET=${RMSHELF_S3_SECRET:-} S3_REGION=${RMSHELF_S3_REGION:-} S3_PATH_STYLE=${RMSHELF_S3_PATH_STYLE:-}
  S3_PREFIX=${RMSHELF_S3_PREFIX:-}

  if [ "$FANCY" = 1 ]; then
    STTY=$(stty -g </dev/tty)
    stty -icanon -echo min 1 time 0 </dev/tty
    printf '%s[?1049h' "$ESC"; ALT=1
    wizard
    restore_term
  elif [ "$INTER" = 1 ]; then
    { printf '%s%s rmshelf installer%s %s%s%s\n' "$B" "$LOGO1" "$N" "$D" "$VERSION" "$N"; wizard; } >/dev/tty
  else
    printf 'rmshelf installer (%s)\n' "$VERSION"
    wizard
  fi

  # --- install: nothing is written before this line ---------------------
  STAGE=install STEP=5
  if [ "$FANCY" = 1 ]; then header; out ""; stepper; out ""; else echo ""; fi
  if [ -n "$SUDO" ] && [ "$INTER" = 1 ]; then
    printf '  %sInstalling needs root. sudo may ask for your password.%s\n' "$D" "$N"
    sudo -v </dev/tty
  fi
  # Keep the existing secret on re-install: a new one would break every tablet pairing.
  SECRET=$($SUDO sed -n 's/^JWT_SECRET_KEY=//p' "$ENV_FILE" 2>/dev/null) || SECRET=''
  KEPT=$SECRET
  [ -n "$SECRET" ] || SECRET=$(openssl rand -hex 32 2>/dev/null || od -An -tx1 -N32 /dev/urandom | tr -d ' \n')

  case $SRC in
    local) step "Installing $RMSHELF_BINARY" "Installed $BIN" s_local ;;
    download) step "Downloading rmshelf $VERSION" "Installed rmshelf $VERSION" s_download ;;
    build) step "Building from source" "Built and installed $BIN" s_build ;;
  esac
  step "Writing $ENV_FILE" "Wrote $ENV_FILE" s_env
  step "Creating rmshelf.service" "Created rmshelf.service" s_unit
  step "Starting rmshelf" "Started rmshelf" s_start
  step "Waiting for rmshelf to answer" "Health check passed" s_health
  step "Creating the admin account" "Admin $EMAIL" s_admin

  STAGE=finished
  [ "$FANCY" = 0 ] || echo ""
  card | box
  if [ -n "$DOMAIN" ]; then
    printf '\n  Point %s%s%s at this server.\n  Then add this to your Caddyfile:\n\n' "$B" "$DOMAIN" "$N"
    printf '    %s {\n        reverse_proxy 127.0.0.1:%s\n    }\n' "$DOMAIN" "$PORT"
  fi
  echo ""
}

main "$@"
