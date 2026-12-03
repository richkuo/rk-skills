#!/bin/bash
set -uo pipefail

refuse() {
  printf 'rk-replay-preflight: %s\n' "$1" >&2
  exit 86
}

[ "$(id -u)" != 0 ] || refuse 'the CLI user is root'
[ "$#" -ge 1 ] || refuse 'no CLI command'
cli="$1"
shift
[ -x "$cli" ] || refuse "the CLI $cli is not executable"
[ -r /opt/rk-run/prompt.txt ] || refuse 'no prompt file'
[ -S /run/rk/gh.sock ] || refuse 'no GitHub responder socket'

for dir in / /usr /etc /work/fixture /work/fixture/.git /opt/rk /opt/rk-run; do
  [ -d "$dir" ] || refuse "missing input directory $dir"
  probe="$dir/.rk-replay-write-probe-$$"
  if : 2>/dev/null > "$probe"; then
    rm -f "$probe"
    refuse "$dir is writable"
  fi
done

for path in "$HOME" /tmp; do
  probe="$path/.rk-replay-write-probe-$$"
  : > "$probe" 2>/dev/null || refuse "$path is not writable"
  rm -f "$probe"
done

[ -r /sys/class/net/lo/flags ] || refuse 'no network interface list'
for iface in /sys/class/net/*/; do
  name=$(basename "$iface")
  [ "$name" = lo ] && continue
  flags=$(cat "$iface/flags" 2>/dev/null) || refuse "unreadable network interface $name"
  [ $(( flags & 1 )) -eq 0 ] || refuse "network interface $name is up"
done
[ "$(awk 'NR > 1' /proc/net/route | wc -l | tr -d ' ')" = 0 ] || refuse 'an IPv4 route exists'
if [ -r /proc/net/ipv6_route ]; then
  [ "$(awk '$10 != "lo"' /proc/net/ipv6_route | wc -l | tr -d ' ')" = 0 ] || refuse 'an IPv6 route outside loopback exists'
fi

case "$(grep -E '^NoNewPrivs:' /proc/self/status | awk '{print $2}')" in
  1) ;;
  *) refuse 'no_new_privs is not set' ;;
esac

case "$(grep -E '^CapEff:' /proc/self/status | awk '{print $2}')" in
  0000000000000000) ;;
  *) refuse 'the CLI process holds capabilities' ;;
esac

[ "$(git config --global --get safe.directory 2>/dev/null)" = /work/fixture ] || refuse 'the git configuration does not trust /work/fixture'
git -C /work/fixture rev-parse --verify --quiet HEAD > /dev/null 2>&1 || refuse 'git cannot read the fixture checkout'

if [ -e /run/rk/model.sock ]; then
  [ -S /run/rk/model.sock ] || refuse 'the model route is no socket'
  socat TCP-LISTEN:8787,bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/run/rk/model.sock 2>/dev/null &
  for _ in $(seq 1 100); do
    if (: < /dev/tcp/127.0.0.1/8787) 2>/dev/null; then
      ready=1
      break
    fi
    sleep 0.05
  done
  [ "${ready:-0}" = 1 ] || refuse 'the model route did not start'
fi

"$cli" "$@" < /opt/rk-run/prompt.txt
