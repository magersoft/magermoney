#!/bin/sh
# From apps/web after the usual local E2E build and setup:
#   sh e2e/slow-frames.sh
# Add 150 ms to every animation frame to catch assertions made during a handover.
# Only the five checks that time how fast drawing stops need the normal frame rate.
set -eu
E2E_SLOW_FRAMES=1 bun run test:e2e --workers=3 --grep-invert '@frame-rate' "$@"
