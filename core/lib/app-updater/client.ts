import { log } from '@tinycld/core/lib/logger'
import type { Fetch } from '@tinycld/core/lib/read-only-retry'
import { isUnreachedStatus, ServerUnreachableError } from '@tinycld/core/lib/server-fetch'
import type { CheckDeps, StageDeps, UpdateManifest } from './types'

// Set this env var truthy to let a knowing self-hoster run OTA updates over
// plaintext http:// (e.g. a server reachable only on a trusted LAN with no TLS).
// Read at call time, not module load, so tests and runtime config both see the
// current value.
const ALLOW_INSECURE_UPDATES_ENV = 'EXPO_PUBLIC_ALLOW_INSECURE_UPDATES'

function isLoopbackHost(host: string): boolean {
    // host already has any :port stripped by the URL parser's `hostname`.
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'
}

function envFlagSet(value: string | undefined): boolean {
    if (!value) return false
    const v = value.trim().toLowerCase()
    return v !== '' && v !== '0' && v !== 'false'
}

// isUpdateTransportAllowed gates the OTA update path on transport security.
//
// The whole integrity guarantee here is the per-file SHA-256 check, but the
// hash arrives over the SAME channel as the bytes — so a MITM on a plaintext
// http:// connection can rewrite both and ship arbitrary code that re-hashes
// clean. We therefore refuse to even check for / download an update unless the
// transport is trustworthy.
//
// Crucially we judge the scheme of the URL the APP ACTUALLY CONNECTS TO
// (PB_SERVER_ADDR), never anything the server reports about itself: a server
// often sits behind a TLS-terminating proxy and sees plain http internally, so
// only the client knows whether its real connection is encrypted.
//
// Allowed iff: https://, OR a loopback host (dev testing on http://localhost),
// OR the explicit env-var bypass is set (a self-hoster opting into plaintext).
// `env` is injectable for tests; defaults to process.env at call time.
export function isUpdateTransportAllowed(
    serverUrl: string,
    env: { [key: string]: string | undefined } = process.env
): boolean {
    let parsed: URL
    try {
        parsed = new URL(serverUrl)
    } catch {
        // An unparseable address can't be vouched for — fail closed.
        return false
    }
    if (parsed.protocol === 'https:') return true
    if (isLoopbackHost(parsed.hostname)) return true
    return envFlagSet(env[ALLOW_INSECURE_UPDATES_ENV])
}

// checkForUpdate asks the connected server for a newer bundle. Returns the
// manifest when one is available, or null when the server replies 204 (up to
// date, runtime mismatch, or no native bundle), or when something other than
// the server answered (below). Network/parse errors propagate to the caller,
// which captures them.
export async function checkForUpdate(deps: CheckDeps): Promise<UpdateManifest | null> {
    const { serverUrl, platform, runtimeVersion, currentId, currentHash, fetchFn } = deps
    const url =
        `${serverUrl}/api/app/update?platform=${platform}` +
        `&runtimeVersion=${encodeURIComponent(runtimeVersion)}` +
        `&currentId=${encodeURIComponent(currentId)}` +
        `&currentHash=${encodeURIComponent(currentHash)}`
    const res = await fetchFn(url)
    if (res.status === 204) return null
    if (!res.ok) throw new Error(`update check failed: ${res.status}`)
    // The server answers every /api/* path with JSON, so a 200 with another
    // type came from a proxy in front of it (a sign-in portal, for example).
    const contentType = res.headers.get('content-type') ?? ''
    if (!contentType.includes('application/json')) {
        log.info('app-updater.check', 'the update check answer is not JSON', { contentType })
        return null
    }
    return (await res.json()) as UpdateManifest
}

// reportBadBundle tells the server a bundle crash-looped on this device so it
// stops advertising that bundle to the rest of the fleet (POST
// /api/app/update/report-bad). Best-effort: a failure is swallowed by the caller
// — the device has already locally rolled back, this is just fleet-wide signal.
export async function reportBadBundle(deps: {
    serverUrl: string
    platform: 'ios' | 'android'
    id: string
    hash: string
    error?: string
    fetchFn: Fetch
}): Promise<void> {
    const { serverUrl, platform, id, hash, error, fetchFn } = deps
    await fetchFn(`${serverUrl}/api/app/update/report-bad`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, hash, platform, error: error ?? '' }),
    })
}

// postBootBeacon tells the server that the running bundle's JS has mounted the
// real provider tree — the proof it actually EXECUTED, which the OTA e2e reads
// from _logs (console.log is not observable in a Release build). Mirrors
// reportBadBundle. Throws on a non-ok response so the caller (BundleSentinel) can
// capture it; the beacon is best-effort, so the caller swallows the throw.
export async function postBootBeacon(deps: {
    serverUrl: string
    platform: 'ios' | 'android'
    id: string
    hash: string
    fetchFn: Fetch
}): Promise<void> {
    const { serverUrl, platform, id, hash, fetchFn } = deps
    const res = await fetchFn(`${serverUrl}/api/app/boot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, platform, hash }),
    })
    if (res.ok) return
    const error = new Error(`postBootBeacon failed: ${res.status}`)
    throw isUnreachedStatus(res.status) ? new ServerUnreachableError(error) : error
}

// relativePathFromUrl extracts the bundle-relative path the server encoded after
// the `/<platform>/` segment of a bundle/asset URL — e.g.
// `/api/app/bundle/build-200/ios/_expo/static/js/ios/index.hbc` → with platform
// `ios` → `_expo/static/js/ios/index.hbc`. The native module reconstructs the
// runtime layout from these paths, so we must preserve them under the staged dir.
function relativePathFromUrl(url: string, platform: string): string {
    const marker = `/${platform}/`
    const i = url.indexOf(marker)
    if (i === -1) throw new Error(`malformed bundle/asset url (no /${platform}/ segment): ${url}`)
    return url.slice(i + marker.length)
}

// downloadAndStage fetches the bundle + every asset into
// `<tmpDir>native/<platform>/<relative-path>` — the exact layout the native
// module's locateHbc walks — verifies each SHA-256 against the manifest, and
// hands tmpDir to the native module to stage as pending. Any hash mismatch
// aborts BEFORE staging so a corrupt/MITM'd bundle never loads. The download
// layout MUST match the native search path (`native/<platform>/`); otherwise the
// staged bundle is never found and the update silently rolls back to embedded.
export async function downloadAndStage(manifest: UpdateManifest, deps: StageDeps): Promise<void> {
    const { serverUrl, platform, downloadFn, hashFn, stageBundleFn, tmpDir } = deps
    const nativeRoot = `${tmpDir}native/${platform}/`

    const bundleRel = relativePathFromUrl(manifest.bundleUrl, platform)
    const got = await downloadFn(`${serverUrl}${manifest.bundleUrl}`, `${nativeRoot}${bundleRel}`)
    const bundleHash = await hashFn(got.uri)
    if (bundleHash !== manifest.bundleHash) {
        throw new Error(`bundle hash mismatch: got ${bundleHash}, want ${manifest.bundleHash}`)
    }

    for (const asset of manifest.assets) {
        const assetRel = relativePathFromUrl(asset.url, platform)
        const a = await downloadFn(`${serverUrl}${asset.url}`, `${nativeRoot}${assetRel}`)
        const h = await hashFn(a.uri)
        if (h !== asset.hash) {
            throw new Error(`asset hash mismatch for ${asset.key}: got ${h}, want ${asset.hash}`)
        }
    }

    await stageBundleFn(tmpDir, manifest.id, manifest.bundleHash)
}
