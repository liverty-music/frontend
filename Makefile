.PHONY: lint lint-installed-dependencies lint-ci-image lint-bun-version pre-commit pre-push lint-brand-vocabulary lint-boundaries lint-route-loading lint-no-style lint-no-class-ternary lint-no-data-interpolation lint-no-bind-ternary lint-no-div-popover lint-no-div-role-status lint-templates fix test check verify-bundle-isolation verify-reception-bundle check-event-catalog

# Tools run from the project's own binaries (no `npx`: it costs about 0.5 s a call and
# downloads what the lockfile did not install). `bun run` and `bun scripts/<name>.ts`
# run the package.json scripts and the repository scripts; Node still executes the tools.
export PATH := $(CURDIR)/node_modules/.bin:$(PATH)

## lint: biome lint + format check + stylelint + typecheck + brand-vocabulary + import-boundaries + route-loading + e2e-coverage (matches CI)
lint: lint-installed-dependencies lint-ci-image lint-bun-version lint-brand-vocabulary lint-boundaries lint-route-loading lint-e2e-coverage
	biome lint src admin organizer reception shared test e2e
	biome format src admin organizer reception shared test e2e
	bun run lint:css
	# Invoke the project's own TypeScript compiler directly. `tsc` is
	# ambiguous: `@aurelia/vite-plugin`'s `plugin-conventions` pulls a transitive
	# `@typescript/typescript6` (TS 6.0) whose `tsc` bin can win the
	# `node_modules/.bin/tsc` symlink, so the typecheck would silently run on a
	# different compiler than the one pinned in package.json. Pin to the
	# installed `typescript` package.
	# tsconfig.json covers the apps (src, admin, organizer, reception, shared);
	# e2e/tsconfig.json covers the Playwright specs, which use BigInt literals
	# (ES2020) and so need a later target than the apps' ES2017.
	node ./node_modules/typescript/bin/tsc --noEmit
	node ./node_modules/typescript/bin/tsc --noEmit -p e2e

## pre-commit: what the commit hook (~/.claude/hooks/pre-commit-check.js) runs:
## the lint of `make lint` and the unit specs named after the changed files
## (scripts/pre-commit.sh). CI runs `make lint` and `make test` on everything.
pre-commit:
	scripts/pre-commit.sh

## pre-push: what the push hook runs before `git push`: the whole of `make check`
## (lint, unit tests, the bundle checks). E2E stays in CI.
pre-push: check

## lint-installed-dependencies: node_modules holds the versions package.json pins (a worktree
## keeps its old install after main moves a pin; stories then render at the wrong scale)
lint-installed-dependencies:
	bun scripts/check-installed-dependencies.ts

## lint-ci-image: the CI image pins the Playwright and Bun versions the repository uses
lint-ci-image:
	bun scripts/check-ci-image.ts

## lint-bun-version: the Dockerfiles install the Bun version pinned in .tool-versions
lint-bun-version:
	bun scripts/check-bun-version.ts

## check-event-catalog: fail when an analytics event constant is missing from
## the event catalogue on specification's main (a CI step; it needs the
## network). EVENT_CATALOG=<URL or file> reads another copy.
check-event-catalog:
	bun scripts/check-event-catalog.ts

## lint-boundaries: enforce src/ <-> admin/ <-> organizer/ <-> reception/ isolation (only shared/ crosses)
lint-boundaries:
	depcruise src admin organizer reception shared test

## lint-brand-vocabulary: enforce entity.* i18n namespace parity and known-entity rules
lint-brand-vocabulary:
	bun scripts/check-brand-vocabulary.ts

## lint-route-loading: no route may hold the view swap on its data (see non-blocking-menu-navigation)
lint-route-loading:
	bun run verify:route-loading

## lint-e2e-coverage: every Playwright spec is run by CI or recorded as a known gap
lint-e2e-coverage:
	bun run verify:e2e-coverage

## fix: auto-fix formatting and lint issues
fix:
	biome check --write src admin organizer reception shared test e2e

## test: unit + scripts projects with coverage (Vitest 4 test.projects layout)
## The `storybook` browser project is gated separately in CI (test-storybook).
test:
	vitest run --coverage --project=unit --project=unit-node --project=scripts

## lint-no-style: ban style attributes in templates (CSS owns presentation).
## The one exception (AGENTS.md "Inline styles"): an attribute that only sets CSS
## custom properties from data, e.g. style="--artist-hue: ${event.artistHue}".
lint-no-style:
	! grep -rn 'style[.= ]' --include='*.html' src/ | grep -vE 'style="(--[a-z0-9-]+: *\$$\{[^}"]*\};? *)+"'

## lint-no-class-ternary: ban class interpolation (use data-* instead)
lint-no-class-ternary:
	! grep -rn 'class="[^"]*$${' --include='*.html' src/

## lint-no-data-interpolation: ban data-* interpolation (use .bind)
lint-no-data-interpolation:
	! grep -rn 'data-[a-z-]*="[^"]*$${' --include='*.html' src/

## lint-no-bind-ternary: ban ternary in data-*.bind (pass state directly)
lint-no-bind-ternary:
	! grep -rn 'data-[a-z-]*\.bind="[^"]*?[^"]*"' --include='*.html' src/

## lint-no-div-popover: popover must use <dialog>, not <div> (multi-line aware)
lint-no-div-popover:
	! grep -Pzo '(?s)<div\b[^>]*\bpopover\b' -r --include='*.html' src/

## lint-no-div-role-status: status must use <output>, not <div> (multi-line aware)
lint-no-div-role-status:
	! grep -Pzo '(?s)<div\b[^>]*\brole="status"' -r --include='*.html' src/

## lint-templates: all template lint rules
lint-templates: lint-no-style lint-no-class-ternary lint-no-data-interpolation lint-no-bind-ternary lint-no-div-popover lint-no-div-role-status

## verify-bundle-isolation: build (scripts/build.ts), then assert the consumer
## entry graph contains no admin-origin chunk (OpenSpec `add-admin-console`,
## design D2) and no Temporal polyfill (OpenSpec `introduce-swappable-plain-date-lib`,
## D5), every route chunk holds its template, the service worker precaches no
## admin or organizer file, and the output has none of what Bun leaves that Vite
## replaced or resolved.
verify-bundle-isolation:
	bun run build
	bun run verify:bundle-isolation
	bun run verify:build-templates
	bun run verify:precache
	bun run verify:bundle-size
	bun run verify:no-temporal-polyfill
	# Vite replaces `import.meta.env`; Bun leaves it, and it is undefined in a browser.
	! grep -rlF 'import.meta.env' dist --include='*.js'
	# Vite bundles `new URL('./x.ts', import.meta.url)` (a worker); Bun leaves the
	# source path, which the page then requests and never gets.
	! grep -rlE "new URL\(['\"][^'\"]*\.ts['\"]" dist --include='*.js'
	# The consoles hand a `?inline` stylesheet to their shadow roots, which cannot
	# resolve an @import: the build must have inlined them. The directories exist
	# (so grep's status 2 cannot read as a pass) and the organizer's shared
	# stylesheet is in them.
	test -d dist/assets/admin -a -d dist/assets/organizer
	! grep -rlE '@import[ ]*(url\(|\\?")' dist/assets/admin dist/assets/organizer --include='*.js'
	grep -rlE '@layer reset' dist/assets/organizer --include='*.js' >/dev/null

## check: full local pre-commit check.
## Mirrors CI's fast lanes (Lint + Test). Playwright suites (smoke / e2e /
## visual) are CI-only — they require browser binaries, baseline screenshots
## from CI artifacts, and a running dev server, none of which are
## deterministic in pre-commit. Run those locally on demand via
## `playwright test --project=<name>`.
## verify-reception-bundle: build the reception app on its own (vite.reception.config.ts)
## and assert dist-reception/ holds no OIDC client or console code; prints the
## output size (OpenSpec `isolate-venue-reception`, design D4).
verify-reception-bundle:
	bun run build:reception
	bun run verify:reception-bundle

check: lint lint-templates test verify-bundle-isolation verify-reception-bundle
