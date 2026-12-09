---
name: e2e-auth
description: Authenticated E2E testing against production - the prod Zitadel test user, retrieving its password from ESC, capturing .auth/storageState.prod.json, running the prod specs, and recovering from an expired session. Use when driving protected routes in Playwright or when a storageState needs to be (re)captured.
---

## Authenticated E2E

All routes require authentication by default (`AuthHook` in `src/hooks/auth-hook.ts`). Public routes explicitly set `data: { auth: false }` in route config.

The dev environment is stopped, so sign in against production. Its Pulumi-managed test user is `e2e-test-password@liverty-music.app` (username and password). Capture runs headless against `https://liverty-music.app`; no dev server is needed.

1. Mirror the password from ESC into the gitignored file, without printing it:
   ```bash
   pulumi env get liverty-music/prod pulumiConfig.zitadel.e2eTestUser.password --value string --show-secrets > .auth/password.prod.md
   ```
2. Capture the session into `.auth/storageState.prod.json`:
   ```bash
   bun run auth:capture:password:prod
   ```
3. Run the prod specs (`playwright.prod.config.mjs`):
   ```bash
   bun run test:e2e:prod
   ```

Rules:

- A session file keeps working only until its refresh token is first used, unless the renewed session is written back. The `test` exported by `e2e/prod/session.ts` does that; any other script that opens a context from the file must write it back too.
- Do not rotate or reset the test user's password casually (`.auth/README.md` "Production" says why).
- If a protected route redirects away from the requested page, the session has expired: run the capture again.

Fixtures, the second and third fan and the Organizer's test member: `docs/prod-e2e-fixtures.md`. Credential files and the dev setup: `.auth/README.md`.
