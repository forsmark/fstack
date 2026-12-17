#!/bin/sh
# The merge hook. Before git commits a merge in the main checkout, it runs the
# base's check of the protected configs on what the merge commits. When the
# check refuses a change or cannot check, git commits no merge.
#
# Install it as the prepare-commit-msg hook of the repo, once for each clone,
# from the root of the main checkout:
#
#   if [ -n "$(git config core.hooksPath)" ]; then
#     echo "core.hooksPath is set, so git reads no hook from the repo's own hooks folder. Ask the owner." >&2; false
#   else
#     hooks="$(git rev-parse --git-common-dir)/hooks" && mkdir -p "$hooks" &&
#       cp scripts/verify/merge-hook.sh "$hooks/prepare-commit-msg" && chmod +x "$hooks/prepare-commit-msg"
#   fi
#
# git runs prepare-commit-msg before each commit: the merge commit of
# `git merge --no-ff`, and the `git commit` that ends a merge after a conflict
# or after `--no-commit`. MERGE_HEAD then names the commits that the merge
# brings. `--no-verify` does not skip this hook. A fast-forward makes no
# commit, so it runs no hook: merge with `--no-ff`.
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

merge_head=$(git rev-parse --git-path MERGE_HEAD) || exit 1
[ -f "$merge_head" ] || exit 0
# The main checkout's git folder is the common one. A linked worktree has its own.
git_dir=$(cd "$(git rev-parse --git-dir)" && pwd -P) || exit 1
common_dir=$(cd "$(git rev-parse --git-common-dir)" && pwd -P) || exit 1
[ "$git_dir" = "$common_dir" ] || exit 0
at_head=$(git ls-tree --name-only HEAD -- "$check") || exit 1
[ -n "$at_head" ] || exit 0

names=
parents="-p HEAD"
for commit in $(cat "$merge_head"); do
  name=$(git name-rev --name-only --no-undefined --refs='refs/heads/*' "$commit" 2>/dev/null) || name=$commit
  names="${names:+$names, }$name"
  parents="$parents -p $commit"
done

tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
git cat-file blob "HEAD:$check" >"$tmp/protected-configs.mjs" || exit 1
if ! grep -q "valueOf('--as')" "$tmp/protected-configs.mjs"; then
  echo "merge hook: HEAD's copy of $check is older than the merge hook, so the hook checks nothing on this merge of $names. Before such a merge, run \`node $check --branch <branch>\` in the main checkout." >&2
  exit 0
fi

tree=$(git write-tree) || exit 1
merge=$(GIT_AUTHOR_NAME=merge-hook GIT_AUTHOR_EMAIL=merge-hook@localhost GIT_COMMITTER_NAME=merge-hook GIT_COMMITTER_EMAIL=merge-hook@localhost \
  git commit-tree "$tree" $parents -m "merge hook: the merge of $names") || exit 1

echo "merge hook: checks the merge of $names with the check of HEAD."
if ! node "$tmp/protected-configs.mjs" --branch "$merge" --as "$check"; then
  echo "merge hook: the check refused the merge of $names or could not check it, so git commits no merge. Run \`git merge --abort\`. Then fix the branch, or ask the owner about the config change." >&2
  exit 1
fi
