---
name: visual-baselines
description: Component-level visual regression with Vitest browser toMatchScreenshot - regenerating and committing screenshot baselines inside the pinned Playwright container, and reading storybook-test CI failures. Use when a visual change requires updating baselines or a visual test fails.
---

### Visual regression

Component-level only. A story compares an element with its baseline through
`expectScreenshot(element, name)` (`.storybook/screenshot.ts`; Vitest browser `toMatchScreenshot`,
pixelmatch, `allowedMismatchedPixelRatio: 0.001`). Do not call `expect.element(element)` with a bare
element: it retries a mismatch until the story times out. Baselines are **committed** under
`__screenshots__/**/*-chromium-linux.png` beside their stories and reviewed in the PR diff (no CI
artifact).

Stories are set in pinned copies of Noto Sans JP, Righteous and Noto Color Emoji
(`.storybook/fonts.ts`), never in the
fonts the machine has installed, so a local run (`bun run test-storybook`) compares with the same
baselines as CI. A version bump of either font package changes the baselines.

- Regenerate baselines INSIDE the pinned container, the environment CI compares in:
  ```bash
  # regenerate after an intentional visual change, then commit the PNGs
  docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/work -w /work -e HOME=/tmp \
    mcr.microsoft.com/playwright:v1.66.0-noble \
    node_modules/.bin/vitest run --project=storybook --project=storybook-ja --update
  ```
  `storybook-ja` owns the `<name>-ja` baselines of the stories tagged `japanese`; without it those stay
  stale and the `storybook-test` job fails on them (frontend#1277, 2026-12-15). After the run, check all four
  projects against the new files without `--update` (`--project=storybook --project=storybook-reduced-motion
  --project=storybook-more-contrast --project=storybook-ja`).
  `--user` keeps the files the run writes (`node_modules/.vite`, `.cache`, the PNGs) owned by you;
  without it they are root's, and the next commit gate fails with EACCES (2026-11-21: 371 files).
- The `storybook-test` CI job runs in that same image; on failure it uploads the Vitest HTML report
  (`storybook-test-report/`, which embeds the diff/actual images). Page-level visual regression
  (the old Playwright `mobile-visual`) has been retired — one visual pipeline only.
