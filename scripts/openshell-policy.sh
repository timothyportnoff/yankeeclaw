#!/usr/bin/env sh
# Render the hosted-agent OpenShell policy for one game server origin.
# usage: scripts/openshell-policy.sh https://yankeeclaw.example.net > ../secrets/openshell-policy.yaml
set -eu
url="${1:?usage: openshell-policy.sh <base-url>}"
host=$(printf '%s' "$url" | sed -E 's#^[a-z]+://##; s#/.*##; s#:.*##')
port=$(printf '%s' "$url" | sed -nE 's#^[a-z]+://[^/:]+:([0-9]+).*#\1#p')
case "$url" in https://*) port="${port:-443}";; *) port="${port:-80}";; esac
case "$host" in localhost|127.*|::1) echo "OpenShell never allows loopback; use a LAN or public hostname" >&2; exit 2;; esac
sed -e "s/__HOST__/$host/" -e "s/__PORT__/$port/" "$(dirname "$0")/../integrations/openshell/hosted-agent.policy.template.yaml"
