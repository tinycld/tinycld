# syntax=docker/dockerfile:1.7
#
# Requires BuildKit (the RUN --mount=type=cache lines below are BuildKit-only).
# The deploy path (dokku) builds with BuildKit on. debug-docker-build.sh sets
# DOCKER_BUILDKIT=1 to match — never build this with DOCKER_BUILDKIT=0, or the
# cache mounts are silently ignored AND the `# syntax` directive is treated as a
# plain comment (no error, just no caching).
#
# Build pipeline assumes the build context is the ASSEMBLED WORKSPACE ROOT:
#
#   <context>/                 # the pnpm workspace root (NOT a git repo)
#       package.json           # packageManager: pnpm@<ver>; tsx devDep; postinstall
#       pnpm-workspace.yaml     # member list + pnpm settings (nodeLinker: hoisted)
#       pnpm-lock.yaml          # pinned lockfile (from the release asset)
#       .npmrc                 # minimal (pnpm settings live in pnpm-workspace.yaml)
#       tinycld.packages.ts    # member enumeration used by the generator
#       scripts/link-members.ts # links members into node_modules/@tinycld/ (postinstall)
#       tests/                 # shared unit-test stubs
#       tinycld/               # the MERGED member: app shell at its root +
#           core/              #   @tinycld/core nested here (Go module tinycld.org/core)
#           package-scripts/   #   the tinycld-pkg CLI nested here
#           server/            #   the app's Go module tinycld.org/tinycld (generator output)
#           scripts/           #   the generator (scripts/generate.ts) + runtime scripts
#           app/ lib/ ...      #   Expo Router route tree + app source
#       contacts/ mail/ ...    # feature members (each its own sibling repo)
#
# Post-merge layout: the app shell, @tinycld/core, and @tinycld/package-scripts
# all live INSIDE the single `tinycld/` member (previously two separate `app/` +
# `core/` members). The generator is tinycld/scripts/generate.ts (run by the
# workspace-root `postinstall`). CI assembles this tree first (e.g.
# `@tinycld/bootstrap --assemble-only --with <features>`) and then builds with
# the workspace root as context:
#
#   docker build -f tinycld/Dockerfile -t tinycld <workspace-root>
#
# `pnpm install --frozen-lockfile` at the root installs the pinned graph; the
# postinstall runs the generator then link-members (linking every member under
# node_modules/@tinycld/<name> plus @tinycld/app-generated → tinycld/lib/generated).
# The generator materializes tinycld/lib/generated/, tinycld/tinycld.config.ts,
# tinycld/tinycld.seeds.ts, route re-exports under tinycld/app/(app)/<slug>/,
# tinycld/server/{package_extensions.go,go.work,pb_migrations/,pb_hooks/,
# bundled-packages.json}, etc. The Go app module is tinycld.org/tinycld at
# tinycld/server/ with `replace tinycld.org/core => ../core/server` and a
# generated go.work wiring each feature's ../../<x>/server.
#
# RUNTIME LAYOUT (rebuild-from-scratch model). The image bakes a PRISTINE first
# build at /opt/tinycld-baked; the entrypoint copies it to a build dir at first
# boot. Each build dir is a complete workspace; the `current` symlink selects the
# live one. Mutable state lives at /workspace, OUTSIDE the swapped build tree.
#   /opt/tinycld-baked/         pristine baked workspace (root manifests,
#                               node_modules, feature siblings, tinycld/ member)
#   /workspace/                 STATE root (resolveStateDir()): pb_data/, releases/,
#                               builds/, .pnpm-store/, current → builds/<id>/tinycld
#   /workspace/builds/<id>/     a complete build (a copy of the baked tree or one
#                               assembled by the in-app rebuild). Its tinycld/ holds
#                               the binary (resolveServerDir()), server/, lib/, app/.
#   /workspace/current/         symlink → the active build's tinycld/ (the binary's
#                               dir; goSrcDir = current/server, core at current/core)

# Pre-builder: compiles the standalone `export-types` Go binary used by the
# workspace postinstall (see tinycld/scripts/export-types.ts). The binary
# regenerates core/types/pbSchema.ts + pbZodSchema.ts from migrations so the
# subsequent `expo export` can typecheck every package's collections.ts /
# types.ts. It imports only core/coreserver — pure Go, like every other binary
# built here, so we don't drag a C toolchain into the lean web-builder Node
# stage just to write two TS files.
#
# Sources copied: tinycld/core/server plus the vendored PocketBase fork it
# `replace`s to. core/server/go.mod carries
# `replace ganigeorgiev.com/pocketbase/pocketbase => ../../third_party/pocketbase`
# (core's jsvm registration needs the fork-only jsvm.Config.OnInit), which from
# /src/core/server resolves to /src/third_party/pocketbase — so the fork must be
# staged at that exact path or the build fails with "replacement directory ...
# does not exist". The go-builder stage below gets this for free by copying the
# whole tinycld/ member; this stage copies a narrow subset, so it needs the
# fork explicitly.
#
# The go-builder stage below builds the real Linux runtime binary
# from the full workspace; this stage is throwaway, ~50 lines of Go work.
FROM golang:1.27-trixie AS types-binary-builder
WORKDIR /src
COPY tinycld/core/server/ ./core/server/
COPY tinycld/third_party/ ./third_party/
WORKDIR /src/core/server
RUN --mount=type=cache,target=/root/go/pkg/mod,sharing=locked \
    --mount=type=cache,target=/root/.cache/go-build,sharing=locked \
    CGO_ENABLED=0 go build -o /out/export-types ./cmd/export-types/ && \
    CGO_ENABLED=0 go build -o /out/export-payload-types ./cmd/export-payload-types/

# Node stage: install the workspace (runs the generator), build the web app.
FROM node:26-trixie-slim AS web-builder

WORKDIR /ws

# The pre-built export-types binary. tinycld/scripts/export-types.ts reads
# TINYCLD_EXPORT_TYPES_BIN and invokes the binary directly when set,
# skipping the `go run` toolchain dependency that would otherwise force a
# Go install in this Node-only stage.
COPY --from=types-binary-builder /out/export-types /usr/local/bin/export-types
ENV TINYCLD_EXPORT_TYPES_BIN=/usr/local/bin/export-types

# Same deal for payload API types: scripts/gen-payload-types.ts reads
# TINYCLD_EXPORT_PAYLOADS_BIN and parses each member's manifest-declared
# payload package (go/ast, no imports) into lib/generated/<slug>-api.ts.
COPY --from=types-binary-builder /out/export-payload-types /usr/local/bin/export-payload-types
ENV TINYCLD_EXPORT_PAYLOADS_BIN=/usr/local/bin/export-payload-types

# Root manifests + shared test stubs + the workspace-root scripts (link-members).
# Copied first so the subsequent member COPYs are the only thing that changes
# between most builds.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml package-versions.json .npmrc tinycld.packages.ts ./
COPY scripts/ ./scripts/
COPY tests/ ./tests/

# Workspace members. The merged `tinycld/` member (app shell + nested core +
# nested package-scripts) first — it carries the generator and is most likely to
# change last — then the feature members. Each is a real directory in the
# assembled context; no symlinks, no per-member node_modules (pnpm install
# recreates the workspace links).
COPY tinycld/ ./tinycld/
COPY contacts/ ./contacts/
COPY mail/ ./mail/
COPY calendar/ ./calendar/
COPY drive/ ./drive/
COPY calc/ ./calc/
COPY text/ ./text/
COPY google-takeout-import/ ./google-takeout-import/
COPY boards/ ./boards/
COPY books/ ./books/

# expo-env.d.ts is an Expo-generated, gitignored type shim (a single triple-slash
# reference to expo/types). Because it's gitignored it isn't in the build
# context, so ensure it exists for the runtime COPY below (the in-app installer
# re-runs the generator + a web rebuild, which needs Expo's ambient types).
RUN [ -f tinycld/expo-env.d.ts ] || printf '/// <reference types="expo/types" />\n' > tinycld/expo-env.d.ts

# Pin the pnpm content-addressable store to a FIXED absolute path
# (/workspace/.pnpm-store) so the runtime in-app installer reuses the store baked
# into the image instead of re-fetching the entire ~2GB dependency graph from the
# network on every package install/upgrade.
#
# Why this is needed: the runtime image ships node_modules as real files, but the
# pnpm STORE (the content-addressable cache pnpm links node_modules from) is NOT
# carried into the runtime image by default — it lives under the BUILD user's HOME
# (/root/.local/share/pnpm). At runtime the installer runs `pnpm install` as the
# unprivileged tinycld user, whose store resolves to its own HOME
# (/workspace/tinycld/.local/share/pnpm) — EMPTY. So pnpm re-downloads all ~1200
# packages (reused 0, downloaded 1200) on every operation; on a slow/flaky network
# that is minutes-to-effectively-stalled, which is what made the todo-install
# upgrade phase appear to hang.
#
# The fix: a fixed store-dir set via pnpm-workspace.yaml's `storeDir:` key (the
# ONLY mechanism pnpm 10+ honors — .npmrc store-dir and npm_config_store_dir env
# are ignored), pinned to the SAME absolute path in both this build stage and the
# runtime stage so a single copied store satisfies both. We append it to the
# build's copy of pnpm-workspace.yaml (NOT the committed source — dev machines
# keep their default ~/.local store). /workspace/.pnpm-store is on the same
# filesystem as /workspace/node_modules, so pnpm hardlinks rather than copies.
RUN printf '\nstoreDir: /workspace/.pnpm-store\n' >> pnpm-workspace.yaml

# Bound pnpm's network waits so the runtime in-app installer can't hang forever.
# pnpm 11 verifies the lockfile against supply-chain policies and fetches package
# metadata at the start of every install; if one of those connections stalls
# mid-stream (established but idle — observed intermittently on slow CI networks),
# pnpm waits on it with NO effective timeout and the whole install hangs
# indefinitely (seen: 22 min stuck at "Running pnpm install", zero progress). A
# bounded fetchTimeout + a couple of retries turns an infinite hang into a
# fast-failing, retried request — the installer then surfaces a real error
# instead of appearing dead. Set in pnpm-workspace.yaml (the mechanism pnpm 10+
# honors) so all three in-app `pnpm install` call sites inherit it; appended to
# the build copy only, so the committed source / dev machines are untouched.
RUN printf 'fetchTimeout: 60000\nfetchRetries: 2\nfetchRetryMaxtimeout: 30000\n' >> pnpm-workspace.yaml

# Install the whole workspace at the root. The postinstall runs the generator
# (`cd tinycld && pnpm run packages:generate`) and link-members (linking every
# member under node_modules/@tinycld/<name> plus @tinycld/app-generated). All
# members are present by now, so the generator resolves every package. Do NOT
# pass --ignore-scripts: the postinstall IS the generation step we depend on for
# the Go wiring, route re-exports, and lib/generated/. corepack enable picks the
# pnpm version pinned in package.json; --frozen-lockfile enforces the pinned
# pnpm-lock.yaml for a reproducible image. The store lands in /workspace/.pnpm-store
# (storeDir above), ready to be copied into the runtime image.
#
# CACHE-MOUNT CAVEAT: we deliberately do NOT cache-mount /workspace/.pnpm-store
# itself — that store is a REAL on-disk dir copied into the runtime image
# (line ~440) so the in-app installer can relink offline. A cache mount is not
# part of the layer filesystem, so mounting it there would make the later
# `COPY --from=web-builder /workspace/.pnpm-store` copy an EMPTY dir and silently
# defeat the whole reuse mechanism. Instead we cache-mount pnpm's separate
# metadata/network cache (~/.cache/pnpm), which speeds the verify/metadata fetch
# across rebuilds while leaving the real store intact for the runtime COPY.
# CI=true for every pnpm invocation in this stage. Later steps mutate the tree
# after install (the pb_migrations/pb_hooks symlink materialization below), so
# pnpm's dep-status check considers the workspace stale and `pnpm exec` auto-runs
# `install`; without a TTY that aborts on the node_modules-purge confirmation
# (ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY) and fails the export. This is the
# same reason the in-app installer runs pnpm with CI=true (docs/live-install.md).
ENV CI=true

RUN --mount=type=cache,target=/root/.cache/pnpm,sharing=locked \
    npm install -g corepack@latest && corepack enable && pnpm install --frozen-lockfile

# Stage a tree containing only Go module manifests (go.mod / go.sum / go.work),
# directory structure preserved. The go-builder stage copies just this tree to
# warm its module cache, so `go mod download` only re-runs when one of these
# files changes — independent of any Go source edits. The app server's go.work
# is generator output; it wires the sibling Go modules (core + each feature's
# server/) into the workspace, so it must travel with the manifests. Scan the
# workspace members (tinycld/server, tinycld/core/server, <feature>/server).
# tar --files-from preserves relative paths.
RUN mkdir -p /ws/go-mod-staging \
    && cd /ws \
    && find tinycld contacts mail calendar drive calc text google-takeout-import boards books \
        \( -name go.mod -o -name go.sum -o -name go.work -o -name go.work.sum \) -print0 \
        | tar --null --files-from=- -cf - \
        | tar -xf - -C /ws/go-mod-staging

# Build web app. EXPO_PUBLIC_* vars are inlined at bundle time, so they must be
# present in the environment when `expo export` runs. Pass them in via
# `docker build --build-arg`.
ARG EXPO_PUBLIC_SENTRY_DSN=
ARG EXPO_PUBLIC_GIT_COMMIT=
ENV EXPO_PUBLIC_ENV=web
ENV EXPO_PUBLIC_SENTRY_DSN=$EXPO_PUBLIC_SENTRY_DSN
ENV EXPO_PUBLIC_GIT_COMMIT=$EXPO_PUBLIC_GIT_COMMIT
ENV NODE_OPTIONS="--max-old-space-size=2048"

# Bring in .release-id, which the deploy tooling writes into the merged member
# right before pushing. Format: YYYY-MM-DD-HHMMSS-<short-sha>. When absent
# (a hand-run `docker build`), the RUN below derives an id internally.
COPY tinycld/.release-id* ./tinycld/

# Bring in .release-manifest, the pinned-release manifest the release pipeline
# uploads as a GitHub Release asset (utils/lib/pin-release.ts). CI copies it to
# tinycld/.release-manifest before `docker build`; the RUN below stages it next
# to release-id.txt so the Go /api/release handler can serve it. The wildcard
# makes it optional — local/hand-run builds with no manifest still build cleanly.
COPY tinycld/.release-manifest* ./tinycld/

# Resolve effective release id and stage the dist tree under
# tinycld/release-staging/<id>/. Done in one shell so the resolved id is
# consistent across all steps. The web build runs from the merged member
# (WORKDIR /ws/tinycld): Metro's watchFolders points at the workspace root, so
# member source resolves through the node_modules/@tinycld/* symlinks. The
# entrypoint promotes this staging dir on container start and renames the SPA
# shell index.html → app.html. EXPO_PUBLIC_RELEASE_ID is inlined so /api/version
# polling can detect deploys.
WORKDIR /ws/tinycld
RUN set -eu \
    && if [ -s .release-id ]; then \
        rid=$(tr -d '[:space:]' < .release-id); \
    else \
        sha="${EXPO_PUBLIC_GIT_COMMIT:-deadbeef}"; \
        sha=$(printf '%s' "$sha" | cut -c1-7); \
        case "$sha" in *[!a-f0-9]*) sha=deadbeef;; esac; \
        rid="$(date -u +%Y-%m-%d-%H%M%S)-$sha"; \
    fi \
    && rm -f .release-id \
    && export EXPO_PUBLIC_RELEASE_ID="$rid" \
    && pnpm exec expo export --platform web --source-maps external \
    && mkdir -p /ws/tinycld/release-staging \
    && mv /ws/tinycld/dist "/ws/tinycld/release-staging/$rid" \
    && printf '%s' "$rid" > "/ws/tinycld/release-staging/$rid/release-id.txt" \
    && if [ -s .release-manifest ]; then \
        cp .release-manifest "/ws/tinycld/release-staging/$rid/manifest.json"; \
        rm -f .release-manifest; \
    fi \
    && mv "/ws/tinycld/release-staging/$rid/index.html" "/ws/tinycld/release-staging/$rid/app.html"

# Resolve the migration/hook symlinks the generator wrote under
# tinycld/server/{pb_migrations,pb_hooks} into real files. They point at member
# source via node_modules symlinks here, which is fine for this stage, but the
# go-builder and runtime COPY steps need real content (a COPY of a symlink that
# escapes its tree breaks), so materialize them in place.
#
# MUST run AFTER the expo export above, not before it: `pnpm exec` re-runs the
# workspace install (see the CI=true note above), whose postinstall re-runs the
# generator and RE-CREATES these as symlinks. Materializing earlier leaves the
# runtime image with links into /ws — a build-stage path that does not exist
# there — and the server panics at registerMigrations on first boot.
WORKDIR /ws
RUN for d in tinycld/server/pb_migrations tinycld/server/pb_hooks; do \
        [ -d "$d" ] || continue; \
        find "$d" -type l -exec sh -c 'target=$(readlink -f "$1") && rm "$1" && cp "$target" "$1"' _ {} \; ; \
    done
WORKDIR /ws/tinycld


# Build stage for Go server.
FROM golang:1.27-trixie AS go-builder

# The build is fully CGo-free: omnidoc decodes HEIF in pure Go, which retired
# the last cgo dependency (goheif/libde265). No C toolchain is required here.

WORKDIR /ws

# Stage only go.mod / go.sum / go.work files first so the module-download layer
# caches until those files change. Without this, every source edit busts the
# cache and re-downloads ~hundreds of MB of Go modules. The app server's go.work
# (generator output) wires the sibling Go modules — core via the go.mod
# `replace => ../core/server`, each feature via go.work
# `use ../../<x>/server`. Those relative paths resolve from /ws/tinycld/server,
# so the manifests must land at their member paths. The web-builder staged them
# all under /ws/go-mod-staging/ with structure preserved.
COPY --from=web-builder /ws/go-mod-staging/ ./

# The go.work `use` entries reference ../../<x>/server (feature siblings) and the
# go.mod `replace` references ../core/server. The module-download step only needs
# the manifests + the directory structure to exist; the full source lands below.

WORKDIR /ws/tinycld/server
# Warm the module cache. Reused on every rebuild as long as none of the
# go.mod/go.sum/go.work files copied above changed. The cache mount persists the
# downloaded modules across builds even when the go.* manifests DO change (only
# the delta re-downloads). Go's module cache is build-time only — the runtime
# stage copies just the compiled binary + the toolchain dir, never this cache.
RUN --mount=type=cache,target=/root/go/pkg/mod,sharing=locked \
    go mod download

# Now bring in the full member trees the Go workspace spans: the merged member
# (app server + nested core's Go module — the replace target), and each
# feature's source (its server/ is a go.work member; copying the whole member
# dir is simplest and the non-Go files are cheap). Changes here invalidate
# everything below but leave the (much larger) module-download layer above intact.
WORKDIR /ws
COPY --from=web-builder /ws/tinycld/ ./tinycld/
COPY --from=web-builder /ws/contacts/ ./contacts/
COPY --from=web-builder /ws/mail/ ./mail/
COPY --from=web-builder /ws/calendar/ ./calendar/
COPY --from=web-builder /ws/drive/ ./drive/
COPY --from=web-builder /ws/calc/ ./calc/
COPY --from=web-builder /ws/text/ ./text/
COPY --from=web-builder /ws/google-takeout-import/ ./google-takeout-import/
COPY --from=web-builder /ws/boards/ ./boards/
COPY --from=web-builder /ws/books/ ./books/

WORKDIR /ws/tinycld/server
# No `go work sync` here. The workspace build below records any checksum a
# member go.sum lacks in go.work.sum on its own, and sync cannot run in this
# tree: it re-enters each feature module alone, where `tinycld.org/core v0.0.0`
# has no replace (that lives in the member's gitignored go.work) and core's
# forked-dependency replaces do not apply, so the first feature whose go.mod
# lags core's requirements fails with "unrecognized import path tinycld.org/core".

# Build the server binary. Mount both the module cache (read) and the compiled-
# object build cache (/root/.cache/go-build) so an unchanged-source rebuild is a
# near-instant cache hit instead of a full recompile.
RUN --mount=type=cache,target=/root/go/pkg/mod,sharing=locked \
    --mount=type=cache,target=/root/.cache/go-build,sharing=locked \
    CGO_ENABLED=0 GOOS=linux go build -o tinycld .


# Runtime OS layer: the Debian base plus every OS package the runtime needs.
# It is its own stage so security.yml's image-scan job can build exactly this
# layer (`--target runtime-base`) and scan the OS packages we ship, without
# building the whole app.
FROM debian:trixie-slim AS runtime-base

# Docker Hub rebuilds the trixie-slim tag only every few weeks, so the tag can
# carry a package that Debian fixed in trixie-security days earlier. The
# `apt-get upgrade` below applies those fixes at build time. A cached layer
# would keep the old packages, so docker-publish.yml sets this arg to a new
# value on each run, which forces the apt layer to rebuild. Builds that leave
# it empty keep normal layer caching.
ARG SECURITY_UPDATES_REFRESH=""

# Install runtime dependencies + Node for runtime tasks. Cron jobs in bin/
# invoke `pnpm exec tsx scripts/<x>.ts` (reset-demo, seed-db), so Node must be on
# PATH. libcap2-bin (setcap) is needed at image build time below. git is required by the
# in-app package installer: `npm pack <git-spec>` (e.g. github:owner/repo) clones
# the repo via git, so without it git-spec installs fail with `spawn git ENOENT`.
# No C compiler is installed: the build is CGo-free (omnidoc decodes HEIF in
# pure Go, retiring the goheif/libde265 dependency that needed gcc AND g++), and
# the in-app package installer builds server packages with CGO_ENABLED=0 too.
# If a future dependency reintroduces cgo, both compilers must come back here —
# the slim runtime base ships neither, and the installer's build would fail with
# `exec: \"gcc\": executable file not found`.
#
# sqlite3 (the CLI) is needed by the installer's database-backup step, which runs
# `sqlite3 <db> "VACUUM INTO '<backup>'"` for a consistent snapshot before
# swapping in the rebuilt binary. The Go server embeds a SQLite driver so the CLI
# was never otherwise required; without it the install fails at "Backing up
# database" with `exec: "sqlite3": not found`.
# Cache-mount apt's archive + lists across builds (see go-builder block for the
# docker-clean / Keep-Downloaded-Packages rationale). Because the mounts keep the
# archive OUT of the image layer, the trailing `apt-get clean` / `rm -rf lists`
# are no longer needed to keep the layer small — autoremove still runs to drop
# transitional build deps the install pulled in.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
    && echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' > /etc/apt/apt.conf.d/keep-cache \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && apt-get install -y --no-install-recommends ca-certificates libffi8 libcap2-bin curl git sqlite3 gosu tini libatomic1 \
    && apt-get autoremove -y

# Node comes from the official image of the same Debian release, not from the
# NodeSource `curl | bash` installer: that script exited 0 when its key
# download failed, so the build broke later at `npm` with no sign of the cause,
# and it put a third-party script on the build path. The image carries node,
# npm and npx. Node 25 and later do not bundle corepack, so npm installs it
# below (corepack is used later to prepare pnpm).
# The node binary of Node 25 and later links libatomic.so.1, which the Node
# image has and this base image does not, so apt installs libatomic1 above.
COPY --from=node:26-trixie-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=node:26-trixie-slim /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node --version && npm --version

# The runtime only runs `npm pack` (the in-app package installer). Track the
# npm 11 line, not the exact npm the Node image bundles, so each rebuild takes
# its latest security fixes, as the apt upgrade above does. The cache mount
# keeps npm's download cache out of the layer.
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm install -g npm@11 corepack@latest \
    && npm --version && corepack --version

# Final runtime stage
FROM runtime-base AS runtime

ENV SENTRY_DSN=""
# Domain / TLS config consumed by entrypoint.sh:
#   PRIMARY_DOMAIN      canonical domain (cert primary SAN + user-facing URLs)
#   ADDITIONAL_DOMAINS  comma-separated extra cert domains
#   AUTOCERT_ENABLED    true/false — provision Let's Encrypt + bind :80/:443
#   PUBLIC_SCHEME       http|https for the user-facing URL in reverse-proxy mode
#                       (default https; ignored when autocert is on)
# Autocert turns on only when AUTOCERT_ENABLED=true AND PRIMARY_DOMAIN is set;
# otherwise the server runs plain HTTP on :7090 (reverse-proxy / local-demo).
ENV PRIMARY_DOMAIN=""
ENV ADDITIONAL_DOMAINS=""
ENV AUTOCERT_ENABLED=""
ENV PUBLIC_SCHEME=""

# Heap limit for the Node processes the in-app package installer spawns —
# primarily `expo export` (web + the native OTA bundles). The full-ecosystem
# bundle (every member's screens/sidebars) plus `--source-maps external` blows
# past Node's default old-space ceiling and OOM-aborts the export (SIGABRT,
# "Ineffective mark-compacts near heap limit"); dev.ts and the EAS production
# build already run this same export at 8192 for that reason. The web-builder
# stage sets its own NODE_OPTIONS, which does NOT carry into this runtime stage,
# so the runtime installer previously ran with no limit. 4096 fits the bundle on
# a typical server container; raise it (or lower to match a smaller box) via
# `dokku config:set <app> NODE_OPTIONS=--max-old-space-size=<MB>`, which overrides
# this default. Must be <= the container's memory limit or the kernel OOM-kills
# the process before V8's soft limit ever applies.
ENV NODE_OPTIONS="--max-old-space-size=4096"

# Make `pnpm` available on PATH for the in-app package installer, which runs
# `pnpm install` at the workspace root (step 7 of the install pipeline). npm
# installed corepack above; `corepack enable` only creates a SHIM that lazily downloads
# pnpm on first use AND prompts for confirmation — which fails non-interactively
# inside the installer ("! Corepack is about to download …pnpm-12.10.1.tgz",
# exit 1). So we `corepack prepare … --activate` here to actually fetch + cache
# the pinned pnpm into the image at build time.
#
# COREPACK_HOME must be a shared, world-readable path: corepack caches the
# prepared pnpm under $COREPACK_HOME (default ~/.cache/node/corepack), and we
# prepare it here as root but the installer runs pnpm as the unprivileged
# tinycld user — root's HOME cache is unreadable to tinycld. Point COREPACK_HOME
# at /opt/corepack (chmod a+rX) and set the SAME env at runtime so the tinycld
# process resolves the same cache. COREPACK_ENABLE_DOWNLOAD_PROMPT=0 belt-and-
# suspenders against any later fetch blocking on a prompt. Version matches the
# root package.json `packageManager` pin.
#
# pnpm 12 is a native binary: the npm tarball corepack prepares is only a
# launcher that downloads the binary into $COREPACK_HOME on its FIRST run. Run
# it once here, as root, so the binary is baked into the image. Otherwise the
# first in-app install would try that download as the tinycld user, which
# cannot write /opt/corepack.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable \
    && corepack prepare pnpm@12.10.1 --activate \
    && pnpm --version \
    && chmod -R a+rX /opt/corepack

# Copy Go toolchain from build stage (needed for the in-app package installer's
# runtime Go-package rebuilds).
COPY --from=go-builder /usr/local/go /usr/local/go
ENV PATH="/usr/local/go/bin:${PATH}"
# The in-app package installer shells out to `go build` for a package's server
# module. The image ships no C compiler (the build is CGo-free), so pin cgo off
# for those builds rather than relying on Go's default, which would look for gcc.
ENV CGO_ENABLED=0

# The installer's `pnpm install` postinstall regenerates the schema and payload
# types. Without these binaries it falls back to `go run` inside core/server,
# which builds outside the go.work, where core's go.mod can name versions its
# own go.sum lacks hashes for, so the build fails with "missing go.sum entry".
# Same binaries web-builder uses.
COPY --from=types-binary-builder /out/export-types /usr/local/bin/export-types
COPY --from=types-binary-builder /out/export-payload-types /usr/local/bin/export-payload-types
ENV TINYCLD_EXPORT_TYPES_BIN=/usr/local/bin/export-types
ENV TINYCLD_EXPORT_PAYLOADS_BIN=/usr/local/bin/export-payload-types

# Non-root runtime user. UID/GID 1000 matches the typical first non-root host
# user on Linux distros, so host-side pb_data/ files on a bind-mount are owned
# by the host user instead of root. Override at build time with
# --build-arg TINYCLD_UID=... if your host user has a different uid.
ARG TINYCLD_UID=1000
ARG TINYCLD_GID=1000
RUN groupadd --system --gid "$TINYCLD_GID" tinycld \
    && useradd --system --uid "$TINYCLD_UID" --gid "$TINYCLD_GID" \
        --home-dir /workspace --no-create-home --shell /usr/sbin/nologin tinycld

# The runtime app tree lives at /workspace/tinycld and mirrors the merged member:
# the server binary, the per-release web bundle, migrations, nested core, and the
# runtime scripts. The workspace-level pieces the runtime scripts and in-app
# installer need (node_modules, root manifests, tinycld.packages.ts, the feature
# siblings) live at /workspace (the parent of /workspace/tinycld), so that
# node_modules/@tinycld/<x> symlinks → ../../<x> resolve within /workspace and
# resolveServerDir()==/workspace/tinycld with wsRoot==/workspace.
# The image bakes the fully-assembled workspace as a PRISTINE first build under
# /opt/tinycld-baked (an unmounted path so a bind-mounted /workspace/builds can't
# shadow it). The whole tree is baked — root manifests + node_modules + every
# sibling member + the tinycld member — because node_modules/@tinycld/<x> are
# RELATIVE symlinks (../../<x>), so a build dir must contain the entire workspace,
# not just tinycld/. At first boot the entrypoint copies this into
# /workspace/builds/build-baked and points /workspace/current at its tinycld/.
# Mutable state (.pnpm-store, pb_data, releases, builds) lives at /workspace,
# OUTSIDE the swapped tree.
WORKDIR /opt/tinycld-baked/tinycld

# Compiled server binary, placed at the member root (resolveServerDir() returns
# the binary's own dir; the in-app rebuild writes the live binary at
# <buildDir>/tinycld/tinycld and runs the Go toolchain in <buildDir>/tinycld/server).
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/server/tinycld ./tinycld

# Per-release web bundle, staged by the web-builder. The entrypoint promotes
# this on container start to /workspace/releases/. The public/ directory is
# reserved for the marketing website.
COPY --from=web-builder --chown=tinycld:tinycld /ws/tinycld/release-staging /opt/tinycld-baked/tinycld/release-staging
RUN mkdir -p /opt/tinycld-baked/tinycld/public

# Workspace-root files for the runtime scripts + in-app package-install pipeline.
# These live at the workspace ROOT: the root package.json / pnpm-lock.yaml /
# pnpm-workspace.yaml / .npmrc, the hoisted node_modules (with the @tinycld/<x>
# member symlinks), tinycld.packages.ts, and scripts/ (link-members.ts — the
# in-app installer's postinstall re-runs it). They sit at /workspace (one
# directory above /workspace/tinycld) so the symlinks
# (node_modules/@tinycld/<x> → ../../<x>) still point at the members copied below.
COPY --from=web-builder --chown=tinycld:tinycld /ws/package.json /ws/pnpm-lock.yaml /ws/pnpm-workspace.yaml /ws/package-versions.json /ws/.npmrc /opt/tinycld-baked/
COPY --from=web-builder --chown=tinycld:tinycld /ws/tinycld.packages.ts /opt/tinycld-baked/tinycld.packages.ts
COPY --from=web-builder --chown=tinycld:tinycld /ws/scripts /opt/tinycld-baked/scripts
COPY --from=web-builder --chown=tinycld:tinycld /ws/tests /opt/tinycld-baked/tests
COPY --from=web-builder --chown=tinycld:tinycld /ws/node_modules /opt/tinycld-baked/node_modules

# The pnpm content-addressable store, populated by the web-builder's
# `pnpm install` (pinned to /workspace/.pnpm-store via the storeDir append in that
# stage; the runtime pnpm-workspace.yaml copied above carries the SAME storeDir).
# Carrying it into the image is what lets the in-app installer's `pnpm install`
# relink from the store (reused N, downloaded 0) instead of re-downloading the
# whole dependency graph from the network on every package install/upgrade — the
# root cause of the todo-install upgrade phase appearing to hang. The COPY's
# --chown makes it readable+writable by the runtime user at copy time (pnpm adds
# newly-fetched packages here on a genuine version bump).
COPY --from=web-builder --chown=tinycld:tinycld /workspace/.pnpm-store /workspace/.pnpm-store

# Feature siblings at /workspace/<x>. seed-db.ts (run by the reset-demo cron)
# imports ../tinycld.seeds → each @tinycld/<feature>/seed, resolved through the
# node_modules symlinks (node_modules/@tinycld/<x> → ../../<x>) into these member
# dirs. They sit at /workspace so the symlinks resolve
# (/workspace/node_modules/@tinycld/<x> → /workspace/<x>).
COPY --from=web-builder --chown=tinycld:tinycld /ws/contacts /opt/tinycld-baked/contacts
COPY --from=web-builder --chown=tinycld:tinycld /ws/mail /opt/tinycld-baked/mail
COPY --from=web-builder --chown=tinycld:tinycld /ws/calendar /opt/tinycld-baked/calendar
COPY --from=web-builder --chown=tinycld:tinycld /ws/drive /opt/tinycld-baked/drive
COPY --from=web-builder --chown=tinycld:tinycld /ws/calc /opt/tinycld-baked/calc
COPY --from=web-builder --chown=tinycld:tinycld /ws/text /opt/tinycld-baked/text
COPY --from=web-builder --chown=tinycld:tinycld /ws/google-takeout-import /opt/tinycld-baked/google-takeout-import
COPY --from=web-builder --chown=tinycld:tinycld /ws/boards /opt/tinycld-baked/boards
COPY --from=web-builder --chown=tinycld:tinycld /ws/books /opt/tinycld-baked/books

# The merged member's sub-trees the runtime + in-app installer need. This is an
# EXPLICIT ALLOW-LIST, not "everything except the binary and release-staging":
# a subtree absent here simply does not exist at runtime. When the generator
# gains a new output directory, add it — a missing one surfaces only as an
# install-time ENOENT on a built image, which no unit test covers.
# Copied per-subpath from the go-builder
# stage — which has the full member from web-builder PLUS the compiled Go
# artifacts — so the regenerated Go wiring (server/go.work, package_extensions.go,
# go.mod/go.sum, the materialized pb_migrations/pb_hooks), nested core (core/, the
# go.mod replace target + boot-time core/types target), nested package-scripts,
# the generator (scripts/), generated config (tinycld.config.ts, tinycld.seeds.ts,
# lib/), and the app source (app/, configs) all land at /workspace/tinycld.
# The merged member's own node_modules — tiny (just the @tinycld/<x> symlink
# dir; all real deps are hoisted to the workspace-root node_modules). Metro
# resolves member packages through these relative symlinks
# (node_modules/@tinycld/core → ../../core, …/mail → ../../../mail), so they must
# be present at /workspace/tinycld/node_modules for the runtime in-app installer's
# `expo export` to resolve @tinycld/* before its own pnpm install re-links them.
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/node_modules/ ./node_modules/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/server/ ./server/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/core/ ./core/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/package-scripts/ ./package-scripts/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/scripts/ ./scripts/
# cli/ is a real Go module (cli/go.mod) AND a generator output target: every
# install re-runs emitCliWiring, which writes cli/cli_extensions.go, cli/go.work
# and cli/search_slugs.go. Without the directory the in-app installer's
# postinstall dies with `ENOENT: open .../tinycld/cli/cli_extensions.go` before
# it ever reaches `go build`, so no package can be installed on a built image.
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/cli/ ./cli/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/lib/ ./lib/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/app/ ./app/
# plugins/ and modules/ are needed by the in-app installer's `expo export`:
# app.json lists `./plugins/with-app-updater.cjs`, which getConfig() resolves
# (a missing file fails config resolution before bundling even starts), and
# metro.config.cjs maps the `app-updater` specifier to modules/app-updater/
# (its web stub on web, index.ts on native) — so both subtrees must ship in the
# runtime image, not just the dev tree.
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/plugins/ ./plugins/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/modules/ ./modules/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/public/ ./public/
# The vendored PocketBase fork. Required at RUNTIME, not just at image-build
# time: the in-app installer's rebuild copies the live member forward
# (copyMemberFromCurrent) and re-runs the workspace postinstall, whose generator
# hard-fails with "vendored PocketBase fork missing at …/tinycld/third_party/
# pocketbase" when it is absent (scripts/generate.ts). Every member's go.work
# also `replace`s the fork, so a rebuilt Go binary needs the source here too.
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/third_party/ ./third_party/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/assets/ ./assets/
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/tinycld.config.ts /ws/tinycld/tinycld.seeds.ts ./
# tsconfig.package-base.json is NOT at the merged-member root post-merge — it
# lives in core (core/tsconfig.package-base.json, surfaced via @tinycld/core's
# exports) and arrives with the `core/` COPY above. Members extend it by package
# name, so no root copy is needed.
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/package.json /ws/tinycld/tsconfig.json ./
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/metro.config.cjs /ws/tinycld/babel.config.cjs ./
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/app.json /ws/tinycld/global.css /ws/tinycld/uniwind-types.d.ts /ws/tinycld/expo-env.d.ts ./
# index.js is the BUNDLE ENTRY (package.json "main"), not an app file: it installs
# the crypto/DOM polyfills ahead of `expo-router/entry`, which is the only position
# that beats the router's eager require.context walk over app/. The in-app rebuild
# runs `expo export` from this tree, and without it that export dies with
# "Cannot resolve entry file: The `main` field ... points to an unresolvable path",
# which surfaces to the operator as a failed package install.
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/index.js ./

# Point the runtime migrations dir at the generator/installer's migrations dir.
# jsvm reads /workspace/tinycld/pb_migrations; the generator (and the in-app
# installer when it regenerates after installing a package) writes migration
# symlinks into /workspace/tinycld/server/pb_migrations. Symlinking the former to
# the latter means a newly-installed package's migrations are immediately visible
# to the runtime and actually apply on the post-install restart — without this,
# installed-package migrations land only in server/pb_migrations and silently
# never run. Build-time (bundled) migrations live in server/pb_migrations too
# (resolved real files from the go-builder COPY above), so this unifies build +
# runtime + installer on one directory.
RUN rm -rf ./pb_migrations && ln -s server/pb_migrations ./pb_migrations \
    && chown -h tinycld:tinycld ./pb_migrations

# bundled-packages.json so core's coreserver.SyncBundledPackages can find it at
# startup. Generated at tinycld/server/bundled-packages.json; the binary reads it
# relative to its own dir, so place a copy at /workspace/tinycld for the boot-time seed.
COPY --from=go-builder --chown=tinycld:tinycld /ws/tinycld/server/bundled-packages.json ./bundled-packages.json

# Mutable state dirs at the workspace state root (resolveStateDir()==/workspace):
# pb_data (the live DB), releases (promoted web bundles), builds (per-build trees).
# These live OUTSIDE the swapped baked tree so they persist across the `current`
# symlink flip. The generated-types dir is code-adjacent and stays in the build
# tree (coreserver.DefaultTypesDir() → <binaryDir>/core/types).
RUN mkdir -p /workspace/pb_data /workspace/releases /workspace/builds \
    && mkdir -p /opt/tinycld-baked/tinycld/core/types \
    && chown tinycld:tinycld /workspace/pb_data /workspace/releases /workspace/builds \
        /opt/tinycld-baked/tinycld/core/types

# The entrypoint lives at a FIXED path outside the swapped tree so it survives a
# `current` flip and isn't part of any build dir.
COPY --chown=tinycld:tinycld --chmod=0755 tinycld/config/entrypoint.sh /opt/entrypoint.sh
# The entrypoint runs this before adopting the image's baked build (see it).
COPY --chown=tinycld:tinycld --chmod=0755 tinycld/config/build-downgrades.sh /opt/build-downgrades.sh

# Ownership note: there is deliberately NO `chown -R tinycld:tinycld /workspace
# /opt/tinycld-baked` here. Every tree that lands in the runtime image is already
# owned by tinycld at COPY time via `--chown=tinycld:tinycld` on each COPY above,
# and the few root-created paths (the pb_data/releases/builds/types dirs and the
# pb_migrations symlink) are chown'd inline where they're made. A recursive chown
# over the ~2GB baked tree + .pnpm-store re-walked every file and committed a full
# duplicate layer — the single slowest, largest step in the runtime stage. Setting
# ownership during the copy is effectively free and avoids the duplicate layer.
#
# setcap-ordering invariant preserved: chown strips a file's capability xattr, so
# the binary must be owned BEFORE setcap runs. It is — the binary arrives already
# owned by tinycld (its COPY uses --chown), and nothing chowns it afterward, so
# the setcap below sticks.

# Grant cap_net_bind_service to the baked binary, which is the one that runs
# `tinycld supervise`. The supervisor binds every public port once (:80/:443
# under autocert, and the mail ports) and passes them to its `serve` children,
# so it alone needs the capability, and only when it does not run as root. A
# binary the in-app package installer rebuilds has no capability and needs
# none: it only ever runs as a child on ports the supervisor already holds.
# The plain-HTTP path defaults to the unprivileged :7090.
RUN setcap 'cap_net_bind_service=+ep' /opt/tinycld-baked/tinycld/tinycld

# 7090: plain HTTP (default, when autocert is off)
# 80:   autocert HTTP-01 challenge + plain-HTTP redirect (when autocert is on)
# 443:  autocert HTTPS (when autocert is on)
# 993:  IMAPS (implicit TLS)
# 465:  SMTPS (implicit TLS)
EXPOSE 7090 80 443 993 465

# The container starts as root so the entrypoint can fix ownership of the
# bind-mounted data dirs (/workspace/pb_data, /workspace/builds,
# /workspace/releases) before the server runs. When a host bind-mount
# target doesn't exist yet, Docker creates it owned by root; the unprivileged
# tinycld user then can't open the SQLite DB ("unable to open database file
# (14)") and the container crash-loops. entrypoint.sh chown's those dirs to
# tinycld, then execs `tinycld supervise` (still root), which drops ITS OWN
# children to uid 1000 directly — see the comment block below for why gosu is
# not involved. So nothing privileged actually runs the application. See
# fix_data_dir_ownership() in entrypoint.sh.
USER root

# tini is PID 1 (set below), not the entrypoint script or the supervisor: tini
# reaps zombies and forwards a `docker stop`/compose-down SIGTERM to its one
# child, neither of which a shell script at PID 1 does reliably. entrypoint.sh
# does first-boot setup as root, then execs `tinycld supervise`, which holds
# the public ports and runs `tinycld serve` children. The supervisor catches
# that SIGTERM itself and drains its own running child before exiting — it
# answers to tini like any other PID 1's child, and does not act as an init
# for anything beyond its own children. The supervisor drops ITS children to
# uid 1000 (tinycld) directly (not via gosu); the entrypoint script that runs
# before it stays root only long enough to fix bind-mount ownership and write
# the runtime user's git config. The supervisor binds the public ports (as
# root here, or through the baked binary's cap_net_bind_service capability
# when the container runs as a non-root user) and passes them to the
# children, so an unprivileged child never binds a port itself.
#
# Set AUTOCERT_ENABLED=true with PRIMARY_DOMAIN (and optional comma-separated
# ADDITIONAL_DOMAINS) to serve with autocert (the supervisor binds :80 + :443,
# and the server terminates TLS in-process):
#   dokku config:set myapp AUTOCERT_ENABLED=true PRIMARY_DOMAIN=tinycld.org \
#     ADDITIONAL_DOMAINS="tinycld.com,www.tinycld.org"
# Otherwise serve plain HTTP on :7090 (override with HTTP_ADDR), expecting an
# upstream reverse proxy or compose port mapping to route to it. PRIMARY_DOMAIN
# still feeds the user-facing setup URL in plain-HTTP/proxy mode.
ENTRYPOINT ["tini", "--", "/opt/entrypoint.sh"]
