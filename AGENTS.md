<poly-repo-context repo="frontend">
  <responsibilities>Aurelia 2 single-page PWA for music fans. Bun build, CUBE CSS methodology,
  Bun lint and format, Zitadel OIDC auth, Bun test, Vitest and Playwright testing.</responsibilities>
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
- **Run a change's `openspec` commands in your code worktree of the change** (or in `specification/.claude/worktrees/<change>`, which it is bound to), and commit `tasks.md` and `design.md` in that `specification` worktree. This repository's main checkout is bound to the `specification` main checkout, which does not hold the progress of a change in flight; write nothing there. `--store openspec-store`, which the generated skills tell you to add, uses the bound checkout too, so it makes no difference here. The `Using OpenSpec root` banner names the checkout a command used.
- **The store checkout must be bound.** `openspec/config.yaml` asks for a dedicated store checkout, and `openspec store bind <specification-checkout>` records which one a checkout or worktree uses. `add-worktree.sh` of the `change-workflow` skill binds a new worktree. Run `openspec doctor` on a fresh machine and at the start of every cloud thread; when nothing is bound, bind it as the README says ("Local setup", "Cloud") instead of cloning the store into this repository, as the CLI's hint suggests.
- **Every PR fills the template's OpenSpec Traceability section**: its change (`OpenSpec-Change`) and the store commit. Only new or different behavior needs a change. A fix that makes the code do what its living spec says, and work that keeps behavior (CI, tooling, documents, refactoring), cites `none` there; a fix names the spec in `OpenSpec-Spec` and carries a test that fails without it. When the living spec itself is silent or wrong, correct it in a `specification` PR of its own, without a change.
- **Never run `openspec archive` here.** The change's parent session, the one that planned it, closes it out (README "Lifecycle of a change", step 5).
- **`.agents/skills/openspec*` is generated** by the OpenSpec CLI, at the version `specification` pins; do not edit it (README "Upgrading OpenSpec").
- **Checks before a commit**: in a local session the commit hook runs `make pre-commit` (lint, and the unit specs named after the changed files) and the push hook runs `make pre-push` (`make check` without the unit tests, which CI runs); do not run them yourself just before. Cloud threads run no hooks: run `make check` before committing. CI is the gate.

## Toolchain: Bun installs and checks, Node runs the other tools

- **Bun** installs from `bun.lock`, runs `scripts/*.ts`, the `package.json` scripts and the unit specs (`bun run test`), and type checks (`bun check`), lints (`bun lint`) and formats (`bun fmt`) the code, with the settings in `bunfig.toml`. Run `bun lint` and `bun fmt` without paths: they cover the whole repository except what `.gitignore` and their `ignorePatterns` leave out, and `make lint` runs the same commands. `package-lock.json` does not exist; never run `npm install`.
- **Node** runs every other tool (Vite, Vitest, Stylelint, Playwright): call them as `bun run <bin>`. Do not use `npx` or `bun x`, which download a package the lock did not install, and do not pass `--bun`, which hung intermittently.
- Every unit spec runs under both `bun test` and Vitest (`make test`, the CI gate). A spec that reads a Vitest-only setting (`__vitest_worker__`) must read the Bun one too (`test/wait-for-default.spec.ts`).
- Before you change the build, a runner or a tool's version, read `docs/toolchain.md`: how the build works, and why Vitest and Vite stay.

## Cross-repo workflow (poly-repo)

A proto change reaches this repository through a specification Release and BSR (order: the specification repo's AGENTS.md; upgrade: the `consume-proto-release` skill). Never generate protobuf code locally.

**Do not open a PR, even a draft, before BSR gen completes** (`gh run list --repo liverty-music/specification --workflow buf-release.yml --limit 3`): CI fails on the missing types. Exception: the user explicitly asks for parallel review; then annotate the PR with "Depends on BSR gen for vX.Y.Z".

## Proto types (protobuf-es / Connect-ES v2)

Messages and services both come from `@buf/liverty-music_schema.bufbuild_es`; there is no `connectrpc_es` package. Use the v2 API (`create(FooSchema, { … })`), not v1 classes.

## Supported browsers

The app supports the latest release of Chrome and Safari, on the latest OS (the specs
"Supported browsers" of `fan/web/route/tickets` and `organizer/web/route/scanner` say the same).
CI's WebKit is Playwright's newest, so no older version is ever tested; code does not branch on a
browser version below the latest, and an `'onscrollend' in window` or `typeof IntersectionObserver`
guard is dead weight.

Engine differences are not version differences and stay, each with its reason where it is written:
the `@supports (timeline-trigger ...)` fallback of the Timetable's deal-in (Safari has no
`timeline-trigger`), the `initial-snap` keyframe stand-in for `scroll-initial-target`, the
`requestIdleCallback` `setTimeout` fallback (Safari has no `requestIdleCallback`), and `-webkit-`
spellings that are still the recommended form. The build `target` and the TypeScript `lib` follow
the supported browsers (ES2024).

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
- CSS rules live in `stylelint.config.js` and `stylelint-plugin-cube-css/`. Run `bun run lint:css` and read
  the failing rule's source in `stylelint-plugin-cube-css/lib/rules/` before working around it. Class
  attributes use CUBE bracket groups: `class="[ block ] [ composition ] [ utilities ]"`.
- A `stylelint-disable` comment disables a real problem and gives its reason after `--`; reviewers check
  the reason. No suppressions file exists: fix a new violation, or disable the one line.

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
- **Polite text stays** on purchase, refusal, money and settings screens, and on the entrance screen of in-app browsers (owner, 2027-01-02). A bulk rewrite into the friend voice was rejected on 2026-11-21; do not propose one unless the owner raises it.
- **English labels.** The sign-up action is "Sign Up"; common labels (Install, Follow, Hype) stay in English.
- **Reference strings.** Before writing a fan-facing string, compare it with `welcome.hero` and `timetable.celebration` in `src/locales/ja/translation.json`, and ask what the fan has already decided at that moment.
- **Look.** One dark "stage-lit" theme; light values are a change of their own. Magenta, electric blue and lime map to `primary`, `secondary` and `tertiary`. Use `--color-brand-primary` only where no text sits on it; text on a magenta fill uses the darker `primary` role. Glows are brand-coloured light, not elevation: use one only where the surface's own spec describes it. Every type style is set in Noto Sans JP; what a text is decides its typeface, not its size. The title of an Event or a Series, an Artist's name and the lines that address the fan (Welcome, a prompt card, a celebration, a quest ticket's hook) take `.typeface-brand` (851マカポップ) on title-large (22 px) or a larger style; screen titles, section headings and dialogs never do. Righteous is the logo typeface: the logo, the lane names, the Timetable card's artist name and ticket print (`src/styles/typefaces.css`, fan `design-tokens` spec). Artist bubbles, celebration, the virtual ticket and the FAB's equalizer glyph have no M3 counterpart and are the brand; their specs decide how they look.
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

Setup (prod test user, `bun run auth:capture:password:prod`, expired storageState): see the `e2e-auth` skill.

## Running E2E locally

- Run only the specs the change touches; CI runs the full suites.
- Run several specs against a build with two workers: `NODE_ENV=development bun scripts/build.ts && E2E_SERVER=preview bun run playwright test --workers=2 <specs>`. On the dev server, four workers and on-demand compiling starve the app under other sessions' load and fail tests with "App failed to start".
- Rebuild before a preview run: the push gate (`make pre-push`) leaves a production build in `dist/`.
- WebKit projects fail on WSL for missing system libraries; CI runs them.
- A run always starts its own server and fails when the port is taken, by another checkout or by your own `bun run start`: use `E2E_PORT=<free port>`.
- Set `trace: 'retain-on-first-failure'` per spec file (`test.use`), not suite-wide: it records every first run and slowed one deep-scroll test from 5 s to over 60 s.
- A canvas, WebGL or worker feature counts as verified only in the app (dev or preview server, which send the production Content-Security-Policy of `Caddyfile`, or prod), never in Storybook alone, which sends none. Assert the real state (`data-drawn="true"`), not one a fallback also reaches, and log a renderer start's failure instead of a bare `catch {}` (the v1.159.0 virtual ticket shipped with no effects that way).

## `overrides` in `package.json`

Before you add, change or remove an entry, read `docs/dependency-overrides.md`: it holds each entry's reason and exit condition. A security pin ends by removal, once the upstream package widens its range, never by a newer pin.

## Key technical decisions

- Artist discovery draws on Canvas 2D with Matter.js (`src/components/artist-bubbles/`), not the DOM, to keep 30+ animated elements fast on phones.
- State lives in singleton services observed by Aurelia (`OnboardingService`, `FollowStore`), which persist through `src/adapter/storage/`; no external state library.

## Review criteria (flag violations; quote the rule + link the existing code compared against)

- A layout that changes with the window's width changes at the Material 3 breakpoints: 600, 840, 1200 and 1600 px. Lint cannot check this, because `@container` conditions cannot read custom properties. A component adapting to its own container may use other widths.
- No direct `localStorage` in services — persist `@observable` state via `src/adapter/storage/` (cf. `follow-store.ts`).
- A route reachable without auth MUST set `data: { auth: false }` in `app-shell.ts`; the gate lives in `auth-hook.ts`, not components.
- RPC goes through a client in `src/adapter/rpc/client/` built with `createTransport`; auth is at the transport, not the call site. Resolve a client by its token in `src/adapter/rpc/clients.ts`, which loads its module at the first call: generated code (`*_pb.js`, `@bufbuild/protobuf`) is imported as a value only under `src/adapter/rpc/`, where a mapper turns it into an entity of `src/entities/`, and in the transport.
- A screen that calls a client while it opens for a guest names it in `rpcClients` of `ROUTE_SPECS`, so the page preloads it.
- Services export an `IName` token via `DI.createInterface()`, register `.singleton()`, and re-export the interface (cf. `concert-store.ts`).
- `@observable` mutations update optimistically and roll back on RPC failure (cf. `follow-store.ts follow()`).
- An RPC error is never swallowed. Outside the clients and the transport, read it with `isRpcError` and `rpcErrorCode` (`src/adapter/rpc/rpc-error.ts`), which also cover a client whose module could not be loaded, and not with `ConnectError`, whose module brings the protobuf runtime. An expected code becomes a state, mapped in the RPC client (cf. `wallet-public-key-client.ts` `get()`: NotFound → `null`) or in the route that shows it (cf. `checkout-route.ts` `explainAuthorizeCardFailure`); any other code is logged and shown as a retryable error, or rethrown.
- A screen reads every value it shows from the server by the resource's id (cf. `src/routes/order/order-route.ts` `loading` → `IOrderRpcClient`). The URL, history state and storage carry only ids and the user's own input (search terms, filters, `ref`); a display value such as a name, price or state is never handed from another screen. When no RPC returns the value, the read is missing from the change — raise it, do not work around it.
- Names are the ones the project defines: the organizer console is "Organizer Console" in every language, and no screen coins a product or brand name.
- Text is translated in templates (`t`, `& t`); a view-model getter that returns a translated string does not follow a language switch.
- A component's `@scope` is bounded or its styles sit in a shadow root: a generic class name in an unbounded scope restyles nested components.
- A UI change is looked at rendered (phone and PC, in each theme the surface has) and walked through its user story end to end; green stories and E2E are the floor, not the goal.
- Trigger: a template binding calls a view-model method (`if.bind="isOpen(row)"`). Check: if the method reads component state (`this.*`), it carries `@computed` (from `aurelia`), so the binding tracks what the method reads (cf. `src/routes/tickets/tickets-route.ts` `shownState`); without it, Aurelia re-evaluates the call only when its arguments change and the view does not re-render. Passing the state as extra arguments instead is the workaround this replaces. A method that reads only its arguments needs nothing. Source: #694, #717, #812.

</agent-rules>
