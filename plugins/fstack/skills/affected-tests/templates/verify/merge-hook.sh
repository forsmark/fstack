#!/bin/sh
# The merge hook. Before git commits a merge in the main checkout, it runs the
# base's check of the protected configs on each commit that the merge brings.
# When the check refuses a change or cannot check, git commits no merge.
#
# Install it as the prepare-commit-msg hook of the repo, once for each clone:
#
#   hook="$(git rev-parse --git-path hooks)/prepare-commit-msg"
#   cp scripts/verify/merge-hook.sh "$hook" && chmod +x "$hook"
#
# git runs prepare-commit-msg before each commit: the merge commit of
# `git merge --no-ff`, and the `git commit` that ends a merge after a conflict
# or after `--no-commit`. MERGE_HEAD then names the commits that the merge
# brings. `--no-verify` does not skip this hook. A fast-forward makes no
# commit, so it runs no hook: merge with `--no-ff`.
#
# When the hook runs, the working tree already holds the merged files, and the
# merged branch can change them. So the hook runs HEAD's committed copy of the
# check, the base's code, from a temporary folder. For the same reason it lives
# in the repo's hooks folder, which no branch changes. A versioned folder that
# core.hooksPath names would not do: git would run the merged branch's copy.
#
# A merge in a linked worktree, such as one that brings the base into a task
# branch, runs no check: task branches merge into the base in the main
# checkout. A HEAD without the check, as before the repo adopted it, runs none.
#
# The project keeps this file as it is: the fstack audit compares it, and the
# installed hook, with the template.

check=scripts/verify/protected-configs.mjs

merge_head=$(git rev-parse --git-path MERGE_HEAD) || exit 1
[ -f "$merge_head" ] || exit 0
[ "$(git rev-parse --absolute-git-dir)" = "$(git rev-parse --path-format=absolute --git-common-dir)" ] || exit 0
at_head=$(git ls-tree --name-only HEAD -- "$check") || exit 1
[ -n "$at_head" ] || exit 0

tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
git cat-file blob "HEAD:$check" >"$tmp/protected-configs.mjs" || exit 1

status=0
for commit in $(cat "$merge_head"); do
  name=$(git name-rev --name-only --no-undefined --refs='refs/heads/*' "$commit" 2>/dev/null) || name=$commit
  echo "merge hook: checks the protected configs of $name with the check of HEAD."
  node "$tmp/protected-configs.mjs" --branch "$commit" --as "$check" || status=1
done
if [ "$status" -ne 0 ]; then
  echo "merge hook: the check refused the merge or could not check it, so git commits no merge. Run \`git merge --abort\`. Then fix the branch, or ask the owner about the config change." >&2
  exit 1
fi
