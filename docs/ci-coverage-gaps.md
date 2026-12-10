# E2E coverage gaps

The `ci-optimization` capability requires that every Playwright project **and
every individual spec** is either executed by CI or recorded here as a known
gap with a named control. A spec that no executed project matches is uncovered
even when every project passes, so this list is maintained at spec granularity,
not project granularity.

It exists because automated dependency merges treat a green `CI Success` as
authority to merge. Anything on this list is **not** verified by that gate, and
the automerge policy in the `dependency-update-automation` capability must
withhold the dependencies it governs.

## This list is enforced

```bash
bun run verify:e2e-coverage   # wired into `make lint`
```

`scripts/verify-e2e-coverage.ts` derives the executed set by reading which
projects the workflows actually invoke, then diffs it against every spec on
disk. It fails on three things:

| failure | meaning |
|---|---|
| `empty-project` | CI runs a project that matches no spec — it verifies nothing |
| `uncovered-spec` | a spec no project runs, and no gap below records |
| `stale-gap` | a gap entry that is now covered, or names a deleted spec |

The project list is derived, never hardcoded: a hardcoded one would claim full
coverage while CI ran something else, which is the exact failure this check
exists to catch.

`empty-project` is checked separately from the coverage diff on purpose. An
empty project removes nothing from the uncovered set, so a diff alone reports
success — which is how `pwa` ran **0 tests in 0 files** while CI called it
green, for as long as all three of its specs sat in `testIgnore`.

Adding a gap means editing `KNOWN_GAPS` in that script AND this file. The
script holds the machine-checkable claim; this file holds the reasoning and the
named control.

## What CI executes

| Config | Projects | Where |
|---|---|---|
| `playwright.config.mjs` | `functional`, `webkit-repro`, `chromium-control` | `ci.yaml` → `e2e` job |
| `playwright.config.mjs` | `smoke`, `onboarding` | `ci.yaml` → `smoke` job |
| `playwright.pwa.config.mjs` | `pwa` | `ci.yaml` → `prod-build` job, "Run PWA tests" |
| `playwright.smoke.config.mjs` | `post-deploy` | `push-image.yaml`, against the deployed URL |

## Known gaps

| Spec | Why it cannot run in CI | Named control | Dependencies left unverified |
|---|---|---|---|
| `e2e/pwa/pwa-install-prompt.spec.ts` | The banner is behind `auth.isAuthenticated` in `app-shell.html`, and CI cannot produce a `storageState` (same obstacle as `pwa-settings.spec.ts`). The spec is ALSO stale — see below. | `e2e/pwa/pwa-manifest.spec.ts` for what `vite-plugin-pwa` generates, and `src/services/pwa-install-service.spec.ts` for the banner logic itself. | Nothing that a dependency upgrade changes. The uncovered part is the end-to-end path from event to rendered banner, which is our own code. |
| `e2e/prod/complete-onboarding.guest.spec.ts` | Story `complete-onboarding` against **production** (`playwright.prod.config.mjs`): a new guest follows real Artists found by search, whose concerts only production has. | `e2e/functional/onboarding-flow.spec.ts` (the same flow against RPC mocks), `test/components/onboarding-progress.fixture.spec.ts`, `src/routes/timetable/timetable-route.spec.ts` (celebration and latch). | None: it exercises our own code end to end in production. |
| `e2e/prod/complete-onboarding.authenticated.spec.ts` | The sign-up payoff (celebration, then the post-signup sheet) for the prod E2E test user: needs `.auth/storageState.prod.json` from `bun run auth:capture:password:prod`. | `src/routes/timetable/timetable-route.spec.ts` (celebration then dialog), `test/routes/sign-in-callback-route.spec.ts` (scheduling after a sign-up), the post-signup dialog's unit tests and stories. | The browser's own permission and install prompts are not answered in headless Chromium. |
| `e2e/prod/open-a-shared-event-link.guest.spec.ts` | Story `open-a-shared-event-link` against **production** (`playwright.prod.config.mjs`). Needs a test Organizer's Event ids (`E2E_EVENT_*_ID`), which only exist in prod. | `test/routes/concert-route*.spec.ts` (page behaviour), backend `internal/adapter/linkpreview` tests (preview tags), and the Caddy check recorded in the change's design D4. | None: it exercises our own code end to end in production. |
| `e2e/prod/open-a-shared-event-link.authenticated.spec.ts` | Same, signed in as the prod E2E test user: needs `.auth/storageState.prod.json` from `bun run auth:capture:password:prod` (ESC `liverty-music/prod` credential). | `test/routes/sign-in-callback-route.spec.ts` (sign-up return), `test/routes/concert-route.fixture.spec.ts` (follow state). | None. |
| `e2e/prod/buy-tickets-first-come.authenticated.spec.ts` | Story `buy-tickets-first-come` against **production** in Stripe test mode, signed in as the prod E2E test user. Needs `.auth/storageState.prod.json`, a second fan's `.auth/storageState.prod.fan2.json` (Last ticket, two fans), an Event of the test Organizer on which the test user holds no tickets (`E2E_SALE_EVENT_ID`; its Tickets count against the per-account limit), the test Organizer's member session (`.auth/storageState.organizer.prod.json`) to open a fresh first-come sale on it, and two 16-minute waits for a hold to end. | `src/routes/checkout/checkout-route.spec.ts` (every checkout scenario), `test/routes/concert-route.spec.ts` (ticket section), backend issuance and checkout contract tests (stock, double tap, sweepers). | One confirmation email per Order, the card hold release and the ticket journey are not visible to a browser; they are checked against production data after the run. |
| `e2e/prod/attribute-a-purchase-to-a-referral-link.authenticated.spec.ts` | Story `attribute-a-purchase-to-a-referral-link` against **production** in Stripe test mode, signed in as the prod E2E test user. Needs `.auth/storageState.prod.json`, an Event of the test Organizer with an open first-come sale on which the test user can still buy 2 tickets (`E2E_REFERRAL_EVENT_ID`), and the test Organizer's member session (`.auth/storageState.organizer.prod.json`) to open a sale and read the purchases per referral code. | `e2e/functional/referral-link.spec.ts` (code survives sign-up), `src/routes/checkout/checkout-route.spec.ts` and `src/routes/new-lottery-entry/new-lottery-entry-route.spec.ts` (same Series, expiry), backend `referral_repo_test.go` (Record, ListStatsByEvent). | The `referrals` rows behind the counts are read from production data after the run. |
| `e2e/prod/resell-a-ticket.authenticated.spec.ts` | Story `resell-a-ticket` against **production** in Stripe test mode: the prod E2E test user lists, a second fan (`.auth/storageState.prod.fan2.json`) buys; "Two fans, one listing" also needs `.auth/storageState.prod.fan3.json`. Needs an Event of the test Organizer more than a day away on which neither fan holds tickets (`E2E_RESALE_EVENT_ID`), the test Organizer's member session (`.auth/storageState.organizer.prod.json`) to open a 2-ticket first-come sale on it, and a 16-minute wait for an abandoned hold. | `test/routes/concert-route.spec.ts`, `src/routes/checkout/checkout-route.spec.ts`, `test/routes/tickets-route.spec.ts` (resale screens), backend resale contract tests (holds, withdrawal races, issuance, refunds). | The sold email, the refund on the original charge, the Voided ticket and the Organizer's payout are checked against production data and the Stripe test dashboard after the run. |
| `e2e/prod/delete-my-account.guest.spec.ts` | Story `delete-my-account` against **production**: signs up a throwaway account (`e2e-delete-account-<epoch ms>@blackhole.postmarkapp.com`, Postmark's black hole domain, so the emails it triggers do not bounce) at the hosted login with a passkey from Playwright's virtual authenticator, deletes it from Settings after the fresh sign-in, checks it no longer signs in, signs up again with the same email and deletes that account too. A pull-request build has no identity provider to sign up at. | `test/routes/delete-account-route.fixture.spec.ts` (every withdrawal screen scenario), backend `user_uc_test.go` (`usecase/user/delete`, `list-deletion-blockers`) and the fan `UserService.Delete` handler tests (ID token checks). | None: it exercises our own code and the hosted login end to end in production. |
| `e2e/prod/recommend-liverty-music-to-a-friend.guest.spec.ts` | Story `recommend-liverty-music-to-a-friend` against **production**: shares the first concert the public sitemap lists, opens the shared address as a friend with Analytics on, follows the performer, signs up a throwaway account at the hosted login and deletes it again. The spec answers PostHog itself and reads the events there, so a run adds no usage events. A pull-request build has no identity provider and no sitemap. | `src/lib/analytics/page-view.spec.ts` (campaign values with the real SDK, through sign-up), `src/lib/share/` tests (the shared address). | What PostHog does with the events after it receives them. |
| `e2e/prod/hosted-login-offers-no-password-setup.guest.spec.ts` | The production hosted login offers no way to set a password: no Password choice on sign-up, the password-setting pages not found, no reset on the password page. It checks the patched Login V2 image (cloud-provisioning `zitadel-login/`), which only production runs; a pull-request build has no hosted login. | cloud-provisioning's `Zitadel Login` check runs the patch's unit tests, including each refused server action. | None: the patch's pages exist only in the deployed image. |
| `e2e/pwa/pwa-settings.spec.ts` | Needs `storageState` from `bun run auth:capture:password`, which drives a real OIDC login with a credential held in ESC. CI cannot obtain it; `.auth/` is gitignored. | **None today.** | Push-notification settings UI. Not a workbox control — the spec stubs `navigator.serviceWorker` wholesale, so it asserts nothing about a real service worker even when it does run. |

### Story scenarios no E2E covers

These scenarios have no end-to-end test in any configuration, CI or production.

| Scenario | Why | Named control |
|---|---|---|
| `stories/delete-my-account` "Ticket for next week" | Needs a throwaway account holding a Ticket for a Concert next week, which means a paid Order on a test Organizer's sale. The account then cannot be deleted until the day after the Concert, so every run would leave an account behind for a week. | `test/routes/delete-account-route.fixture.spec.ts` ("Fan with an upcoming ticket"), backend `user_uc_test.go` (`list-deletion-blockers` "Ticket for a concert next week"). |
| `stories/delete-my-account` "After the concert" | Needs the same account a day after its Concert. | Backend `user_uc_test.go` (`list-deletion-blockers` "Ticket for today's concert", "Ticket for a past concert"). |
| `stories/delete-my-account` "Fan whose concerts are over", the kept records | `delete-my-account.guest.spec.ts` covers the sign-out and the account no longer signing in, with an account that never held a Ticket. That the Order and Ticket records remain needs an account with a past Ticket, and is visible only in production data. | Backend `user_repo_test.go` (`entity/user/delete` "Purchases outlive the user") and `user_uc_test.go` (`usecase/user/delete` "User whose concerts are over"). |
| `stories/delete-a-fan-account` "Request by email" | The admin console signs in only with a Google Workspace account of the admin organization (`admin/hooks/auth-hook.ts`). No admin session can be captured for automation, and Google sign-in is not automated. | `test/admin/users/users-route.spec.ts` ("Registered fan", "Admin confirms", "Deleted"), backend admin `UserService.GetByEmail` / `Delete` tests. |
| `stories/delete-a-fan-account` "Fan with a ticket for an upcoming concert" | Same admin sign-in limit, plus a fan holding a Ticket for next week (see "Ticket for next week"). | `test/admin/users/users-route.spec.ts` ("Fan with an upcoming ticket"). |

Both gaps are recorded against the `authenticated` project and the
`playwright.pwa.config.mjs` `testIgnore` respectively, at the point of
exclusion, as the capability requires.

## The install-prompt reason was wrong, twice

Recorded because the wrong reason sat in `playwright.pwa.config.mjs` as a
`testIgnore` comment for as long as the spec was excluded, and two people
(the same one, twice) read it and moved on.

**It said Playwright cannot synthesise `beforeinstallprompt`.** Every one of
that spec's tests dispatches the event itself with `page.evaluate`. It never
waits for Chromium's install heuristics, and it never needed to. Chromium
exposes `BeforeInstallPromptEvent` in headless mode out of the box — measured
with and without `--enable-features=WebAppInstallation`, `true` in all three
configurations.

**The spec had also rotted while unrun.** It seeds `pwa.sessionCount` and
asserts on `pwa.installPromptDismissed`. No code reads or writes either key
any more (session counting moved to `ui.sessionCount`; the one-time cleanup
that deleted them was itself removed with the storage-name change of OpenSpec
`referral-attribution`), and the session-count gate the spec is written around no
longer exists in `PwaInstallService` at all. Run today it is 3 passed, 3
failed, and the three failures are the spec describing a version of the app
that has not existed for some time.

**The real obstacle is the auth gate**, which is the same one
`pwa-settings.spec.ts` has. That is worth knowing because it is the obstacle
that would have to be removed, and no amount of work on install heuristics
would have touched it.

This is the second exclusion reason in this file to survive review while being
false — `pwa-offline-cache.spec.ts` was the first. Both were inherited rather
than measured. An exclusion comment is a claim about the world, and it decays
at the same rate as the code it sits beside.

## Gaps that were closed

Recorded so the reasoning is not re-litigated, and so a stale exclusion reason
is not re-inherited.

- **`e2e/pwa/pwa-offline-cache.spec.ts`** was excluded as "Requires Service
  Worker + offline — not available in CI headless". That reason was wrong:
  `context.setOffline()` is a core Playwright API that works in headless
  Chromium. The *real* obstacle was different — `vite.config.ts` sets
  vite-plugin-pwa's `devOptions.enabled: false`, and the e2e web server is `bun run
  start`, so no service worker existed in the environment the spec ran against.
  Closed by running the PWA specs from `playwright.pwa.config.mjs` against
  `vite preview` over a production build.

  The spec's assertions were rewritten at the same time. It previously asserted
  `expect(bodyText).toBeTruthy()` — a check that passes when no service worker
  was ever registered, and could therefore never have detected a workbox
  regression. It now asserts that the service worker reaches `activated` and
  controls the page, and that the precache holds the app shell and its route
  chunks.

  It does **not** assert offline *navigation*. Playwright's offline emulation
  fails the top-level navigation before the service worker is consulted
  (`net::ERR_INTERNET_DISCONNECTED`), and with `registerType: 'prompt'` the
  worker does not always control the client at that moment. Precache contents
  are what a `workbox` / `vite-plugin-pwa` upgrade actually breaks, so that is
  what is asserted.

- **`e2e/functional/page-help-sheet-webkit.spec.ts`** had zero coverage: the
  `functional` project excluded it as "Covered by webkit-repro /
  chromium-control", and no CI job invoked either of those projects. Closed by
  adding both to the `e2e` job.

  The spec had rotted while unrun and needed three repairs: the help trigger had
  moved from the page header into the FAB launcher, `.sheet-body` had become
  ambiguous (`error-banner` mounts its own `bottom-sheet`), and the first-visit
  help auto-open had to be suppressed to reach the state under test.

## Open defect

`webkit-repro` is **intermittently red**: measured 8 passes / 2 failures over 10
local runs, against 3/3 for `chromium-control`. The failure is the regression
the spec exists to catch — the page-help bottom sheet dismisses itself shortly
after opening, on real WebKit only. The `IntersectionObserver` "just-opened"
guard that was supposed to fix it does not hold reliably.

CI's `retries: 2` will usually mask this. It should not be treated as a flaky
test to be retried away: it is an intermittent product defect on the engine
every iOS browser uses. Until it is fixed, this spec is a weak gate.
