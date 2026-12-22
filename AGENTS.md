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

This repository carries no planning of its own: `openspec/config.yaml` declares `store: openspec-store` (the `liverty-music/specification` repository), so every `openspec` command run here resolves to that store, as the `Using OpenSpec root: openspec-store` banner confirms. The procedure for a change, local and cloud, is the `specification` README "Development workflow"; what binds a session here:

- **Before implementing**, read the change and the affected specs inside the change's `specification` worktree (see below; `openspec show <change>`, `openspec instructions apply --change <change>`, `openspec show <spec-id> --type spec`) and implement against the spec, not against memory.
- **The store must resolve.** Run `openspec doctor` on a fresh machine and at the start of every cloud thread; when the store is not registered, register a `specification` checkout as the README says ("Local setup", "Cloud").
- **A change lives in its own `specification` worktree** (`specification/.claude/worktrees/<change>`). Run its `openspec` commands there without `--store`, and check off `tasks.md` and update `design.md` there, committed. Run from this repository, `openspec` reads the store checkout on `main`, which does not hold the progress of a change in flight; write nothing there. This overrides the `openspec-*` skills and `/opsx` commands, which tell you to keep `--store` on every command.
- **Every PR cites its change**: the `OpenSpec-Change` (or `OpenSpec-Spec`) field and the store commit in the template's OpenSpec Traceability section.
- **The close-out is not run from this repository.** The change's `specification` session closes it out once every implementing PR has merged and the release is confirmed in production (`specification` README "Lifecycle of a change", step 5). Never run `openspec archive` here: through the store pointer it would rewrite the store checkout instead of the change's branch.
- **Checks before a commit**: in a local session the commit hook runs `make pre-commit` (lint, and the unit specs named after the changed files); do not run lint or tests yourself just before committing. Cloud threads run no repository hooks: there, run `make check` before committing. CI runs the whole suite and is the gate.

## Toolchain: Bun installs, Node runs the tools

- **Bun** (the version in `.tool-versions`, also read by CI and mise; the `oven/bun` tag of the four Dockerfiles must equal it, which `make lint` checks) installs from `bun.lock` and runs `scripts/*.ts` (`bun scripts/<name>.ts`) and the `package.json` scripts (`bun run <script>`). `package-lock.json` does not exist; never run `npm install`.
- **Node** (`.nvmrc`) runs every tool: Vite, Vitest, Biome, Stylelint, Playwright, `tsc`. Call them as `bun run <bin>` or, in the Makefile and shell scripts, as the bare binary (the Makefile puts `node_modules/.bin` on `PATH`). Do not use `npx` or `bun x`: they download a package the lock did not install. Do not pass `--bun`: running the tools on the Bun runtime gave no speed-up and hung intermittently (liverty-music/frontend#1242).
- **`bun test` runs the unit specs** (`bun run test`, the commit hook; `bunfig.toml`, preload `test/bun/preload.ts`, which takes over from Vite the Aurelia conventions, the two `virtual:` modules, the `plain-date-engine` alias and `?raw` imports). The specs import `vitest`, which Bun serves (`globals = "vitest"`), so every spec runs under both runners. CI runs both: `make test` is Vitest with coverage and stays the gate, because Bun reports no branch coverage and `vitest.config.ts` enforces `branches`; the Storybook projects are Vitest only. A spec that reads a Vitest-only setting (`__vitest_worker__`) must read the Bun one too (`test/wait-for-default.spec.ts`).
- **`bun run build`** (`scripts/build.ts`, then `scripts/precompress.ts`) builds `dist/` for the three entry HTML files and their service worker; the Dockerfiles and CI run it, and `make verify-bundle-isolation` checks its output. It does what Vite's plugins did: the Aurelia conventions, the `virtual:` modules, the `import.meta.env` constants and the validate-descriptor stub (`scripts/bun-plugins.ts`), the fan-only isolation check from the source maps, `workbox-build` for the precache (imported dynamically: loaded first, it hangs the next `Bun.build`, Bun 1.5.0), and `hog error-tracking inject` and `upload` for the source maps when `POSTHOG_SOURCEMAP_API_KEY` is set. Bun 1.5.0 resolves the root-absolute URLs of an entry HTML against the file system, so `scripts/build.ts` stages each entry first. Vite remains for Vitest, Storybook, the dev and preview servers (`vite.config.ts`, including the CSP of the servers) and the reception app's own build (`vite.reception.config.ts`).
- **Vitest and Vite stay** (owner's decision, 2026-12-22). Storybook's component tests run in Vitest's browser mode, and `vitest` has `vite` as a peer dependency; another Storybook builder (`@aurelia/storybook` also supports webpack 5 and Rsbuild) would not remove either. The unit specs keep Vitest in CI for branch coverage, which shows the untested side of a condition on a line that did run; `bun test --coverage` reports only functions and lines. Do not run Vitest on the Bun runtime (`bun --bun vitest`): it is not clearly faster than on Node, and specs fail because Bun has no `sessionStorage`. liverty-music/frontend#1356 holds the measurements and says when to look again.
- **Not adopted** (measured in #1242): `bun fmt` (Biome is the formatter), `--linker isolated` (undeclared `@aurelia/*` dependencies; the licence plugin reads `npm ls`).

## Cross-repo workflow (poly-repo)

This repo is one of four under `liverty-music/`: `specification` (proto schema + OpenSpec store), `backend`, `frontend`, `cloud-provisioning`. The full release process lives in the specification repo's AGENTS.md; the rules that bind work here are:

- **Dependency order**: specification PR merge → GitHub Release (`vX.Y.Z`) → BSR remote generation → this repo can build with the new types. Never generate protobuf code locally; consume it from BSR (see "Consuming New Proto Types" below).
- **Do not open a PR, even a draft, before BSR gen completes.** CI fails on the missing types and creates review noise. Start the code that needs the new types once the generated package is available. Exception: the user explicitly asks for parallel review; then annotate the PR with "Depends on BSR gen for vX.Y.Z".
- Monitor BSR gen with `gh run list --repo liverty-music/specification --workflow buf-release.yml --limit 3`.

## Consuming New Proto Types (after BSR gen)

The frontend is on **protobuf-es / Connect-ES v2**. The generated code comes from
the single `@buf/liverty-music_schema.bufbuild_es` package (the v2 major folds the
old `connectrpc_es` connect codegen into `protoc-gen-es` output — there is **no**
`connectrpc_es` package anymore; service descriptors are exported from the
`*_service_pb.js` files alongside the messages).

Upgrade procedure: see the `consume-proto-release` skill.

Open (or push) the PR only after this succeeds — do NOT open a draft PR before
BSR gen completes, as CI will fail on the missing types.

### v2 codegen conventions (protobuf-es v2)

- Messages are plain objects, not classes: build with `create(FooSchema, { … })`
  from `@bufbuild/protobuf` (import `FooSchema` from the `*_pb.js` file). For a
  nested message field you may pass its plain init object directly
  (`{ eventId: { value: id } }`) instead of a nested `create()`.
- Connect clients use `createClient(Service, transport)` (the v1
  `createPromiseClient` / `PromiseClient` are gone); `Service` is imported from
  the generated `*_service_pb.js`, not a separate `*_connect.js`.
- Well-known `Timestamp` is a plain message with no methods: use `timestampDate`
  / `timestampFromDate` from `@bufbuild/protobuf/wkt` (the v1 `.toDate()` /
  `Timestamp.fromDate()` are gone).
- Enums remain TypeScript `enum`s, unchanged from v1.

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

## Component Stories & Testing (Storybook + Vitest)

- `make test` runs `unit`, `unit-node` and `scripts` only. `unit-node` runs the specs listed in `test/node-environment-specs.json` in Node instead of jsdom (a spec not listed runs in jsdom; `node scripts/classify-node-specs.mjs` regenerates the list); the four storybook projects (`storybook`, `storybook-reduced-motion`, `storybook-more-contrast`, `storybook-ja`; see `vitest.config.ts`) run in a separate CI job (`storybook-test`).
- A story tagged `reduced-motion` runs in both storybook projects. It reads
  `matchMedia('(prefers-reduced-motion: reduce)')` and asserts the motion that matches, so one story
  covers both presentations. A story tagged `more-contrast` does the same with
  `prefers-contrast: more` in `storybook-more-contrast` (cf. the Foundations `ContrastLevel` stories).
- `storybook-ja` runs every story with `<html lang="ja">` (the `language` global), so Japanese text takes the medium
  line height and the fits-screen check covers it. It takes no screenshots: a story tagged `japanese` is compared with a
  baseline of its own (`<name>-ja`), and one tagged `latin-metrics` (it asserts the pixel size of Latin text) is skipped.
- Coverage thresholds: statements/functions/lines 70, **branches 60** (Vitest 4's `ast-v8` branch
  remapping counts far more branches than v2 — recalibrated, not a real regression).
- Node 25's broken Web Storage stub is replaced by a polyfill in `test/setup.ts` (Vitest 4 no longer
  forwards `--no-experimental-webstorage` to workers); a `matchMedia` stub lives there too.

### Story-authoring scope

Story presentational custom elements under `src/components/` — components whose render is a pure
function of their `@bindable` inputs — and, where a route's own layout needs checking, route components (see
"Route stories" below). Story files are colocated: `src/components/<name>/<name>.stories.ts`
(CSF3, `satisfies Meta<typeof X>` / `StoryObj<typeof meta>`). Do not tag them `test` or `autodocs`: Storybook
applies `test` to every story, and `.storybook/preview.ts` applies `autodocs`. Tag a story only to change how
it runs, such as `reduced-motion`.

- Enumerate each visually distinct state as a named story; expose `@bindable`s as `argTypes` controls.
  **This is a contract, not a nicety**: adding a new visual state (a new `@bindable` that selects
  loading/skeleton, `variant`, `selected`/`pressed`, empty/error, etc.) REQUIRES adding a named story for
  it in the same change — otherwise the state ships untested and the story set silently drifts. When a
  storied component's `.ts`/`.html`/`.css` changes, re-check its stories still represent it.
- **Storybook fidelity**: `.storybook/preview.ts` imports `../src/styles/main.css`, so stories render with
  the SAME global M3 tokens + utilities (`@layer` tokens/global/utility) as the app — the shared axe
  `color-contrast` rule then verifies REAL role/`on-*` contrast, and global primitives (`.skeleton`,
  `[data-selected-morph]`, state layers) actually render. **Do NOT remove that import**; without it stories
  test token-less fallback rendering and both a11y and visual baselines become meaningless.
- **Stories draw in pinned fonts** (`.storybook/fonts.ts`: Noto Sans JP, Righteous and Noto Color
  Emoji from the `@fontsource` packages), not the ones installed on the machine, so a layout assertion or a screenshot
  gives the same result on a laptop and in CI.
- **Global M3 primitives/tokens** (things in the `@layer` chain, not a single component) get their own
  `Foundations/*` story (see `src/styles/m3-primitives.stories.ts`) so new roles/utilities are contrast-
  and render-checked. Do NOT `toMatchScreenshot` an animated element (e.g. `.skeleton` shimmer) — the
  baseline is non-deterministic; assert DOM/a11y instead.
- Add `play` functions (`storybook/test`: `expect`/`within`/`userEvent`) for interaction assertions.
- a11y (axe) runs on every story and **fails** on violations (`.storybook/preview.ts` sets
  `a11y.test: 'error'`).
- A fits-the-screen check runs after every story under Vitest (`.storybook/fits-screen.ts`, wired
  in `preview.ts`) and **fails** when text is cut off or runs past the screen's edge, or a box lies
  outside it. It measures the story at its own width (its `viewport` global, else the browser's) with
  animations cancelled; text in a row that scrolls on purpose (an `overflow-x: auto | scroll`
  element narrower than the screen) and text with `text-overflow: ellipsis` is allowed. An element
  as wide as the screen that scrolls sideways counts as the page scrolling sideways, not as such a
  row, because a vertical-only scroller computes to the same `auto` on both axes. The limit: a
  vertical-only scroller narrower than the screen (a bottom sheet's body, a list with
  `max-inline-size`) reads as a row that scrolls on purpose, so text overflowing inside it is not
  reported; the check is a net for text that runs free, not a proof. A story that frames its content wider than its screen, or
  shows overflow on purpose, opts out with `parameters: { fitsScreen: { disable: '<reason>' } }`.
  Most stories run at the Vitest default width, so a component's layout on a phone is checked only by
  a story that sets a narrow viewport (`globals: { viewport: { value: 'mobile1' } }`, 320 px); give
  a component that holds text one (cf. `celebration-overlay.stories.ts`).
- **Wait on what the browser reports, never on a guess.** A story or spec that waits for
  something to finish uses the signal for it, bounded only by a failure deadline that says what
  was awaited: a scroll, `scrollEnded(scroll, action)` or `watchScrollRest(scroll)`
  (`.storybook/scroll-ended.ts`; `scrollend` is not sent for a scroll that moves nothing, so the
  helper rejects instead of hanging); a transition or animation, `transitionsEnded(el)`
  (`.storybook/transitions-ended.ts`, awaits each `Animation.finished`; it returns at once while
  the element has no animation yet, so wait for the state that starts it first, such as
  `hidden`); a state the component changes later, `waitFor(...)` in a story (it and `findBy*`
  fail after 10 s, set in `.storybook/preview.ts`; do not pass a shorter `timeout`) and a web-first assertion (`expect(locator)...`) in
  Playwright. A story does not count frames or `pause(n)` to wait for something to finish;
  `nextPaint()` (`.storybook/motion.ts`) is for reading what has been painted. A wait that
  proves something does *not* happen stays a bounded absence check.
- Shared config (i18n, global `svg-icon`/`bottom-sheet` registration, a11y param) lives in
  `definePreview(...)` in `.storybook/preview.ts`. `@storybook/addon-vitest` applies that file, with the
  framework's and the addons' previews, to every story it runs. `.storybook/vitest.setup.ts` must not apply
  project annotations itself: the addon skips its own provisioning when a setup file in `.storybook/`
  contains the word `setProjectAnnotations` (even in a comment), and Storybook 11 rejects the call.
- For DI/child-bound components use `defineAureliaStory({ template, props, register, items })` — e.g.
  register an `IErrorBoundaryService`/`I18N` mock via `items`, or drive an EA-published component from a host.

**Route stories**: a route component may have stories when every store and RPC client it resolves is
registered as a fake through `defineAureliaStory({ items })`, so nothing reaches the network. The template
puts the route inside `<au-viewport>`, as the app does: the shell, not the route's stylesheet, gives a
page its height and scroll (`au-viewport > *` in `src/styles/compositions.css`). A full page
is a connected component, and rendering one needs its data and modules mocked (Storybook, "Build pages
with Storybook"). Use one when the defect lives in the route's own layout (its scroll container, what
sits above what), which a component story does not render; cf. `src/routes/my-artists/my-artists-route.stories.ts`.
`src/app-shell.stories.ts` renders the real `AppShell` this way, with a stand-in `<au-viewport>` that shows the page: use it for what the shell composes (the grid, the FAB in the notch, snack and banner placement).

**Do NOT story**: `artist-bubbles` (canvas/Matter.js), or anything that needs live RPC, auth or canvas context.

### Visual regression

Baseline generation, the pinned container, and the CI job: see the `visual-baselines` skill.

### Layout record (refactors that must not change the layout)

Stories cover components; a CSS refactor can still move something on a screen no story renders.
Record the box of every element at the end of each e2e test before and after the change, then
compare: `LAYOUT_DIR=<dir> bun run playwright test --project=functional` on the base commit (a
separate worktree) and on the branch, then `bun run compare-layout -- <before> <after>`. Web fonts
are blocked while recording so text widths match. Re-run a test whose difference looks like an
animation frame before treating it as a change (`e2e/support/layout-record.ts`).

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

**Keeping the upstream package current is the root-cause remedy** for a
security pin. When it widens its range, delete the override and let normal
resolution take over; do not replace it with a newer pin.

Renovate can raise the version *inside* an override but cannot decide that an
override should cease to exist, which is why `overrides` are excluded from
automerge in `renovate.json`. A pull request touching one is a request for that
judgement, not a routine bump.

Five earlier entries are gone for the same reason and are worth knowing about as
precedent: `bfj` was dead (its origin, snarkjs, left with the ZKP feature) and
was deleted with zero lockfile change; `minimatch` had an equally dead origin
but was NOT inert — it forced `filelist`'s transitive resolution five majors
above what `filelist` asked for — so removing it needed a lockfile regeneration
and a verification run rather than a deletion. `fflate: "0.4.9"` was the third:
once the advisory fix shipped as `0.4.9`, the newest release inside
`posthog-js`'s `^0.4.8`, normal resolution picked it without help, and a global
override was no longer protecting anything — it was forcing `@vitest/ui`, which
asks for `^0.8.2`, down onto the `0.4` line. Renovate's proposal to raise the
pin to `0.8.3` would have inverted that and pushed `posthog-js` out of its range
instead; deleting the override let each consumer resolve inside its own.
`dompurify: "^3.4.13"` was the fourth: `posthog-js` itself came to require
`^3.4.13`, the exact range the override forced, so the override did nothing
and was deleted with zero lockfile change. `pixi-filters` > `pixi.js` was the
fifth: it existed while `pixi.js` was pinned to a prerelease, which
`pixi-filters`' peer range `>=8.0.0-0` cannot match, and went once the release
carrying the fix (pixijs/pixijs#12341, in 8.23.0) replaced the prerelease.

## Key Technical Decisions

### 1. Canvas + Matter.js for Artist Discovery

The artist discovery bubble UI uses HTML5 Canvas 2D with Matter.js physics engine. This was chosen over DOM-based animation for performance with 30+ animated elements on mobile. See `src/components/artist-bubbles/`.

### 2. DI + Service State Management

Application state (onboarding progress, a guest's followed artists) is managed through singleton services with Aurelia's native DI and observation. `OnboardingService` and `FollowStore` own their state, hydrate from localStorage on construction, and persist through the storage functions in `src/adapter/storage/`. No external state library is used — Aurelia's built-in observation system handles reactivity.

### 3. Sign-Up Detection from the OIDC State

The sign-in callback reads the flow a redirect started as from the OIDC state (`resolveAuthFlow`). A sign-up that created an account queues the post-signup dialog, except one started on a concert page. Sign-up and sign-in both return to the stored return-to, else to where the redirect started, else to `/timetable` (`src/routes/sign-in-callback/sign-in-callback-route.ts`).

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
