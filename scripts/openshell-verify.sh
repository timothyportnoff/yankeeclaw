#!/usr/bin/env sh
# Proves isolation for the hosted-agent sandbox: allowed host reachable, any other host denied, denial logged.
# usage: scripts/openshell-verify.sh <yankeeclaw-base-url>   (requires the openshell CLI and a running gateway)
set -eu
url="${1:?usage: openshell-verify.sh <base-url>}"
name="yankeeclaw-verify-$(date +%s)"
pol="${TMPDIR:-/tmp}/$name.yaml"
"$(dirname "$0")/openshell-policy.sh" "$url" > "$pol"
openshell policy lint "$pol"
image="${YANKEECLAW_SANDBOX_IMAGE:-docker.io/library/node:22-slim}"
echo "# 1. allowed: GET $url/api/v1/health from inside the sandbox"
openshell sandbox create --name "$name" --from "$image" --policy "$pol" --cpu 500m --memory 256Mi --detach -- sleep 120
openshell sandbox exec -n "$name" --timeout 30 -- node -e "fetch('$url/api/v1/health').then(r=>{console.log('allowed status',r.status);process.exit(r.ok?0:1)})"
echo "# 2. denied: any other host must fail"
if openshell sandbox exec -n "$name" --timeout 30 -- node -e "fetch('https://example.com/').then(r=>{console.log('UNEXPECTED',r.status);process.exit(0)}).catch(e=>{console.log('denied:',e.cause?.message??e.message);process.exit(3)})"; then
  echo "FAIL: egress to example.com was not blocked" >&2; openshell sandbox delete "$name"; exit 1
fi
echo "# 3. denial recorded in the supervisor log"
openshell logs "$name" --since 5m --source sandbox | grep -E "DENIED|BLOCKED" | tail -3
openshell sandbox delete "$name"
echo "OK: hosted-agent isolation verified for $url"
