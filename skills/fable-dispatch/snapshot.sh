#!/usr/bin/env bash
set -euo pipefail
repo=${1:-}
issue=${2:-}
root=$(git rev-parse --show-toplevel)
cd "$root"

head=$(git rev-parse HEAD)
printf 'head %s\n' "$head"
git status --porcelain --untracked-files=all | sed 's/^/status /'
git for-each-ref --format='ref %(refname) %(objectname)' refs/heads refs/tags refs/stash
git diff HEAD --binary | git hash-object --stdin | sed 's/^/diff /'
git ls-files --others --exclude-standard -z | while IFS= read -r -d '' p; do
  if [ -L "$p" ]; then
    printf 'link %s -> %s\n' "$p" "$(readlink "$p")"
  elif [ -f "$p" ]; then
    h=$(git hash-object -- "$p")
    printf 'file %s %s\n' "$p" "$h"
  else
    printf 'other %s\n' "$p"
  fi
done
git ls-files --others --ignored --exclude-standard --directory | sed 's/^/ignored /'

if out=$(gh api "repos/$repo/issues?state=all&per_page=1" --jq '.[0].number' 2>/dev/null); then
  printf 'newest %s\n' "$out"
else
  echo 'newest unavailable'
fi
[ -n "$issue" ] || exit 0
if out=$(gh issue view "$issue" -R "$repo" --json comments --jq '.comments[] | "comment \(.id) \(.author.login) \(.body | @base64)"' 2>/dev/null); then
  [ -z "$out" ] || printf '%s\n' "$out"
else
  echo 'comments unavailable'
fi
if out=$(gh issue view "$issue" -R "$repo" --json title,body,labels,state,assignees,milestone 2>/dev/null); then
  printf 'issue %s\n' "$(printf '%s' "$out" | git hash-object --stdin)"
else
  echo 'issue unavailable'
fi
