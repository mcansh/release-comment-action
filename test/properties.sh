#!/usr/bin/env bash
set -euo pipefail
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
tsc --outDir "$out"
cp test/properties.cjs "$out/"
node --test "$out/properties.cjs"
