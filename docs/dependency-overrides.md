# Removed dependency overrides

`package.json` `overrides` force the version of a transitive dependency. The current entries and their exit conditions are in `AGENTS.md` ("`overrides`"). This page records how five earlier entries ended, as precedent for deciding when one can go.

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
