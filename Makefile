.PHONY: lint pre-commit pre-push lint-brand-vocabulary lint-boundaries lint-route-loading lint-no-style lint-no-class-ternary lint-no-data-interpolation lint-no-bind-ternary lint-no-div-popover lint-no-div-role-status lint-templates fix test check verify-bundle-isolation verify-reception-bundle

## lint: biome lint + format check + stylelint + typecheck + brand-vocabulary + import-boundaries + route-loading + e2e-coverage (matches CI)
lint: lint-brand-vocabulary lint-boundaries lint-route-loading lint-e2e-coverage
	npx biome lint src admin organizer reception shared test e2e
	npx biome format src admin organizer reception shared test e2e
	npm run lint:css
	# Invoke the project's own TypeScript compiler directly. `npx tsc` is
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

## lint-boundaries: enforce src/ <-> admin/ <-> organizer/ <-> reception/ isolation (only shared/ crosses)
lint-boundaries:
	npx depcruise src admin organizer reception shared test

## lint-brand-vocabulary: enforce entity.* i18n namespace parity and known-entity rules
lint-brand-vocabulary:
	npx tsx scripts/check-brand-vocabulary.ts

## lint-route-loading: no route may hold the view swap on its data (see non-blocking-menu-navigation)
lint-route-loading:
	npm run verify:route-loading

## lint-e2e-coverage: every Playwright spec is run by CI or recorded as a known gap
lint-e2e-coverage:
	npm run verify:e2e-coverage

## fix: auto-fix formatting and lint issues
fix:
	npx biome check --write src admin organizer reception shared test e2e

## test: unit + scripts projects with coverage (Vitest 4 test.projects layout)
## The `storybook` browser project is gated separately in CI (test-storybook).
test:
	npx vitest run --coverage --project=unit --project=unit-node --project=scripts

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

## verify-bundle-isolation: build then assert the consumer entry graph
## contains no admin-origin chunk (OpenSpec `add-admin-console`, design D2) and
## no Temporal polyfill (OpenSpec `introduce-swappable-plain-date-lib`, D5).
verify-bundle-isolation:
	npm run build
	npm run verify:bundle-isolation
	npm run verify:bundle-size
	npm run verify:no-temporal-polyfill

## check: full local pre-commit check.
## Mirrors CI's fast lanes (Lint + Test). Playwright suites (smoke / e2e /
## visual) are CI-only — they require browser binaries, baseline screenshots
## from CI artifacts, and a running dev server, none of which are
## deterministic in pre-commit. Run those locally on demand via
## `npx playwright test --project=<name>`.
## verify-reception-bundle: build the reception app on its own (vite.reception.config.ts)
## and assert dist-reception/ holds no OIDC client or console code; prints the
## output size (OpenSpec `isolate-venue-reception`, design D4).
verify-reception-bundle:
	npm run build:reception
	npm run verify:reception-bundle

check: lint lint-templates test verify-bundle-isolation verify-reception-bundle
