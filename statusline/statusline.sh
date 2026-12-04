#!/bin/bash
input=$(cat)

MODEL=$(echo "$input" | jq -r '.model.display_name')
EFFORT=$(echo "$input" | jq -r '.effort.level // empty')

CTX_SIZE=$(echo "$input" | jq -r '.context_window.context_window_size // 200000')
CTX_IN=$(echo "$input" | jq -r '.context_window.total_input_tokens // 0')
CTX_OUT=$(echo "$input" | jq -r '.context_window.total_output_tokens // 0')
CTX_TOTAL=$((CTX_IN + CTX_OUT))
CTX_PCT=$(echo "$input" | jq -r '.context_window.used_percentage // 0' | cut -d. -f1)

FIVE_H=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
FIVE_H_RESET=$(echo "$input" | jq -r '.rate_limits.five_hour.resets_at // empty')
WEEK=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')
WEEK_RESET=$(echo "$input" | jq -r '.rate_limits.seven_day.resets_at // empty')

# Hooks receive no rate-limit data. This fills the cache usage/limits.sh reads,
# which saves it a request. Only the terminal draws a status line.
if [ -n "$FIVE_H" ]; then
  mkdir -p ~/.claude/usage
  echo "$input" | jq -c --argjson now "$(date +%s)" '.rate_limits
    | {five_hour: {used_percentage: .five_hour.used_percentage, resets_at: .five_hour.resets_at},
       seven_day: {used_percentage: .seven_day.used_percentage, resets_at: .seven_day.resets_at},
       checked_at: $now}' > ~/.claude/usage/limits.json.tmp \
    && mv ~/.claude/usage/limits.json.tmp ~/.claude/usage/limits.json
fi

DIR=$(echo "$input" | jq -r '.workspace.current_dir')

RESET='\033[0m'
GREEN='\033[32m'
YELLOW='\033[33m'
RED='\033[31m'
CYAN='\033[36m'
DIM='\033[2m'

fmt_tokens() {
  local n=$1
  if [ "$n" -ge 1000 ]; then
    echo "$((n / 1000))k"
  else
    echo "$n"
  fi
}

fmt_ctx_size() {
  local n=$1
  if [ "$n" -ge 1000000 ]; then
    echo "$((n / 1000000))M"
  elif [ "$n" -ge 1000 ]; then
    echo "$((n / 1000))k"
  else
    echo "$n"
  fi
}

color_for_pct() {
  local p=$1
  if [ "$p" -ge 75 ]; then
    echo "$RED"
  elif [ "$p" -ge 50 ]; then
    echo "$YELLOW"
  else
    echo "$RESET"
  fi
}

CTX_TOTAL_FMT=$(fmt_tokens "$CTX_TOTAL")
CTX_SIZE_FMT=$(fmt_ctx_size "$CTX_SIZE")

if [ "$CTX_TOTAL" -gt 500000 ]; then
  CTX_STR="${YELLOW}\xe2\x9a\xa0\xef\xb8\x8f Ctx: ${CTX_TOTAL_FMT}/${CTX_SIZE_FMT} (${CTX_PCT}%)${RESET}"
else
  CTX_STR="Ctx: ${CTX_TOTAL_FMT}/${CTX_SIZE_FMT} (${CTX_PCT}%)"
fi

if [ -n "$FIVE_H" ]; then
  FIVE_H_INT=$(printf '%.0f' "$FIVE_H")
  FIVE_H_COLOR=$(color_for_pct "$FIVE_H_INT")
  # resets_at is unix epoch seconds. Shown as a local clock time; omitted
  # entirely if it is missing or unparseable, rather than printing "()".
  FIVE_H_RESET_STR=""
  if [ -n "$FIVE_H_RESET" ]; then
    RESET_AT=$(date -d "@${FIVE_H_RESET}" +%H:%M 2>/dev/null)
    if [ -n "$RESET_AT" ]; then
      FIVE_H_RESET_STR=" ${DIM}(${RESET_AT})${RESET}"
    fi
  fi
  FIVE_H_STR="${FIVE_H_COLOR}5h: ${FIVE_H_INT}%${RESET}${FIVE_H_RESET_STR}"
else
  FIVE_H_STR="${DIM}5h: n/a${RESET}"
fi

if [ -n "$WEEK" ]; then
  WEEK_INT=$(printf '%.0f' "$WEEK")
  WEEK_COLOR=$(color_for_pct "$WEEK_INT")
  # The weekly window can reset days away, so the weekday goes with the time.
  WEEK_RESET_STR=""
  if [ -n "$WEEK_RESET" ]; then
    WEEK_RESET_AT=$(date -d "@${WEEK_RESET%.*}" '+%a %H:%M' 2>/dev/null)
    if [ -n "$WEEK_RESET_AT" ]; then
      WEEK_RESET_STR=" ${DIM}(${WEEK_RESET_AT})${RESET}"
    fi
  fi
  WEEK_STR="${WEEK_COLOR}Week: ${WEEK_INT}%${RESET}${WEEK_RESET_STR}"
else
  WEEK_STR="${DIM}Week: n/a${RESET}"
fi

EFFORT_STR=""
if [ -n "$EFFORT" ]; then
  # Only "medium" needs shortening. low, high, xhigh and max are already short.
  [ "$EFFORT" = "medium" ] && EFFORT="med"
  EFFORT_STR=" ${EFFORT}"
fi

LINE1="${CYAN}${MODEL}${EFFORT_STR}${RESET} | ${CTX_STR} | ${FIVE_H_STR} | ${WEEK_STR}"

FOLDER="${DIR##*/}"
BRANCH=""
if git -C "$DIR" rev-parse --git-dir > /dev/null 2>&1; then
  BRANCH=$(git -C "$DIR" branch --show-current 2>/dev/null)
fi

# The status line input has no Remote Control field. Claude Code keeps
# sessions/<pid>.json for each running session, and its bridgeSessionId is a
# string while Remote Control is on and null after it stops. This walks up
# from the script to the claude process that owns such a file. With no such
# file, it shows OFF.
REMOTE_STR="\xf0\x9f\x9a\xab ${RED}OFF${RESET} | "
SESSIONS_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/sessions"
pid=$PPID
for _ in 1 2 3 4 5; do
  if [ -f "$SESSIONS_DIR/$pid.json" ]; then
    if [ -n "$(jq -r '.bridgeSessionId // empty' "$SESSIONS_DIR/$pid.json" 2>/dev/null)" ]; then
      REMOTE_STR="\xf0\x9f\x94\x8c ${GREEN}ON${RESET} | "
    fi
    break
  fi
  pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
  if [ -z "$pid" ] || [ "$pid" -le 1 ]; then
    break
  fi
done

if [ -n "$BRANCH" ]; then
  LINE2="${REMOTE_STR}\xf0\x9f\x93\x81 ${FOLDER} | \xf0\x9f\x8c\xbf ${BRANCH}"
else
  LINE2="${REMOTE_STR}\xf0\x9f\x93\x81 ${FOLDER}"
fi

echo -e "$LINE1"
echo -e "$LINE2"
