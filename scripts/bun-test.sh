#!/usr/bin/env bash
# `bun test` for every unit spec (bunfig.toml), with the worker count
# vitest.config.ts uses: half the CPUs, or all but one on the gate that
# ~/.claude/hooks lets run alone (GATE_EXCLUSIVE=1), so that several worktrees
# running tests at once do not starve each other. CI sets CI and takes every CPU.
# Extra arguments are `bun test` arguments (path filters, --pass-with-no-tests).
set -euo pipefail

cpus=$(nproc)
if [ -n "${CI:-}" ]; then
	workers=$cpus
elif [ "${GATE_EXCLUSIVE:-}" = 1 ]; then
	workers=$((cpus > 1 ? cpus - 1 : 1))
else
	workers=$((cpus / 2 > 1 ? cpus / 2 : 1))
fi
exec bun test --parallel="$workers" "$@"
