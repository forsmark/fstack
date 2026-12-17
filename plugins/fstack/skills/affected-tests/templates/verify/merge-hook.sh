#!/bin/sh
# The merge hook. Before git commits a merge in the main checkout, it runs the
# base's check of the protected configs on what the merge commits. When the
# check refuses a change or cannot check, git commits no merge.
#
# Install it once for each clone, from any checkout of the clone:
#
#   sh scripts/verify/merge-hook.sh --install
#
# verify runs the same install, with the base's committed copy of this file,
# so a fresh clone gets the hook, and a clone with an older copy gets the
# current one, at its first verify. git passes a hook the path of a file as its
# first argument, never --install.
#
# The install:
# - writes this file as the prepare-commit-msg hook in the repo's own hooks
#   folder, $(git rev-parse --git-common-dir)/hooks, which every worktree of
#   the clone shares. It replaces an older copy of the merge hook.
# - moves a prepare-commit-msg hook of another tool into
#   prepare-commit-msg.d/project beside it. The merge hook runs each
#   executable file of prepare-commit-msg.d after its check, on every commit.
# - sets merge.ff=false, so a `git merge` that could fast-forward makes a merge
#   commit, and git runs the hook. A fast-forward makes no commit, so git runs
#   no hook on it. It also sets pull.ff=only, so `git pull` still
#   fast-forwards. It sets neither when the project set it, or pull.rebase.
# - exits 1 when core.hooksPath sends git to another folder, as husky does,
#   and no prepare-commit-msg hook there calls the merge hook. It names the
#   line to add to that hook.
# It prints only what it changed.
#
# git runs prepare-commit-msg before each commit: the merge commit of
# `git merge`, and the `git commit` that ends a merge after a conflict or
# after `--no-commit`. MERGE_HEAD then names the commits that the merge
# brings. `--no-verify` does not skip this hook.
#
# The hook checks the commit that the merge makes: a temporary commit of the
# index on HEAD and each merged commit. So an edit made while resolving a
# conflict, or after `--no-commit`, counts too. The check reads that commit
# against HEAD: HEAD's list, the approvals that the merge adds, and each
# protected file that the merge changes.
#
# When the hook runs, the working tree already holds the merged files, and the
# merged branch can change them. So the hook runs HEAD's committed copy of the
# check, the base's code, from a temporary folder. For the same reason it lives
# in the repo's own hooks folder, which no branch changes. A versioned folder
# that core.hooksPath names would not do: git would run the merged branch's
# copy. A copy of the check from before `--as` cannot run from a temporary
# folder, so the hook says so and checks nothing, as on the merge that brings
# the new check in.
#
# A merge in a linked worktree, such as one that brings the base into a task
# branch, runs no check: task branches merge into the base in the main
# checkout. A HEAD without the check, as before the repo adopted it, runs none.
#
# The project keeps this file as it is: the fstack audit compares it, and the
# installed hook, with the template.

check=scripts/verify/protected-configs.mjs
# The line that a hook in the folder of core.hooksPath adds to call the merge
# hook. A clone without the hook, before its first verify, commits on.
call='h="$(git rev-parse --git-common-dir)/hooks/prepare-commit-msg"; [ ! -f "$h" ] || sh "$h" "$@"'

install_hook() {
  self="$(cd "$(dirname "$0")" && pwd -P)/$(basename "$0")" || return 1
  top=$(git rev-parse --show-toplevel) && cd "$top" || return 1
  hooks="$(git rev-parse --git-common-dir)/hooks" && mkdir -p "$hooks" || return 1
  hook="$hooks/prepare-commit-msg"
  if [ -f "$hook" ] && ! cmp -s "$self" "$hook"; then
    if grep -q '^# The merge hook\.' "$hook"; then
      echo "merge hook: replaced an older copy of the merge hook in $hook."
    else
      mkdir -p "$hook.d" || return 1
      if [ -e "$hook.d/project" ]; then
        echo "merge hook: $hook is another tool's hook, and $hook.d/project exists, so the install moves nothing and installs nothing. Ask the owner." >&2
        return 1
      fi
      mv "$hook" "$hook.d/project" || return 1
      echo "merge hook: moved the repo's own prepare-commit-msg hook to $hook.d/project. The merge hook runs it after its check."
    fi
  fi
  if ! cmp -s "$self" "$hook"; then
    cp "$self" "$hook.tmp" && chmod +x "$hook.tmp" && mv "$hook.tmp" "$hook" || return 1
    echo "merge hook: installed $hook."
  elif [ ! -x "$hook" ]; then
    chmod +x "$hook" || return 1
    echo "merge hook: made $hook executable."
  fi
  if [ -z "$(git config --get merge.ff)" ]; then
    git config merge.ff false || return 1
    echo "merge hook: set merge.ff=false, so each git merge makes a merge commit, and git runs the hook."
    if [ -z "$(git config --get pull.ff)" ] && [ -z "$(git config --get pull.rebase)" ]; then
      git config pull.ff only || return 1
      echo "merge hook: set pull.ff=only, so git pull still fast-forwards."
    fi
  fi
  path=$(git config --get core.hooksPath)
  [ -n "$path" ] || return 0
  for own in "$path/prepare-commit-msg" "$(dirname "$path")/prepare-commit-msg"; do
    [ -f "$own" ] && grep -qF "$call" "$own" && return 0
  done
  echo "merge hook: core.hooksPath sends git to $path, so git runs no hook from $hooks. Add this line to the prepare-commit-msg hook that git runs there, such as husky's .husky/prepare-commit-msg, and protect that file in scripts/verify/protected-configs.txt:" >&2
  echo "  $call" >&2
  return 1
}

if [ "$1" = --install ]; then
  install_hook
  exit
fi

# The check of the merge. Returns 1 when git must commit no merge.
check_merge() {
  merge_head=$(git rev-parse --git-path MERGE_HEAD) || return 1
  [ -f "$merge_head" ] || return 0
  # The main checkout's git folder is the common one. A linked worktree has its own.
  git_dir=$(cd "$(git rev-parse --git-dir)" && pwd -P) || return 1
  common_dir=$(cd "$(git rev-parse --git-common-dir)" && pwd -P) || return 1
  [ "$git_dir" = "$common_dir" ] || return 0
  at_head=$(git ls-tree --name-only HEAD -- "$check") || return 1
  [ -n "$at_head" ] || return 0

  names=
  parents="-p HEAD"
  for commit in $(cat "$merge_head"); do
    name=$(git name-rev --name-only --no-undefined --refs='refs/heads/*' "$commit" 2>/dev/null) || name=$commit
    names="${names:+$names, }$name"
    parents="$parents -p $commit"
  done

  tmp=$(mktemp -d) || return 1
  trap 'rm -rf "$tmp"' EXIT
  git cat-file blob "HEAD:$check" >"$tmp/protected-configs.mjs" || return 1
  if ! grep -q "valueOf('--as')" "$tmp/protected-configs.mjs"; then
    echo "merge hook: HEAD's copy of $check is older than the merge hook, so the hook checks nothing on this merge of $names. Before such a merge, run \`node $check --branch <branch>\` in the main checkout." >&2
    return 0
  fi

  tree=$(git write-tree) || return 1
  merge=$(GIT_AUTHOR_NAME=merge-hook GIT_AUTHOR_EMAIL=merge-hook@localhost GIT_COMMITTER_NAME=merge-hook GIT_COMMITTER_EMAIL=merge-hook@localhost \
    git commit-tree "$tree" $parents -m "merge hook: the merge of $names") || return 1

  echo "merge hook: checks the merge of $names with the check of HEAD."
  if ! node "$tmp/protected-configs.mjs" --branch "$merge" --as "$check"; then
    echo "merge hook: the check refused the merge of $names or could not check it, so git commits no merge. Run \`git merge --abort\`. Then fix the branch, or ask the owner about the config change." >&2
    return 1
  fi
}

check_merge "$@" || exit 1

# The project's own prepare-commit-msg hooks, which the install moved here, in name order.
for own in "$(dirname "$0")/prepare-commit-msg.d"/*; do
  [ -f "$own" ] && [ -x "$own" ] || continue
  "$own" "$@" || exit
done
exit 0
