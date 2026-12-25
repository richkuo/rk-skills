#!/usr/bin/env bash
set -u

usage() {
  echo "usage: wait-for-verdict.sh <owner/repo> <pr-number> <trigger created_at, YYYY-MM-DDTHH:MM:SSZ> [<answering workflow file>]" >&2
  exit 2
}

[ $# -ge 3 ] || usage
repo=$1 pr=$2 since=$3 file=${4:-}
case "$repo" in */*) ;; *) usage ;; esac
case "$since" in 20??-??-??T??:??:??Z) ;; *) usage ;; esac
problem=$(gh api "repos/$repo/pulls/$pr" --jq .number 2>&1 >/dev/null) || { echo "error: cannot read PR $pr in $repo: $problem"; exit 1; }
exec 2>/dev/null

classify='select(.user.type == "Bot" and (.user.login == "github-actions[bot]" or .user.login == "claude[bot]"))
  | (.body // "") as $b
  | if ($b | sub("^[ \\t\\r\\n]*\\*\\*Claude finished [^\\n]*\\n[ \\t\\r\\n]*---[ \\t\\r]*\\n"; "")
           | test("^[ \\t\\r\\n]*(LGTM|Needs Updates)[ \\t\\r]*(\\n|$)")) then "verdict"
    elif ($b | test("\\*\\*Workflow (cancelled|failed) before completion\\.\\*\\*"))
    then "note \(($b | capture("/actions/runs/(?<r>[0-9]+)")? // {r: "none"}).r)"
    else empty end'

outputs() {
  gh api "repos/$repo/issues/$pr/comments" --paginate --jq ".[] | select(.created_at > \"$since\") | $classify"
  gh api "repos/$repo/pulls/$pr/reviews" --paginate --jq ".[] | select(.submitted_at > \"$since\") | $classify"
}

review_failed() {
  gh api "repos/$repo/actions/runs/$1" --jq "select(.path == \".github/workflows/$file\" and .status == \"completed\" and .created_at >= \"$since\") | .id" | grep -q . &&
  gh api "repos/$repo/actions/runs/$1/jobs" --paginate --jq '.jobs[] | select(.conclusion != "skipped") | .name' | grep -E '^review( / |$)' >/dev/null
}

result() {
  local found run
  found=$(outputs)
  if printf '%s\n' "$found" | grep -x verdict >/dev/null; then echo verdict; return; fi
  for run in $(printf '%s\n' "$found" | sed -n 's/^note \([0-9][0-9]*\)$/\1/p' | sort -u); do
    if review_failed "$run"; then echo "failed $run"; return; fi
  done
  echo waiting
}

while state=$(result); [ "$state" = waiting ]; do
  if [ "$SECONDS" -ge 1800 ]; then state=timeout; break; fi
  sleep 60
done
echo "$state"
