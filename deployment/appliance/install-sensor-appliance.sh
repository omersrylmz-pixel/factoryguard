#!/usr/bin/env bash
set -euo pipefail
base="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
cd -- "$base"
exec /usr/bin/python3 -B -m deployment.appliance.install "$@"
