#!/usr/bin/env bash
# Trims Golos Text to what the interface draws and writes it to src/app/styles/golos.
# Run after updating @fontsource-variable/golos-text and commit the result.
#
#   bash scripts/build-fonts.sh        needs uvx (https://docs.astral.sh/uv)
#
# No letter is dropped: only the weights above 600 and the figure styles nobody
# asks for. The rouble, hryvnia and tenge signs come out of the latin-ext file, so
# they are there offline and do not cost 18 KB for one glyph.
# IBM Plex Mono is not trimmed: its licence reserves the name for the original.
set -euo pipefail
cd "$(dirname "$0")/.."

from=node_modules/@fontsource-variable/golos-text
to=src/app/styles/golos
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
font() { uvx -q --from 'fonttools[woff]==4.60.1' fonttools "$@"; }

trim() { # source subset, name, code points
  font varLib.instancer "$from/files/golos-text-$1-wght-normal.woff2" wght=400:600 -o "$work/$2.ttf"
  font subset "$work/$2.ttf" --unicodes="$3" --no-hinting --flavor=woff2 \
    --layout-features=calt,ccmp,locl,lnum,tnum,kern,mark,mkmk --output-file="$to/golos-ui-$2.woff2"
}

mkdir -p "$to"
trim latin latin '*'
trim cyrillic cyrillic '*'
trim latin-ext signs 'U+20B4,U+20B8,U+20BD'
cp "$from/LICENSE" "$to/LICENSE"
ls -l "$to"
