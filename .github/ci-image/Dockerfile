# The image the CI jobs that need a browser run in: the official Playwright
# image (Chromium, WebKit and their system libraries) plus the Bun binary.
# Microsoft publishes no Playwright image with Bun, and `setup-bun` cannot run
# inside it (no `unzip`; an apt step would depend on the Ubuntu mirrors, which
# failed for hours on 2026-11-11). This stopgap ends when an official image
# carries Bun.
#
# Both tags move with Renovate: the Playwright tag with `@playwright/test`, the
# Bun tag with `.tool-versions`. `scripts/check-ci-image.ts` (run by `make lint`)
# fails when either differs. The `ci-image` job of .github/workflows/ci.yaml
# builds this file and names the image after its hash, so a change here reaches
# the jobs in the same run.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS bun
FROM mcr.microsoft.com/playwright:v1.66.0-noble
LABEL org.opencontainers.image.source="https://github.com/liverty-music/frontend"
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
