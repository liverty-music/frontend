# Stage 1: Build the frontend application
# The Bun version is pinned in .tool-versions (scripts/check-bun-version.ts keeps this tag equal to it).
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS bun

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder

WORKDIR /app

# Copy package files
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY package.json bun.lock ./

# Install dependencies
RUN bun install --frozen-lockfile

# Copy source code
COPY . .

# The commit SHA names the PostHog release the source maps are uploaded for.
# It is not env-specific, so the bundle stays env-agnostic.
ARG GIT_SHA=""

# Build the application. No env-specific build-args: the resulting bundle
# is env-agnostic and fetches /config.json at runtime from a per-env K8s
# ConfigMap. See OpenSpec change `adopt-runtime-config-for-frontend`.
#
# When the PostHog key is mounted, the build uploads hidden source maps and
# deletes them (OpenSpec `capture-client-errors`, design D7). The key is a
# BuildKit secret, never a build-arg, so it stays out of the image history;
# without it the build is unchanged.
RUN --mount=type=secret,id=posthog_sourcemap_key,required=false \
	if [ -s /run/secrets/posthog_sourcemap_key ]; then \
		POSTHOG_SOURCEMAP_API_KEY="$(cat /run/secrets/posthog_sourcemap_key)" \
		GIT_SHA="$GIT_SHA" bun run build; \
	else \
		bun run build; \
	fi

# Defense-in-depth: assert every route chunk still contains its compiled
# template marker. Catches the class of bug that produced the v1.0.0
# blank-screen regression (template stripping when a build-time toggle
# interacts badly with the Aurelia Vite plugin).
RUN bun run verify:build-templates

# Defense-in-depth: assert the consumer entry (index.html) chunk graph
# references no admin-origin module. Guards the bundle-isolation invariant
# (OpenSpec change `add-admin-console`, design D2) against a stray
# src/ -> admin/ import sneaking admin code into the fan-facing bundle.
RUN bun run verify:bundle-isolation

# The fan image holds the fan app's files only: the consoles have images of
# their own, and a name under `/assets/` holds one content across the images
# (OpenSpec change keep-every-release-loadable, design D9).
RUN rm -r /app/dist/admin.html /app/dist/organizer.html \
	/app/dist/assets/admin /app/dist/assets/organizer

#----------------------------

# Stage 2: Serve with Caddy
FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

# Copy built assets from builder stage
COPY --from=builder /app/dist /srv

# Copy Caddyfile
COPY Caddyfile /etc/caddy/Caddyfile
RUN caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

# Expose port 80
EXPOSE 80
