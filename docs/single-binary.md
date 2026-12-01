# Running TinyCld from a single binary

A self-host release ships one binary per platform. It contains the server, the
web interface, and every bundled feature package. It needs no Docker, no Node,
and no Go toolchain.

## Install

Each release carries a binary per platform — `tinycld-linux-amd64`,
`tinycld-linux-arm64`, `tinycld-darwin-amd64` (Intel Mac),
`tinycld-darwin-arm64` (Apple silicon), `tinycld-windows-amd64.exe`, and
`tinycld-windows-arm64.exe` — alongside a `SHA256SUMS` file.
Download the one for your platform plus `SHA256SUMS` from the
[latest release](https://github.com/tinycld/tinycld/releases/latest), then
verify and run it:

```sh
sha256sum --check --ignore-missing SHA256SUMS
chmod +x tinycld-linux-amd64
./tinycld-linux-amd64 serve
```

On Windows, verify and run it from PowerShell instead:

```powershell
(Get-FileHash .\tinycld-windows-amd64.exe -Algorithm SHA256).Hash.ToLower()
.\tinycld-windows-amd64.exe serve
```

On first run it creates `./tinycld-data/`, applies its migrations, listens on
`127.0.0.1:8090`, and prints a setup link and an 8-character setup code. Open
the link (or enter the code in any TinyCld app) to claim the server and create
the owner account. A new code prints each time the server starts until it is
claimed.

## Options

These are PocketBase's own flags — the binary adds none of its own, so anything
the upstream `serve` command accepts works here too.

| Flag | Default | Purpose |
| --- | --- | --- |
| `--dir` | `./tinycld-data/pb_data` | Database and uploads |
| `--http` | `127.0.0.1:8090` | HTTP listen address |
| `--https` | unset | HTTPS address; enables automatic certificates |

The default listen address is loopback, so a first run is not exposed to the
network before you have created an account. To serve publicly, pass
`--http 0.0.0.0:8090` or put a reverse proxy in front.

To keep state somewhere other than the working directory:

```sh
./tinycld serve --dir /srv/tinycld/pb_data
```

Generated state that is not the database itself (the release and build
directories) is kept beside `--dir`, in its parent — so the single directory
you back up is `/srv/tinycld` in the example above.

## TLS

`--https` uses automatic certificates, which requires binding ports 80 and 443.
Either grant the capability or run behind a reverse proxy:

```sh
sudo setcap cap_net_bind_service=+ep ./tinycld
```

## Backups

Use `tinycld backup create --out ./backup.age` from the CLI, or Settings →
Backups in the app. Restoring into the single binary works when the backup's
package set matches the binary's; otherwise `tinycld backup restore --force`
restores the data without reconciling packages. See the in-app topic
"Backups & restore".

A restore does not apply the restored data itself. It stages every byte beside
the data directory, then stops the server process. The restored data is applied
on the NEXT start, so the binary must be under a supervisor that relaunches it
(systemd, a container restart policy, or your own script) — or you restart it
yourself. Settings → Backups shows "Restart the server to complete this
restore." while a restart is still owed.

If you run the binary under systemd, `Restart=always` is enough.

## Upgrading

Download the new binary, replace the old one, and restart. Migrations apply
automatically at startup. Back up the data directory first.

## Differences from the Docker distribution

- **No in-app package installation.** The feature set is fixed when the binary
  is built, so the Packages screen's install and upgrade actions are not
  available — the API behind them is not served at all. Adding or changing
  packages means taking a new binary (or using the Docker distribution, which
  can rebuild itself). You can still enable and disable bundled features in
  Settings.
- **Editing collections in the admin UI does not write migration files.** There
  is nowhere to write them, and `migrate create` / `migrate collections` are
  not registered. Schema changes belong in a development workspace. This is the
  one behavioral difference that affects an existing workflow.
- **Hook files are not watched.** The hooks are compiled in, so there is no
  file to change and no auto-restart.
- **Everything is one process.** There is no separate build or release
  directory to manage.

## Building your own binary

The binary is not a stock PocketBase binary, and a stock or separately built
PocketBase binary cannot replace it. PocketBase is compiled in as a Go library,
together with the TinyCld server, the web interface and the feature packages.
To change any of these, build the binary yourself.

You need Go (the version in `.go-version`), Node (the version in
`.node-version`) and pnpm (through corepack).

```sh
mkdir tinycld-build && cd tinycld-build
npx @tinycld/bootstrap@latest --assemble-only --with mail --with drive   # the packages you want
pnpm install

cd tinycld
pnpm exec expo export --platform web --source-maps external
pnpm run stage:embed

cd server
CGO_ENABLED=0 go build -tags embedassets -trimpath -ldflags="-s -w" -o tinycld .
./tinycld serve
```

`pnpm install` runs the generator, which links each package's Go code into the
server. `stage:embed` copies the web export, the migrations and the hooks to
`server/embedded_assets`, and the `embedassets` build tag compiles them in. To
build for a different platform, set `GOOS` and `GOARCH`. The release workflow
(`.github/workflows/release-binaries.yml`) runs these same steps.

### A newer PocketBase

TinyCld does not build against upstream PocketBase directly. It builds against
a patched copy in `third_party/pocketbase`, and it needs the patches: without
them the server does not compile and realtime sync is not correct.
[`FORK.md`](../third_party/pocketbase/FORK.md) lists each patch and gives the
upgrade procedure. In short:

1. In the `tinycld` checkout, run `scripts/pocketbase-vendor.sh <tag>`. It
   imports the upstream release onto the `vendor/pocketbase` branch.
2. Run `git merge vendor/pocketbase` and resolve the conflicts. The patches
   stay.
3. Run `go mod tidy` in `third_party/pocketbase`, `core/server` and `server`,
   then `go test ./...` in `third_party/pocketbase`.
4. Build the binary as above.

A PocketBase release that TinyCld has not moved to yet can change behavior that
TinyCld relies on. Run the test suites before you use such a build with real
data.

### Your own Go code, hooks or migrations

Do not put your code in PocketBase or in the TinyCld server. Put it in a
package: a directory with a `manifest.ts` and, as necessary, a `server/` Go
module with a `Register(app)` function, `pb-hooks/` and `pb-migrations/`. The
generator links every package in the workspace into the binary, so your code
survives a TinyCld upgrade without a merge. See [hooks.md](hooks.md) and
[packages.md](packages.md).
