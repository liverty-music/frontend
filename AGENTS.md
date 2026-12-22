<poly-repo-context repo="frontend">
  <responsibilities>Aurelia 2 single-page PWA for music fans. Bun build, CUBE CSS methodology,
  Biome linter, Zitadel OIDC auth, Bun test, Vitest and Playwright testing.</responsibilities>
  <essential-commands>
    bun run test-storybook # Storybook component tests (browser mode; regenerate visual baselines in the pinned Playwright container)
    bun run playwright test    # E2E tests (functional/smoke/onboarding/pwa — no visual project)
    E2E_PORT=<p> bun run playwright test # runs a worktree in isolation on its own dev server (default port 9000)
    NODE_ENV=development bun scripts/build.ts && E2E_SERVER=preview bun run playwright test # the same against the built app (what CI runs); NODE_ENV=development keeps import.meta.env.DEV code
    bun run build && bun run test:caddy # what only the Caddyfile does, behind the shipped Caddy image (needs Docker)
    bun run e2e:flows && bun run playwright show-report # the user stories' screens, step by step at a phone size (tests tagged @flow; screenshots via e2e/support/flow-shot.ts)
    bun run screenshots:install # by hand, never in CI: retake public/install-screenshots/ (the web app manifest's) from prod's public data; needs the font Noto Sans JP installed
  </essential-commands>
</poly-repo-context>

<agent-rules>

## OpenSpec (planning lives in the store)

Every change and spec of this repository lives in `liverty-music/specification`, the OpenSpec store `openspec-store` that `openspec/config.yaml` points to. The procedure for a change, local and cloud, is that repository's README "Development workflow". What binds a session here:

- **Before implementing**, read the change and the affected specs (`openspec instructions apply --change <change>`, `openspec show <spec-id> --type spec`) and implement against them.
- **Run a change's `openspec` commands in its own worktree**, `specification/.claude/worktrees/<change>`, without `--store`, and commit `tasks.md` and `design.md` there. Run from this repository, `openspec` reads the store checkout on `main`, which does not hold the progress of a change in flight; write nothing there. This overrides the `/opsx` commands, which tell you to keep `--store` on every command.
- **The store must resolve.** Run `openspec doctor` on a fresh machine and at the start of every cloud thread; when the store is not registered, register it as the README says ("Local setup", "Cloud").
- **Every PR cites its change**: the `OpenSpec-Change` (or `OpenSpec-Spec`) field and the store commit in the template's OpenSpec Traceability section.
- **Never run `openspec archive` here**: through the store pointer it would rewrite the store checkout instead of the change's branch. The change's `specification` session closes it out (README "Lifecycle of a change", step 5).
- **Checks before a commit**: in a local session the commit hook runs `make pre-commit` (lint, and the unit specs named after the changed files) and the push hook runs `make pre-push` (`make check`); do not run them yourself just before. Cloud threads run no hooks: run `make check` before committing. CI is the gate.

## Toolchain: Bun installs, Node runs the tools

- **Bun** (the version in `.tool-versions`, also read by CI and mise; the `oven/bun` tag of the four Dockerfiles must equal it, which `make lint` checks) installs from `bun.lock` and runs `scripts/*.ts` (`bun scripts/<name>.ts`) and the `package.json` scripts (`bun run <script>`). `package-lock.json` does not exist; never run `npm install`.
- **Node** (`.nvmrc`) runs every tool: Vite, Vitest, Biome, Stylelint, Playwright, `tsc`. Call them as `bun run <bin>` or, in the Makefile and shell scripts, as the bare binary (the Makefile puts `node_modules/.bin` on `PATH`). Do not use `npx` or `bun x`: they download a package the lock did not install. Do not pass `--bun`: running the tools on the Bun runtime gave no speed-up and hung intermittently (liverty-music/frontend#1242).
- **`bun test` runs the unit specs** (`bun run test`, the commit hook; `bunfig.toml`, preload `test/bun/preload.ts`, which takes over from Vite the Aurelia conventions, the two `virtual:` modules, the `plain-date-engine` alias and `?raw` imports). The specs import `vitest`, which Bun serves (`globals = "vitest"`), so every spec runs under both runners. CI runs both: `make test` is Vitest with coverage and stays the gate, because Bun reports no branch coverage and `vitest.config.ts` enforces `branches`; the Storybook projects are Vitest only. A spec that reads a Vitest-only setting (`__vitest_worker__`) must read the Bun one too (`test/wait-for-default.spec.ts`).
- **`bun run build`** (`scripts/build.ts`, then `scripts/precompress.ts`) builds `dist/` for the three entry HTML files and their service worker; the Dockerfiles and CI run it, and `make verify-bundle-isolation` checks its output. It does what Vite's plugins did: the Aurelia conventions, the `virtual:` modules, the `import.meta.env` constants and the validate-descriptor stub (`scripts/bun-plugins.ts`), the fan-only isolation check from the source maps, `workbox-build` for the precache (imported dynamically: loaded first, it hangs the next `Bun.build`, Bun 1.5.0), and `hog error-tracking inject` and `upload` for the source maps when `POSTHOG_SOURCEMAP_API_KEY` is set. Bun 1.5.0 resolves the root-absolute URLs of an entry HTML against the file system, so `scripts/build.ts` stages each entry first. Vite remains for Vitest, Storybook, the dev and preview servers (`vite.config.ts`, including the CSP of the servers) and the reception app's own build (`vite.reception.config.ts`).
- **Vitest and Vite stay** (owner's decision, 2026-12-22). Storybook's component tests run in Vitest's browser mode, and `vitest` has `vite` as a peer dependency; another Storybook builder (`@aurelia/storybook` also supports webpack 5 and Rsbuild) would not remove either. The unit specs keep Vitest in CI for branch coverage, which shows the untested side of a condition on a line that did run; `bun test --coverage` reports only functions and lines. Do not run Vitest on the Bun runtime (`bun --bun vitest`): it is not clearly faster than on Node, and specs fail because Bun has no `sessionStorage`. liverty-music/frontend#1356 holds the measurements and says when to look again.
- **Not adopted** (measured in #1242): `bun fmt` (Biome is the formatter), `--linker isolated` (undeclared `@aurelia/*` dependencies; the licence plugin reads `npm ls`).

## Cross-repo workflow (poly-repo)

This repo is one of four under `liverty-music/`: `specification` (proto schema + OpenSpec store), `backend`, `frontend`, `cloud-provisioning`. The full release process lives in the specification repo's AGENTS.md; the rules that bind work here are:

- **Dependency order**: specification PR merge → GitHub Release (`vX.Y.Z`) → BSR remote generation → this repo can build with the new types. Never generate protobuf code locally; consume it from BSR (`consume-proto-release` skill).
- **Do not open a PR, even a draft, before BSR gen completes.** CI fails on the missing types and creates review noise. Start the code that needs the new types once the generated package is available. Exception: the user explicitly asks for parallel review; then annotate the PR with "Depends on BSR gen for vX.Y.Z".
- Monitor BSR gen with `gh run list --repo liverty-music/specification --workflow buf-release.yml --limit 3`.

## Proto types (protobuf-es / Connect-ES v2)

The generated code comes from the single package `@buf/liverty-music_schema.bufbuild_es`; services are exported from its `*_service_pb.js` files, and there is no `connectrpc_es` package. Upgrade it with the `consume-proto-release` skill. Use the v2 API: `create(FooSchema, { … })` (a nested message field takes its plain init object), `createClient(Service, transport)`, and `timestampDate` / `timestampFromDate` from `@bufbuild/protobuf/wkt`.

## Supported browsers

The app supports the latest release of Chrome and Safari, on the latest OS (the specs
"Supported browsers" of `fan/web/route/tickets` and `organizer/web/route/scanner` say the same).
CI's WebKit is Playwright's newest, so no older version is ever tested; code does not branch on a
browser version below the latest, and an `'onscrollend' in window` or `typeof IntersectionObserver`
guard is dead weight.

Engine differences are not version differences and stay, each with its reason where it is written:
the `@supports (timeline-trigger ...)` and `(animation-timeline: ...)` fallbacks (and the
`initial-snap` keyframe stand-in for `scroll-initial-target`), the `requestIdleCallback`
`setTimeout` fallback (Safari has no `requestIdleCallback`), and `-webkit-` spellings that are
still the recommended form. The build `target` and the TypeScript `lib` follow the supported
browsers (ES2024).

## Aurelia 2 Conventions

General Aurelia 2 guidance comes from the `aurelia` skill (web-frontend plugin) and the docs
(`https://docs.aurelia.io/llms.txt`). This repository's choices on top of it:

- Inject with `resolve(IFoo)` as a property; no `@inject` and no constructor injection.
- Log through `resolve(ILogger).scopeTo('<ClassName>')`; `console.*` only before the logger
  exists (bootstrap failure in `main.ts`).
- A child tells its parent with a DOM event (`dispatchEvent(new CustomEvent(...))`) bound by
  `.trigger` in the parent template; no `.call` bindings.
- A component's entry and exit motion runs in `attaching` and `detaching`, which return the
  animation's completion so Aurelia awaits it before it shows or removes the DOM ("Return animation
  promises from `attaching` and `detaching`", Aurelia's animation guide, "Best Practices for
  Lifecycle Animations": https://docs.aurelia.io/developer-guides/animation/animation).
  A component is removed because its parent's state changed (`if.bind`, `repeat.for`), never in
  response to a custom event it dispatches. An event may report that an exit has started and when
  it ends, as `snack-leaving` does in `shared/ui/snack-bar/` for Aurelia rc.2's `repeat.for`, but it
  does not trigger the removal.
- Wait for queued DOM writes with `await tasksSettled()` (`@aurelia/runtime`), not `runTasks()`: the
  synchronous flush throws after 100 ms, which a slow phone reaches, and drops the writes still queued.
- Components register by convention (matching `.ts` + `.html` pair); `@customElement` only to
  set a name or an imported template (cf. `src/components/icons/`). Template dependencies use
  `<import from="...">`.
- No `any` in `src/` (Biome `noExplicitAny`; tests are exempt).
- CSS rules live in `stylelint.config.js`, not here: the `@layer` order of `src/styles/main.css`,
  `@scope` per block, one block per file, `data-*` exceptions, single-property utilities,
  colour tokens (no hex, `rgb()` or `hsl()`), logical properties, container queries over width
  media queries, grid items placed by a named area or line, never by number or `span`
  (`grid-column: row`, with `[row-start] … [row-end]` in the grid's template; items stacked in one
  cell share a `"stack"` area), and no `z-index` or `!important` (the `cube/*` rules come from
  `stylelint-plugin-cube-css/`). Run `bun run lint:css` and read the failing rule's source in
  `stylelint-plugin-cube-css/lib/rules/` before working around it. Class attributes use CUBE
  bracket groups: `class="[ block ] [ composition ] [ utilities ]"`.
- A component's stylesheet cannot undo a shared layer: it sets no margin, font or focus outline,
  repeats no value from `reset.css`, and reads only role tokens (the `overrides` in
  `stylelint.config.js`; `stylelint-plugin-cube-css/test/config/` shows what passes and fails).
- A `stylelint-disable` comment needs a rule name and a reason after `--`, and it must disable a
  real problem; lint fails otherwise. Reviewers check the reason.
- There is no list of known violations: `bun run lint:css` passes with no suppressions file, so a new
  violation fails at once. Fix it, or disable the one line with a reason.

### Inline styles (CUBE CSS)

Styling lives in stylesheets (CUBE layers, `@scope`). A template MAY set **CSS custom
properties from data** inline, and nothing else: `style="--artist-hue: ${event.artistHue}"`
is allowed; `style="color: …"`, layout, or any other declaration is not. Compute the value
when the data is built (e.g. `Concert.artistHue`), not in a custom attribute that runs per
element — a custom attribute whose only job is to copy a value into a custom property adds
a controller to every element it sits on.

## Designing HTML and CSS: Material Design 3

The fan app follows Material Design 3. The tokens it shares with the organizer console (state layers,
motion, type, elevation, focus ring, touch target) are in `shared/styles/m3-sys.css`; its own colour roles
and shape are in `src/styles/tokens.css`. Do not add a fan-only colour or shape token to the shared file.
When you design or change markup, styling or motion, look the guideline up before you choose a value. Do not recall a size,
color role or timing from memory: M1, M2 and M3 differ, and M3 Expressive replaced easing and duration
with springs for components (transitions still use easing and duration).

- **Local sessions: use the `m3-design` skill.** It holds the m3.material.io pages, the measurements
  printed in their images, the motion timings read from the sample videos, and the Web token values.
  In the PR description, name the page and the token or measurement behind each dimension, color role
  or motion value you set.
- **Local sessions: also read the `frontend-design` skill** (frontend-design plugin) when you design or
  change a screen. `m3-design` gives the values; `frontend-design` gives the judgment around them: copy
  on controls, errors and empty screens, restrained motion, and a screenshot review of the result. Where
  it asks you to choose a new palette, typeface or visual identity, this section and "Brand expression
  and copy voice" win: the fan app's look is already decided. Cloud threads may not have the plugin.
- **The skill is private, not part of this repository.** Google publishes the guideline text with no
  redistribution licence, and this repository is public, so the snapshot cannot live here. Cloud threads
  do not have the skill: read the component's or style's page on https://m3.material.io/ and say in the PR
  that the value comes from the site.
- Where the guideline and a page of this app differ on purpose, record the reason in a comment next to
  the rule, so a later reader does not "fix" it back.
- **Do not add `@material/web`.** Its components are shadow-root elements that fit neither the oklch tokens
  nor the CUBE `@layer` chain without a rewrite (archived change `adopt-m3-cube-ui-foundation`, design.md,
  Non-Goals), and the library has been in maintenance mode since June 2024 with no further work planned
  (material-components/material-web discussion #5642). M3 values come from the guideline and the
  `m3-design` skill, built in this app's own CSS.

## Brand expression and copy voice

Rules only; values live in `src/styles/tokens.css` and the fan `design-tokens` spec.

- **Voice.** Guides, dialogs and snack bars use a short, playful friend voice (Discord-like), not explanatory or formal sentences. After a tap, never ask again for the intent the tap already showed: acknowledge it and name the one step left.
- **Polite text stays** on purchase, refusal, money and settings screens. A bulk rewrite into the friend voice was rejected on 2026-11-21; do not propose one unless the owner raises it.
- **English labels.** The sign-up action is "Sign Up"; common labels (Install, Follow, Hype) stay in English.
- **Reference strings.** Before writing a fan-facing string, compare it with `welcome.hero` and `timetable.celebration` in `src/locales/ja/translation.json`, and ask what the fan has already decided at that moment.
- **Look.** One dark "stage-lit" theme; light values are a change of their own. Magenta, electric blue and lime map to `primary`, `secondary` and `tertiary`. Use `--color-brand-primary` only where no text sits on it; text on a magenta fill uses the darker `primary` role. Glows are brand-coloured light, not elevation: use one only where the surface's own spec describes it. Display and headline styles use Righteous. Artist bubbles, celebration, the virtual ticket and the FAB's equalizer glyph have no M3 counterpart and are the brand; their specs decide how they look.
- **Not a brand element:** the navigation bar's notch around the FAB departs from M3 because the `bottom-nav-bar` spec requires fixed tab positions and a sunk action menu that rests in its socket (see the comment in `bottom-nav-bar.css`).
- **Organizer console** keeps its own rule (magenta only for the page's primary action, the focus ring and the logo; organizer `design-tokens` spec).

## Component stories (Storybook + Vitest)

How to write a story, the checks that run on each one, route stories, the wait helpers and the layout record are in the `storybook-stories` skill: use it whenever you add or change a story, or a component that has one. Screenshot baselines are in the `visual-baselines` skill. The rules a review checks:

- A new visual state of a component (a `@bindable` that selects loading, `variant`, `selected`, empty, error and so on) gets a named story in the same change; otherwise the state ships untested.
- A story or spec waits on the signal the browser reports, never on counted frames or a fixed pause.
- `.storybook/preview.ts` keeps its import of `../src/styles/main.css`: without it, stories test token-less rendering and the contrast and visual checks mean nothing.
- `make test` runs the `unit`, `unit-node` and `scripts` projects; the storybook projects run in the `storybook-test` CI job. Coverage thresholds are in `vitest.config.ts`.

## Build template guard

- `verify:build-templates` (`scripts/verify-build-templates.ts`) — asserts each route chunk still contains
  a template-derived marker (see `scripts/verify-build-templates.lib.ts` `ROUTE_MARKERS`), guarding against
  template stripping. It runs in PR CI (the `prod-build` job, on the bundle `test:prod-build` built) and
  again in the Docker image build, not in `make check`. **If you change a route's template structure
  (remove/rename a marker class/element), update `ROUTE_MARKERS`**; `bun run build && bun run
  verify:build-templates` checks it locally. (A dashboard `loading-text` removal once broke the prod image
  build this way, before the check ran on PRs.)

## Organizer console guide (keep it in step)

The members' guide `organizer/guide/guide.html` (served at `/guide.html` on the
organizer origin) quotes the console's words and follows its flow, and
`specification/docs/organizer-console-story-map.md` is its source. **A change to
the organizer console's words or flow updates the matching chapter of the guide
and the developer document in the same change.** `test/organizer/guide.spec.ts`
catches a changed quoted word or a missing chapter id; reviewers check the rest
(order of steps, defaults, what the screens do not say) in the chapter of the
screen they change. A new screen gets its chapter in `organizer/guide/guide-link.ts`.

## Authenticated E2E Testing

All routes require authentication by default (`AuthHook` in `src/hooks/auth-hook.ts`). Public routes explicitly set `data: { auth: false }` in route config.

Authenticated E2E setup (prod test user, `bun run auth:capture:password:prod`, expired storageState): see the `e2e-auth` skill.

## Running E2E locally

- Run only the specs the change touches; CI runs the full suites.
- Run several specs against a build with two workers: `NODE_ENV=development bun scripts/build.ts && E2E_SERVER=preview bun run playwright test --workers=2 <specs>`. On the dev server, four workers and on-demand compiling starve the app under other sessions' load and fail tests with "App failed to start".
- Rebuild before a preview run: the pre-push gate (`make check`) leaves a production build in `dist/`.
- WebKit projects fail on WSL for missing system libraries; CI runs them.
- Another checkout may already serve port 9000 (`reuseExistingServer` would test it): use `E2E_PORT=<free port>`.
- Set `trace: 'retain-on-first-failure'` per spec file (`test.use`), not suite-wide: it records every first run and slowed one deep-scroll test from 5 s to over 60 s.
- A canvas, WebGL or worker feature counts as verified only in the app (dev or preview server, which send the production Content-Security-Policy of `Caddyfile`, or prod), never in Storybook alone, which sends none. Assert the real state (`data-drawn="true"`), not one a fallback also reaches, and log a renderer start's failure instead of a bare `catch {}` (the v1.159.0 virtual ticket shipped with no effects that way).

## `overrides` — exit conditions, not neglect

`package.json` carries three `overrides`. `playwright` and `playwright-core`
are version bindings and move on upgrade; `workbox-build` > `glob` is a security
pin. A new security pin belongs here too, with its exit condition, and is
resolved by REMOVAL rather than by upgrade.

| entry | why | exit condition |
|---|---|---|
| `playwright` (same version as `@playwright/test`) | `@vitest/browser-playwright` peers `playwright: *`, so a lock regeneration resolves the newest release while the CI container ships only the browsers of `@playwright/test`'s version | none — it always equals `@playwright/test`; Renovate moves both in the `playwright` group |
| `playwright-core` (same version as `@playwright/test`) | `@axe-core/playwright` asks for `playwright-core >= 1.0.0`, so a lock refresh hoists the newest core while `playwright` keeps its pinned one nested; the two `Page` types then differ and `tsc -p e2e` fails (frontend#779) | none — it always equals `@playwright/test`; it is in the same Renovate `playwright` group |
| `workbox-build` > `glob: ^14.0.8` | `workbox-build` 7.4.1, the latest, asks for `glob ^11`, which with its `minimatch ^10` has three advisories (GHSA-c6wh-w8c3-cv3g, GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249) | `workbox-build` asks for `glob >= 14.0.6`; delete the override then (Renovate is told not to update it, in `renovate.json`) |

Delete a security pin when the upstream package widens its range; do not replace it with a newer pin. Renovate cannot make that decision, so `overrides` are excluded from its automerge, and a pull request touching one asks for that judgment. How earlier entries ended: `docs/dependency-overrides.md`.

## Key technical decisions

- Artist discovery draws on Canvas 2D with Matter.js (`src/components/artist-bubbles/`), not the DOM, to keep 30+ animated elements fast on phones.
- State lives in singleton services observed by Aurelia (`OnboardingService`, `FollowStore`), which persist through `src/adapter/storage/`; no external state library.
- The sign-in callback tells a sign-up from a sign-in by the flow stored in the OIDC state (`resolveAuthFlow`, `src/routes/sign-in-callback/sign-in-callback-route.ts`).

## Review criteria (flag violations; quote the rule + link the existing code compared against)

- A layout that changes with the window's width changes at the Material 3 breakpoints: 600, 840, 1200 and 1600 px. Lint cannot check this, because `@container` conditions cannot read custom properties. A component adapting to its own container may use other widths.
- No direct `localStorage` in services — persist `@observable` state via `src/adapter/storage/` (cf. `follow-store.ts`).
- A route reachable without auth MUST set `data: { auth: false }` in `app-shell.ts`; the gate lives in `auth-hook.ts`, not components.
- Any `attached()` that adds a listener / starts a `requestAnimationFrame` / subscribes MUST release it in `detaching()` (cf. `timetable-grid.ts`).
- RPC goes through a client in `src/adapter/rpc/client/` built with `createTransport`; auth is at the transport, not the call site.
- Services export an `IName` token via `DI.createInterface()`, register `.singleton()`, and re-export the interface (cf. `concert-store.ts`).
- `@observable` mutations update optimistically and roll back on RPC failure (cf. `follow-store.ts follow()`).
- A ConnectError is never swallowed. An expected code becomes a state, mapped in the RPC client (cf. `wallet-public-key-client.ts` `get()`: NotFound → `null`) or in the route that shows it (cf. `checkout-route.ts` `explainAuthorizeCardFailure`); any other code is logged and shown as a retryable error, or rethrown.
- A screen reads every value it shows from the server by the resource's id (cf. `src/routes/order/order-route.ts` `loading` → `IOrderRpcClient`). The URL, history state and storage carry only ids and the user's own input (search terms, filters, `ref`); a display value such as a name, price or state is never handed from another screen. When no RPC returns the value, the read is missing from the change — raise it, do not work around it.
- Names are the ones the project defines: the organizer console is "Organizer Console" in every language, and no screen coins a product or brand name.
- Text is translated in templates (`t`, `& t`); a view-model getter that returns a translated string does not follow a language switch.
- A component's `@scope` is bounded or its styles sit in a shadow root: a generic class name in an unbounded scope restyles nested components.
- A UI change is looked at rendered (phone and PC, in each theme the surface has) and walked through its user story end to end; green stories and E2E are the floor, not the goal.
- Trigger: a template binding calls a view-model method (`if.bind="isOpen(row)"`). Check: if the method reads component state (`this.*`), it carries `@computed` (from `aurelia`), so the binding tracks what the method reads (cf. `src/routes/tickets/tickets-route.ts` `shownState`); without it, Aurelia re-evaluates the call only when its arguments change and the view does not re-render. Passing the state as extra arguments instead is the workaround this replaces. A method that reads only its arguments needs nothing. Source: #694, #717, #812.

</agent-rules>
