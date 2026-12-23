# Dependency overrides

`package.json` `overrides` force the version of a transitive dependency. Every entry has an exit condition.

## Current entries

`package.json` carries three `overrides`. `playwright` and `playwright-core`
are version bindings and move on upgrade; `workbox-build` > `glob` is a security
pin. A new security pin belongs here too, with its exit condition, and is
resolved by REMOVAL rather than by upgrade.

| entry | why | exit condition |
|---|---|---|
| `playwright` (same version as `@playwright/test`) | `@vitest/browser-playwright` peers `playwright: *`, so a lock regeneration resolves the newest release while the CI container ships only the browsers of `@playwright/test`'s version | none — it always equals `@playwright/test`; Renovate moves both in the `playwright` group |
| `playwright-core` (same version as `@playwright/test`) | `@axe-core/playwright` asks for `playwright-core >= 1.0.0`, so a lock refresh hoists the newest core while `playwright` keeps its pinned one nested; the two `Page` types then differ and `bun check -p e2e` fails (frontend#779) | none — it always equals `@playwright/test`; it is in the same Renovate `playwright` group |
| `workbox-build` > `glob: ^14.0.8` | `workbox-build` 7.4.1, the latest, asks for `glob ^11`, which with its `minimatch ^10` has three advisories (GHSA-c6wh-w8c3-cv3g, GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249) | `workbox-build` asks for `glob >= 14.0.6`; delete the override then (Renovate is told not to update it, in `renovate.json`) |

Delete a security pin when the upstream package widens its range; do not replace it with a newer pin. Renovate cannot make that decision, so `overrides` are excluded from its automerge, and a pull request touching one asks for that judgment.

## Removed entries

How five earlier entries ended, as precedent for deciding when one can go.

`bfj` was dead (its origin, snarkjs, left with the ZKP feature) and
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
