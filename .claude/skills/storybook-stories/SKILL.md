---
name: storybook-stories
description: >-
  How this repository writes Storybook stories and what checks each one: projects and tags, axe and fits-the-screen checks, wait helpers, route stories with fakes, the layout record for CSS refactors. Use it when you change a *.stories.ts file or a component that has stories, add a visual state, fix the storybook-test job, or refactor CSS that must not move the layout.
---

# Storybook stories

- `make test` runs `unit`, `unit-node` and `scripts` only. `unit-node` runs the specs listed in `test/node-environment-specs.json` in Node instead of jsdom (a spec not listed runs in jsdom; `node scripts/classify-node-specs.mjs` regenerates the list); the four storybook projects (`storybook`, `storybook-reduced-motion`, `storybook-more-contrast`, `storybook-ja`; see `vitest.config.ts`) run in a separate CI job (`storybook-test`).
- A story tagged `reduced-motion` runs in both storybook projects. It reads
  `matchMedia('(prefers-reduced-motion: reduce)')` and asserts the motion that matches, so one story
  covers both presentations. A story tagged `more-contrast` does the same with
  `prefers-contrast: more` in `storybook-more-contrast` (cf. the Foundations `ContrastLevel` stories).
- `storybook-ja` runs every story with `<html lang="ja">` (the `language` global), so Japanese text takes the medium
  line height and the fits-screen check covers it. It takes no screenshots: a story tagged `japanese` is compared with a
  baseline of its own (`<name>-ja`), and one tagged `latin-metrics` (it asserts the pixel size of Latin text) is skipped.

## Story-authoring scope

Story presentational custom elements under `src/components/` — components whose render is a pure
function of their `@bindable` inputs — and, where a route's own layout needs checking, route components (see
"Route stories" below). Story files are colocated: `src/components/<name>/<name>.stories.ts`
(CSF3, `satisfies Meta<typeof X>` / `StoryObj<typeof meta>`). Do not tag them `test` or `autodocs`: Storybook
applies `test` to every story, and `.storybook/preview.ts` applies `autodocs`. Tag a story only to change how
it runs, such as `reduced-motion`.

- Enumerate each visually distinct state as a named story; expose `@bindable`s as `argTypes` controls.
  A new visual state gets its story in the same change (`AGENTS.md`). When a storied component's `.ts`/`.html`/`.css` changes, re-check its stories still represent it.
- **Storybook fidelity**: `.storybook/preview.ts` imports `../src/styles/main.css`, so stories render with
  the same global M3 tokens + utilities (`@layer` tokens/global/utility) as the app — the shared axe
  `color-contrast` rule then verifies real role/`on-*` contrast, and global primitives (`.skeleton`,
  `[data-selected-morph]`, state layers) actually render. Do not remove that import; without it stories
  test token-less fallback rendering and both a11y and visual baselines become meaningless.
- **Stories draw in pinned fonts** (`.storybook/fonts.ts`: Noto Sans JP, Righteous and Noto Color
  Emoji from the `@fontsource` packages, the brand typeface from `src/styles/brand-typeface/`), not the ones installed on the machine, so a layout assertion or a screenshot
  gives the same result on a laptop and in CI.
- **Global M3 primitives/tokens** (things in the `@layer` chain, not a single component) get their own
  `Foundations/*` story (see `src/styles/m3-primitives.stories.ts`) so new roles/utilities are contrast-
  and render-checked. Do not `toMatchScreenshot` an animated element (e.g. `.skeleton` shimmer) — the
  baseline is non-deterministic; assert DOM/a11y instead.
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
  `nextPaint()` (`.storybook/motion.ts`) is for reading what has been painted.
- **A View Transition** starts its animations in the browser's own time: watch for it before
  the action (`watchViewTransition`, `.storybook/view-transition.ts`), which reads the
  pseudo-elements when they are `ready` and hands back `finished`.
- **A wait that proves something does *not* happen** ends at the moment it would have
  happened: a snack's display time on a `StoryClock` (`.storybook/story-clock.ts`), the
  `scrollend` or observer report that would act, `nextTask()` (`.storybook/motion.ts`) once
  the promise that would act has settled, or nothing at all when the handler runs inside the
  call. Only where nothing marks that moment does it stay a fixed window, with a comment that
  says why.
- **Change the window's size with `atSize` / `atWidth`** (`.storybook/viewport.ts`), not with
  `page.viewport` alone: `page.viewport` can resolve before the story has rendered at the new size,
  so a component's `ResizeObserver` or `resize` listener may never hear of it. The helpers wait for
  that report, after the change and again after putting the window back.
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

**Do not story**: `artist-bubbles` (canvas/Matter.js), or anything that needs live RPC, auth or canvas context.

## Layout record (refactors that must not change the layout)

Stories cover components; a CSS refactor can still move something on a screen no story renders.
Record the box of every element at the end of each e2e test before and after the change, then
compare: `LAYOUT_DIR=<dir> bun run playwright test --project=functional` on the base commit (a
separate worktree) and on the branch, then `bun run compare-layout -- <before> <after>`. Web fonts
are blocked while recording so text widths match. Re-run a test whose difference looks like an
animation frame before treating it as a change (`e2e/support/layout-record.ts`).
