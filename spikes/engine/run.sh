#!/bin/bash
# One test: run.sh <work folder> <profile> <plan> <name of the run>
#
# The work folder holds `engine/` (npm install of package.json), `node/` (the Node to use)
# and `engine-spike`. The engine sees its own copy of nothing else: no home folder, no system
# Node, and a network where every connection ends in capture.py.
set -eu
[ "${INSIDE:-}" = 1 ] || INSIDE=1 exec unshare -Urn --fork --kill-child "$0" "$@"
here=$(dirname "$(realpath "$0")"); work=$(realpath "$1"); profile=$2; plan=$here/plans/$3.json
run=$work/run/$4; mkdir -p "$work/run"; mkdir "$run"; mkdir -p "$run"/{home,project,etc,ca,log/requests}

ip link set lo up; ip route add local default dev lo
sysctl -qw net.ipv4.ip_unprivileged_port_start=0
nft add table ip spike
nft 'add chain ip spike out { type nat hook output priority -100; }'
nft add rule ip spike out ip daddr != 127.0.0.0/8 meta l4proto tcp redirect to :9999

SPIKE_TOKEN=spike-$(od -An -N8 -tx8 /dev/urandom | tr -d ' '); export SPIKE_TOKEN
trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
"$work/engine-spike" model 127.0.0.1:8402 &
"$work/engine-spike" proxy 127.0.0.1:8401 127.0.0.1:8402 "$run/log/requests" &
python3 -I "$here/capture.py" "$run/log/network.jsonl" "$run/ca" 8401 > "$run/log/capture.txt" 2>&1 &
for _ in $(seq 50); do grep -q ready "$run/log/capture.txt" && break; sleep 0.1; done

echo 'nameserver 127.0.0.1' > "$run/etc/resolv.conf"
echo 'engine:x:1000:1000::/home/engine:/bin/bash' > "$run/etc/passwd"
mkdir -p "$run/home/.dsh/profiles"; cp -r "$here"/profiles/* "$run/home/.dsh/profiles/"
cp -r "$here/project/." "$run/project/"; git -C "$run/project" init -q

"$work/engine-spike" client "$plan" \
  bwrap --unshare-user --uid 1000 --gid 1000 --unshare-pid --unshare-ipc --unshare-uts \
  --die-with-parent --clearenv --ro-bind /usr /usr --symlink usr/bin /bin \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 --ro-bind /dev/null /usr/bin/node \
  --proc /proc --dev /dev --tmpfs /tmp --ro-bind "$run/etc" /etc \
  --ro-bind "$run/ca/ca.pem" /ca.pem --setenv NODE_EXTRA_CA_CERTS /ca.pem \
  --ro-bind "$work/engine" /engine --ro-bind "$work/node" /node \
  --ro-bind "$work/engine-spike" /host/engine-spike --ro-bind "$here/skills" /host/skills \
  --bind "$run/home" /home/engine --bind "$run/project" /project --chdir /project \
  --setenv HOME /home/engine --setenv DSH_HOME /home/engine/.dsh --setenv PATH /node/bin:/usr/bin \
  --ro-bind "$here/trace.mjs" /host/trace.mjs --setenv NODE_OPTIONS "${ENGINE_NODE_OPTIONS:-}" \
  --setenv SPIKE_TOKEN "$SPIKE_TOKEN" --setenv DEEPSEEK_API_KEY "$SPIKE_TOKEN" \
  /node/bin/node /engine/node_modules/@deepseek-ai/dsh/lib/bin.js --profile "$profile" \
  > "$run/log/client.jsonl" 2> "$run/log/stderr.txt" || echo "client failed: $?"
sleep 1
