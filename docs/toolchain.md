# Toolchain

Bun installs the packages and runs the scripts; Node runs the tools. The rules for daily work are in `AGENTS.md` ("Toolchain"). This page explains how the parts fit together and why they were chosen.

## Who runs what

- **Bun** (the version in `.tool-versions`, also read by CI and mise; the `oven/bun` tag of the four Dockerfiles must equal it, which `make lint` checks) installs from `bun.lock` and runs `scripts/*.ts` (`bun scripts/<name>.ts`) and the `package.json` scripts (`bun run <script>`). `package-lock.json` does not exist; never run `npm install`.
- **Node** (`.nvmrc`) runs every tool: Vite, Vitest, Biome, Stylelint, Playwright, `tsc`. Call them as `bun run <bin>` or, in the Makefile and shell scripts, as the bare binary (the Makefile puts `node_modules/.bin` on `PATH`). Do not use `npx` or `bun x`: they download a package the lock did not install. Do not pass `--bun`: running the tools on the Bun runtime gave no speed-up and hung intermittently (liverty-music/frontend#1242).
- **`bun test` runs the unit specs** (`bun run test`, the commit hook; `bunfig.toml`, preload `test/bun/preload.ts`, which takes over from Vite the Aurelia conventions, the two `virtual:` modules, the `plain-date-engine` alias and `?raw` imports). The specs import `vitest`, which Bun serves (`globals = "vitest"`), so every spec runs under both runners. CI runs both: `make test` is Vitest with coverage and stays the gate, because Bun reports no branch coverage and `vitest.config.ts` enforces `branches`; the Storybook projects are Vitest only. A spec that reads a Vitest-only setting (`__vitest_worker__`) must read the Bun one too (`test/wait-for-default.spec.ts`).

## The build

- **`bun run build`** (`scripts/build.ts`, then `scripts/precompress.ts`) builds `dist/` for the three entry HTML files and their service worker; the Dockerfiles and CI run it, and `make verify-bundle-isolation` checks its output. It does what Vite's plugins did: the Aurelia conventions, the `virtual:` modules, the `import.meta.env` constants and the validate-descriptor stub (`scripts/bun-plugins.ts`), the fan-only isolation check from the source maps, `workbox-build` for the precache (imported dynamically: loaded first, it hangs the next `Bun.build`, Bun 1.5.0), and `hog error-tracking inject` and `upload` for the source maps when `POSTHOG_SOURCEMAP_API_KEY` is set. Bun 1.5.0 resolves the root-absolute URLs of an entry HTML against the file system, so `scripts/build.ts` stages each entry first. Vite remains for Vitest, Storybook, the dev and preview servers (`vite.config.ts`, including the CSP of the servers) and the reception app's own build (`vite.reception.config.ts`).

## Decisions

- **Vitest and Vite stay** (owner's decision, 2026-12-22). Storybook's component tests run in Vitest's browser mode, and `vitest` has `vite` as a peer dependency; another Storybook builder (`@aurelia/storybook` also supports webpack 5 and Rsbuild) would not remove either. The unit specs keep Vitest in CI for branch coverage, which shows the untested side of a condition on a line that did run; `bun test --coverage` reports only functions and lines. Do not run Vitest on the Bun runtime (`bun --bun vitest`): it is not clearly faster than on Node, and specs fail because Bun has no `sessionStorage`. liverty-music/frontend#1356 holds the measurements and says when to look again.
- **Not adopted** (measured in #1242): `bun fmt` (Biome is the formatter), `--linker isolated` (undeclared `@aurelia/*` dependencies; the licence plugin reads `npm ls`).
