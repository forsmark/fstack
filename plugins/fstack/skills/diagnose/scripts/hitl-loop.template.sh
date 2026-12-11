#!/usr/bin/env bash
# A reproduction loop with a person in it.
# Copy this file to the session's scratchpad, edit the steps, and ask the user
# to run it in a terminal. The user pastes back the lines under
# "--- Captured ---".
#
# Usage:
#   bash hitl-loop.sh
#
# Two helpers:
#   step "<instruction>"       shows the instruction and waits for Enter
#   capture VAR "<question>"   shows the question and reads the answer into VAR
#
# At the end the script prints each captured value as KEY=VALUE, in the order
# of the captures. Name a captured variable in capital letters, such as
# STATUS. A name that starts with __ is the script's own.
#
# capture prints its value back in the terminal, and the user pastes it into
# the session. So capture what the user sees, and leave a sign-in to the user
# as a step.

set -euo pipefail

__CAPTURED=()

step() {
  printf '\n>>> %s\n' "$1"
  read -r -p "    [Enter when done] " _ || true
}

capture() {
  local __var="$1" __question="$2" __answer=""
  printf '\n>>> %s\n' "$__question"
  read -r -p "    > " __answer || true
  printf -v "$__var" '%s' "$__answer"
  __CAPTURED+=("$__var")
}

# --- edit below ---------------------------------------------------------

step "Open the app at http://localhost:3000 and sign in."

capture ERRORED "Click the 'Export' button. Did it show an error? (y/n)"

capture ERROR_MSG "Paste the error message, or 'none':"

# --- edit above ---------------------------------------------------------

printf '\n--- Captured ---\n'
for __name in ${__CAPTURED[@]+"${__CAPTURED[@]}"}; do
  printf '%s=%s\n' "$__name" "${!__name}"
done
