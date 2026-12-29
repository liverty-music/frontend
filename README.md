# liverty-music

This project is bootstrapped by [aurelia/new](https://github.com/aurelia/new).

## Quick start

Install Node (`.nvmrc`) and [Bun](https://bun.com) (the version in `.tool-versions`; `mise install` reads it). Bun installs the dependencies from `bun.lock`, runs the scripts in `scripts/`, and type checks, lints, formats and tests the code (`bunfig.toml`); Node still runs Vite, Vitest, Stylelint and Playwright.

    bun install
    bun run start

Run unit tests:

    bun run test
Run Storybook:

    bun run storybook
Run Playwright e2e:

    bun run playwright install --with-deps
    bun run playwright test

## TailwindCSS Integration

This project includes TailwindCSS for utility-first CSS styling. TailwindCSS allows you to rapidly build custom user interfaces using low-level utility classes.

### Using TailwindCSS

TailwindCSS is automatically configured and ready to use. You can use any TailwindCSS utility classes in your HTML templates and components.

Example:
```html
<div class="max-w-md mx-auto bg-white rounded-xl shadow-md overflow-hidden">
  <div class="p-8">
    <h1 class="text-2xl font-bold text-gray-900">Hello TailwindCSS!</h1>
    <p class="text-gray-600">Build amazing UIs with utility classes.</p>
  </div>
</div>
```

### Customizing TailwindCSS

To customize your TailwindCSS configuration, create a `tailwind.config.js` file in your project root:

```js
module.exports = {
  theme: {
    extend: {
      colors: {
        'brand-blue': '#1fb6ff',
        'brand-purple': '#7e5bef',
      },
    },
  },
  plugins: [],
}
```

### TailwindCSS Resources

- [TailwindCSS Documentation](https://tailwindcss.com/docs)
- [TailwindCSS Cheat Sheet](https://tailwindcomponents.com/cheatsheet/)
- [Tailwind Components](https://tailwindui.com/)

## Start dev web server

    bun run start

## Build the app in production mode

    bun run build


## Unit Tests

    bun run test

Run unit tests in watch mode.

    bun run test:watch


## Playwright e2e test

You may need to install playwright test browsers if have not.

   bun run playwright install --with-deps

All e2e tests are in `e2e/`.

Run e2e tests with:

    bun run test:e2e

Note the playwright config automatically runs "bun run start" before playwright.

For more information, visit https://playwright.dev/docs/test-cli

## Measuring Discovery's frame rate

`scripts/measure-discovery-frames.ts` measures the bubble field of a
production build on the frame reference setup of the Discovery spec
("Physics-Based Bubble Animation", "The first bubble field bleeds in" and
"Revealed bubble names fade in on real time"): a guest's field of 50 artists, a
412 × 1,200 px viewport (where the field is tall enough to show 50 bubbles),
the network mocked, `config.json` served with `logLevel: info`, and analytics
on: its SDK and session recorder start during the entrance, as in production.
It prints, per run and as medians, against the spec's bounds:

| Scene | CPU throttling | Artists arrive |
|---|---|---|
| Entrance: frame intervals of the first 2.2 s | none | 300 ms after the first ghost |
| Names: time until every name is on screen | none | 2.2 s after the first ghost, once the entrance is over |
| Idle field, and the 2.5 s after a tap: frame intervals | 4x (`--throttle`) | 300 ms after the first ghost |

The mocked answers wait for the ghosts because answers that come at once reach
the canvas before any ghost, and no entrance with arriving names is played; the
script stops when the first field was not all ghosts bleeding in. A name cannot
show before its bubble, so the names are timed on a field that has settled.

The line `first load` comes before the rounds and is held to no bound: the
entrance of the first page the browser loads, its long frames with their
scripts, and when the page created its `AudioContext`. The rounds run in a
browser that is already warm and cannot show what a fan meets who has just
opened the browser: there, creating an `AudioContext` alone stopped the page for
0.2 s (2026-12-29). Read this line only when Chrome was started for the run on a
new `--user-data-dir`; to repeat it, close Chrome and start another.

Run it with `node`, which strips the types itself (`tsx` adds helpers to the
functions the script sends into the page, and they fail there):

    bun run build
    node scripts/measure-discovery-frames.ts --runs 5

Before the runs the script checks the computer and stops with a message when it
runs on battery (Chrome's Energy Saver lowers the refresh rate), or when the idle
field, unthrottled, does not hold a median frame interval of 17 ms. Numbers
taken in either state judge nothing. Close other work too: the check reads one
moment, and the load of the computer changes during the runs.

To judge a change, compare the builds instead of measuring one after the other.
Each `--build <name>=<dir>` is one column of the result; every round runs each
build once, in turn, in the same Chrome. `--hide <name>=<selector>` displays
nothing the selector matches in that build (outside shadow roots), to tell what
one element costs:

    node scripts/measure-discovery-frames.ts --cdp http://127.0.0.1:9222 --runs 5 \
      --build prod=../prod/dist \
      --build no-water=dist --hide no-water=discovery-water \
      --build new=dist

Playwright's Chromium in WSL draws with SwiftShader (the GPU emulated on the
CPU), so its frame rates are far lower than a phone's. Measure the bounds in a
Chrome with a real GPU instead. On Windows, start a separate Chrome profile with
the DevTools protocol open; with WSL's mirrored networking, the script in WSL
reaches it on `127.0.0.1`, and Chrome reaches the script's server on
`localhost`:

    /mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -Command \
      "Start-Process 'C:\Program Files\Google\Chrome\Application\chrome.exe' -ArgumentList \
      '--user-data-dir=C:\Users\<you>\AppData\Local\Temp\discovery-frames','--no-first-run',\
      '--disable-extensions','--window-size=460,1300','--remote-debugging-port=9222',\
      '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding',\
      '--disable-background-timer-throttling',\
      '--disable-features=UseEcoQoSForBackgroundProcess,CalculateNativeWinOcclusion','about:blank'"
    node scripts/measure-discovery-frames.ts --cdp http://127.0.0.1:9222 --runs 5

Without the four flags after the port, Windows ran the measured page at idle
priority, at about 60% of its speed (2026-12-29; which of them matters was not
separated). Keep the Chrome window visible while it runs: a hidden window gets
no frames.

On a laptop with performance and efficiency cores, also keep the measuring
Chrome on the performance cores. On an Intel Core 7 150U (logical processors 0-3
are the performance cores), the 4x idle field of the build compared against had
a median of 33 to 66 ms in 14 rounds out of 14, and 16.7 ms once Chrome was
pinned (2026-12-29), most likely because Windows ran the renderer on an
efficiency core. After starting Chrome, in PowerShell:

    Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
      Where-Object CommandLine -like '*discovery-frames*' |
      ForEach-Object { (Get-Process -Id $_.ProcessId).ProcessorAffinity = 0x0F }

The processes Chrome starts later inherit the mask.

Other options: `--trace` counts layout, style and paint events per second while
idle (tracing itself slows the frames, so read the bounds from a run without
it); `--stills <dir>` draws still frames from fixed inputs, and
`--compare <a> <b>` compares two such directories pixel by pixel, to check that
a change to the canvas code keeps the look. See the header of the script for
every option.

## Deployment Pipeline

Container images are built and promoted by `.github/workflows/push-image.yaml`:

- **Push to `main`** → dev Artifact Registry (`liverty-music-dev/frontend`). Every push runs the workflow; a per-run decision over the changed files picks one of:
  - **build** — when a build-relevant file changed (`src/**`, `public/**`, `scripts/**`, `package.json`, `bun.lock`, `vite.config.ts`, `Dockerfile`, `Caddyfile`, or the workflow itself): `web-app` is rebuilt and pushed as `:latest`, `:main`, `:<sha>`.
  - **inherit** — when nothing build-relevant changed (docs/CI only): no rebuild; the parent commit's digest is `crane copy`-ed onto `:<sha>`. This guarantees **every `main` commit has a resolvable dev `:<sha>` image**, so a release can be cut on `main` HEAD at any time.
- **GitHub Release** → prod Artifact Registry (`liverty-music-prod/frontend`). The release path never rebuilds — it promotes the exact dev `:<sha>` digest to prod via `crane copy` (byte-identical to what ran in dev). The bundle is env-agnostic; per-environment values come from `/config.json` at runtime.

See `cloud-provisioning/docs/runbooks/prod-image-tag-pinning.md` for the retag-failure recovery runbook.
