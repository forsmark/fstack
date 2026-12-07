#!/usr/bin/env bash
# Adds the deny rules of deny-rules.json to a Claude Code settings file, or
# takes them out again. Every other key and rule in the file stays.
#
#   deny-rules.sh install [<settings file>]
#   deny-rules.sh remove  [<settings file>]
#
# The default file is settings.json in CLAUDE_CONFIG_DIR, or in ~/.claude.
#
# install puts the list's rules as one block at the start of
# permissions.deny, in the list's order, before the rules already there. A
# `Read(!...)` rule carves its paths out of every path rule before it in the
# same file, so at the start the list's exceptions reach only the list's own
# rules. When the file already holds exactly that, install writes nothing.
#
# remove takes out each rule that equals one of the list's. It also drops a
# deny list or a permissions object that it leaves empty.
#
# A file that cannot be read, that is not exactly one JSON object, or whose
# permissions is not an object or whose permissions.deny is not an array,
# stays as it is, and the script exits 1. The script writes a temp file in
# the same folder and renames it into place. It writes through a link and
# keeps the file's mode. It needs jq.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
LIST="$HERE/deny-rules.json"

usage() {
  echo "usage: $(basename "$0") install|remove [<settings file>]" >&2
  exit 2
}

fail() {
  echo "error    $1: deny rules not changed" >&2
  exit 1
}

[ $# -ge 1 ] && [ $# -le 2 ] || usage
mode=$1
case "$mode" in install | remove) ;; *) usage ;; esac
file="${2:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json}"

command -v jq >/dev/null || fail "jq is not on PATH"

if [ -e "$file" ]; then
  [ -f "$file" ] && [ -r "$file" ] || fail "$file cannot be read"
  current="$(cat "$file")" || fail "$file cannot be read"
elif [ "$mode" = remove ]; then
  echo "ok       $file does not exist, no deny rules to remove"
  exit 0
else
  current=''
fi
# A file that holds only white space counts as empty settings.
[[ "$current" =~ [^[:space:]] ]] || current='{}'

# File content goes to jq on stdin, never as an argument.
state="$(jq -rs '
  if length != 1 or (.[0] | type) != "object" then "not-object"
  elif ((.[0].permissions // {}) | type) != "object" then "bad-permissions"
  elif ((.[0].permissions.deny // []) | type) != "array" then "bad-permissions"
  else "ok" end' <<<"$current" 2>/dev/null)" || state=not-object
case "$state" in
  ok) ;;
  bad-permissions) fail "$file holds a permissions that is not an object, or a permissions.deny that is not an array" ;;
  *) fail "$file is not a JSON object" ;;
esac

# shellcheck disable=SC2016 # $rules is a jq variable
case "$mode" in
  install)
    filter='.permissions.deny = ($rules + ((.permissions.deny // []) - $rules))'
    ;;
  remove)
    filter='if .permissions.deny == null then . else
              .permissions.deny -= $rules
              | if .permissions.deny == [] then del(.permissions.deny) else . end
              | if .permissions == {} then del(.permissions) else . end
            end'
    ;;
esac

# One line: whether the settings change, then the new settings.
result="$(jq -cs --slurpfile list "$LIST" \
  "\$list[0].permissions.deny as \$rules | .[0] as \$old | (\$old | $filter) as \$new | [\$old != \$new, \$new]" \
  <<<"$current")" || fail "jq could not change $file"

if [ "$(jq -r '.[0]' <<<"$result")" = false ]; then
  if [ "$mode" = install ]; then
    echo "ok       deny rules in $file"
  else
    echo "ok       no deny rules of the list in $file"
  fi
  exit 0
fi

# Write the target of a link, so the link stays a link.
target="$file"
if [ -L "$file" ]; then
  target="$(readlink -f "$file")" || fail "the link $file cannot be followed"
fi
dir="$(dirname "$target")"
mkdir -p "$dir"
tmp="$(mktemp "$dir/.$(basename "$target").XXXXXX")" || fail "no temp file can be made in $dir"
trap 'rm -f "$tmp"' EXIT
# The temp file takes the mode of the file it replaces.
if [ -e "$target" ]; then
  chmod "$(stat -c %a "$target" 2>/dev/null || stat -f %Lp "$target")" "$tmp" || fail "the mode of $target cannot be copied"
fi
jq '.[1]' <<<"$result" >"$tmp" || fail "$tmp cannot be written"
mv -f "$tmp" "$target" || fail "$target cannot be replaced"
trap - EXIT

if [ "$mode" = install ]; then
  echo "added    deny rules to $file"
else
  echo "removed  deny rules from $file"
fi
