#!/usr/bin/env bash
# Adds the deny rules of deny-rules.json to a Claude Code settings file, or
# takes them out again. Every other key and rule in the file stays.
#
#   deny-rules.sh install [<settings file>]
#   deny-rules.sh remove  [<settings file>]
#
# The default file is settings.json in CLAUDE_CONFIG_DIR, or in ~/.claude.
#
# install puts the list's rules at the end of permissions.deny, in the list's
# order, after the rules already there. A `Read(!...)` rule only carves paths
# out of the rules before it, so the order matters. When the file already
# holds exactly that, install writes nothing.
#
# remove takes out each rule that equals one of the list's. It also drops a
# deny list or a permissions object that it leaves empty.
#
# A file that is not valid JSON stays as it is, and the script exits 1. The
# script writes through a link and keeps the file's mode. It needs jq.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
LIST="$HERE/deny-rules.json"

usage() {
  echo "usage: $(basename "$0") install|remove [<settings file>]" >&2
  exit 2
}

[ $# -ge 1 ] && [ $# -le 2 ] || usage
mode=$1
case "$mode" in install | remove) ;; *) usage ;; esac
file="${2:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json}"

if ! command -v jq >/dev/null; then
  echo "error    jq is not on PATH: deny rules not changed in $file" >&2
  exit 1
fi

if [ -e "$file" ] && ! grep -q '[^[:space:]]' "$file"; then
  current='{}'
elif [ -e "$file" ]; then
  if ! jq -e 'type == "object"' "$file" >/dev/null 2>&1; then
    echo "error    $file is not a JSON object: deny rules not changed" >&2
    exit 1
  fi
  current="$(cat "$file")"
elif [ "$mode" = remove ]; then
  echo "ok       $file does not exist, no deny rules to remove"
  exit 0
else
  current='{}'
fi

# shellcheck disable=SC2016 # $rules is a jq variable
case "$mode" in
  install)
    filter='.permissions.deny = (((.permissions.deny // []) - $rules) + $rules)'
    ;;
  remove)
    filter='if (.permissions.deny | type) == "array" then
              .permissions.deny -= $rules
              | if .permissions.deny == [] then del(.permissions.deny) else . end
              | if .permissions == {} then del(.permissions) else . end
            else . end'
    ;;
esac

next="$(jq --argjson rules "$(jq -c '.permissions.deny' "$LIST")" "$filter" <<<"$current")"

if jq -e --argjson next "$next" '. == $next' <<<"$current" >/dev/null; then
  if [ "$mode" = install ]; then
    echo "ok       deny rules in $file"
  else
    echo "ok       no deny rules of the list in $file"
  fi
  exit 0
fi

mkdir -p "$(dirname "$file")"
# Redirect rather than move, so a link stays a link and the mode stays.
printf '%s\n' "$next" >"$file"
if [ "$mode" = install ]; then
  echo "added    deny rules to $file"
else
  echo "removed  deny rules from $file"
fi
