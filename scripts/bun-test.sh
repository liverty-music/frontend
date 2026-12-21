#!/usr/bin/env bash
# `bun test` for every unit spec (bunfig.toml), with the worker count
# vitest.config.ts uses: half the CPUs, or all but one on the gate that
# ~/.claude/hooks lets run alone (GATE_EXCLUSIVE=1), so that several worktrees
# running tests at once do not starve each other. CI sets CI and takes every CPU.
# The per-test and per-hook limit is 30 s, as `testTimeout` and `hookTimeout` in
# vitest.config.ts, above the 20 s deadline test/setup.ts gives `vi.waitFor`.
# Bun's own default is 5 s, and neither a `timeout` key in bunfig.toml (ignored)
# nor `setDefaultTimeout` in a preload (lost for every file after the first of a
# serial run) sets it for all files: only this flag does, so run unit specs
# through this script.
# `--isolate=modules` keeps one global object per worker and loads each file's
# modules afresh, where the default builds a new global per file: 0.73 of the
# default's wall-clock and 0.6 of its CPU on the 390 files (liverty-music/
# frontend#1242), with the same 4818 tests passing. The cost is that a spec can
# see what an earlier spec left on `globalThis`; a spec that sets a global must
# restore it. `--no-isolate` is faster still but failed 54 tests.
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
exec bun test --timeout=30000 --isolate=modules --parallel="$workers" "$@"
