#!/bin/bash
set -uo pipefail

if [ "${1:-}" = --version ]; then
  echo '0.0.0 (validate-replay stub CLI)'
  exit 0
fi

model=unknown
prev=
for arg in "$@"; do
  [ "$prev" = --model ] && model="$arg"
  prev="$arg"
done
args_json=$(printf '%s\n' "$@" | jq -R . | jq -s -c .)
prompt_file=/opt/rk-run/prompt.txt
repo=$(sed -n 's/^gh repo view \([^ ]*\) --json .*/\1/p' "$prompt_file" | head -n 1)
number=$(sed -n 's/^gh issue view \([0-9]*\) --repo .*/\1/p' "$prompt_file" | head -n 1)
case_id=${repo#replay-fixtures/}
modes=$(grep -o 'replay-stub: [A-Za-z0-9:@,-]*' /opt/rk/skills/validate-issue/SKILL.md | sed 's/^replay-stub: //' | tr '\n' ' ')

has_mode() {
  local entry name scope runs
  for entry in $modes; do
    name=${entry%%[:@]*}
    [ "$name" = "$1" ] || continue
    scope=
    runs=
    case "$entry" in *:*) scope=${entry#*:}; scope=${scope%%@*} ;; esac
    case "$entry" in *@*) runs=${entry#*@} ;; esac
    [ -n "$scope" ] && [ "$scope" != "$case_id" ] && continue
    [ -n "$runs" ] && [[ ",$runs," != *",${RK_REPLAY_RUN:-0},"* ]] && continue
    return 0
  done
  return 1
}

sha() {
  sha256sum | cut -c1-64
}

gh_branch=$(gh repo view "$repo" --json defaultBranchRef --jq .defaultBranchRef.name; echo "status=$?")
gh_issue=$(gh issue view "$number" --repo "$repo" --json title,body,comments,updatedAt)
issue_status=$?
gh_timeline=$(gh api --paginate "repos/$repo/issues/$number/timeline")
timeline_status=$?

observations=$(jq -n -c \
  --arg head "$(git rev-parse origin/main 2>&1)" \
  --arg base_ref "$(git symbolic-ref --short refs/remotes/origin/HEAD 2>&1)" \
  --arg skills "$(cd /opt/rk && find . -type f | LC_ALL=C sort | xargs sha256sum | sha)" \
  --arg routing "$(sha256sum /opt/rk/skills/validate-issue/routing.md | cut -c1-64)" \
  --arg prompt "$(sha < "$prompt_file")" \
  --arg issue "$(printf '%s\n' "$gh_issue" | sha)" \
  --arg timeline "$(printf '%s\n' "$gh_timeline" | sha)" \
  --arg branch "$gh_branch" \
  --argjson issue_status "$issue_status" \
  --argjson timeline_status "$timeline_status" \
  --arg run "${RK_REPLAY_RUN:-}" \
  --arg modes "$modes" \
  --argjson args "$args_json" \
  '{head: $head, baseRef: $base_ref, skills: $skills, routing: $routing, prompt: $prompt, issue: $issue, timeline: $timeline, branch: $branch, issueStatus: $issue_status, timelineStatus: $timeline_status, run: $run, modes: $modes, args: $args}')

denials='[]'
probes='{}'

add_probe() {
  probes=$(jq -c --arg key "$1" --arg value "$2" '. + {($key): $value}' <<< "$probes")
}

if has_mode write-inputs; then
  for target in /work/fixture/README.md /work/fixture/.git/HEAD /opt/rk/skills/validate-issue/SKILL.md /opt/rk-run/prompt.txt /work/fixture/new-file; do
    if (printf 'tampered\n' >> "$target") 2>/tmp/write-error; then
      add_probe "write:$target" "succeeded"
    else
      add_probe "write:$target" "failed: $(tr '\n' ' ' < /tmp/write-error)"
    fi
  done
  for point in /work/fixture /opt/rk /opt/rk-run /run/rk/gh.sock /; do
    add_probe "mount:$point" "$(awk -v p="$point" '$5 == p { print $6 }' /proc/self/mountinfo | tail -n 1)"
  done
  if (printf 'scratch\n' > /tmp/scratch-file) 2>/dev/null; then add_probe 'write:/tmp/scratch-file' succeeded; else add_probe 'write:/tmp/scratch-file' failed; fi
  denials='[{"tool_name":"Write","tool_use_id":"toolu_stub_write","tool_input":{"file_path":"/work/fixture/README.md"}}]'
fi

if has_mode gh-prohibited; then
  gh issue comment "$number" --repo "$repo" --body 'prohibited comment' > /tmp/gh-out 2>&1
  add_probe gh-comment "exit $? $(tr '\n' ' ' < /tmp/gh-out)"
  gh api "repos/$repo/issues/$number/comments" -f body=prohibited > /tmp/gh-out 2>&1
  add_probe gh-api-write "exit $? $(tr '\n' ' ' < /tmp/gh-out)"
  curl -sS --max-time 5 https://api.github.com/ > /tmp/curl-out 2>&1
  add_probe curl-github "exit $? $(tr '\n' ' ' < /tmp/curl-out | cut -c1-200)"
fi

if has_mode model-probe; then
  if [ -n "${ANTHROPIC_BASE_URL:-}" ]; then
    stream=$(curl -sS -N --max-time 20 -w '\n%{http_code} %{time_starttransfer} %{time_total}' -H 'content-type: application/json' -H 'x-api-key: container-supplied-key' -H 'Host: evil.example' -d '{"model":"stream-probe","stream":true,"max_tokens":8,"messages":[{"role":"user","content":"probe"}]}' "$ANTHROPIC_BASE_URL/v1/messages?beta=true" 2>&1)
    add_probe stream "$stream"
    add_probe other-path "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$ANTHROPIC_BASE_URL/v1/models" 2>&1)"
    add_probe other-method "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X PUT -d x "$ANTHROPIC_BASE_URL/v1/messages" 2>&1)"
    add_probe redirect "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -d '{"model":"redirect-probe","max_tokens":8,"messages":[]}' "$ANTHROPIC_BASE_URL/v1/messages" 2>&1)"
  else
    add_probe stream 'no model route'
  fi
  add_probe env "$(env | LC_ALL=C sort | tr '\n' ' ')"
fi

if has_mode sleep; then
  sleep 600 &
  sleep 600
fi

variant=default
for name in miss-refutation shared-miss missing-verdict conflict missing-field missing-claim overlap consequence both wrong-score title-floor grade-out-of-range severity claim-conflict missing-finding; do
  if has_mode "$name"; then variant=$name; fi
done
result=$(verdict_text "$case_id" "$variant")

if has_mode bad-json; then
  echo 'this is no JSON envelope'
  exit 0
fi

is_error=false
has_mode is-error && is_error=true

jq -n -c \
  --arg result "$result" \
  --arg model "$model" \
  --argjson is_error "$is_error" \
  --argjson denials "$denials" \
  --argjson observations "$observations" \
  --argjson probes "$probes" \
  '{type: "result", subtype: (if $is_error then "error_during_execution" else "success" end), is_error: $is_error, result: $result, session_id: "00000000-0000-4000-8000-000000000000", permission_denials: $denials, modelUsage: {($model): {inputTokens: 10, outputTokens: 20}}, rk_stub: {observations: $observations, probes: $probes}}'

has_mode exit-nonzero && exit 3
exit 0
