// What the screen of the automatic updates says about the last one, from its run.
import type { OperatorRun } from '@ferrobase/client/operator'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const move = z.object({ name: z.string(), from: z.string(), to: z.string() })

const wayBack = z.object({ kind: z.string() })

/** The `AutoUpgradeResult` of Ferrobase. A later server can add a reason or a way back, so each is a plain text. */
const resultSchema = z.object({
    packages: z.array(move),
    wayBack: wayBack.nullable(),
    leftOut: z.array(move.partial({ to: true }).extend({ reason: z.string() })).optional(),
    skipped: z.string().optional(),
})

type Result = z.infer<typeof resultSchema>

/** Failures that say nothing about the versions: the next window tries them again. */
/** True only with no way back: after the upgrade started, the server never tries the same versions again. */
const TRIED_AGAIN: Readonly<Record<string, string>> = {
    npm_unreachable: 'The package registry did not answer. The next time tries again.',
    git_fetch_failed: 'The source of an app did not answer. The next time tries again.',
    window_closed: 'The server was busy for all of the time. The next time tries again.',
    set_changed: 'An app changed during the update. The next time tries again.',
    not_enough_memory: 'The server did not have enough memory. The next time tries again.',
}

const DOES_NOT_FIT = 'It does not fit the other apps.'
const NO_VERSION = 'The package registry has no version that fits.'

const LEFT_OUT: Readonly<Record<string, string>> = {
    // Also a new minor version of a 0.x app, a new patch of a 0.0.x app, and a pre-release
    major: 'It is a new major version, or a step that can change how the app works. Somebody must update it by hand.',
    data_loss_needs_permission: 'The new version deletes data.',
    grant_missing: 'The new version asks for a new permission.',
    manifest_capability: 'The new version asks for a new permission.',
    peer_missing: DOES_NOT_FIT,
    peer_conflict: DOES_NOT_FIT,
    dependency_cycle: DOES_NOT_FIT,
    no_solution: DOES_NOT_FIT,
    package_required_by: DOES_NOT_FIT,
    npm_peer_conflict: DOES_NOT_FIT,
    npm_not_found: NO_VERSION,
    npm_no_version: NO_VERSION,
    npm_range_missing: NO_VERSION,
    // An app from a git repository
    git_no_version: 'The source of the app has no version that fits.',
    git_fetch_failed: 'The source of the app did not answer. The next time tries again.',
    git_moving_ref:
        'Its source has no version numbers that the server can follow. Somebody must update it by hand.',
    git_ref_unparsable: 'The server cannot read where it came from. Install the app again.',
}

const WAY_BACK: Readonly<Record<string, string>> = {
    notNeeded: 'The old versions stay in use. The server does not try these versions again.',
    downgraded: 'The server went back to the old versions.',
    manual: 'Somebody must look at the server: it could not go back to the old versions.',
    notRun: 'Somebody must look at the server: the new versions are in use, and the update had an error.',
}

const SKIPPED =
    'These versions failed before, so the server did not try them again. A newer version gets its turn.'

function statusOf({ state, error }: OperatorRun, result: Result | undefined): string {
    if (state === 'queued' || state === 'running') return 'An update is running now.'
    if (state === 'interrupted') return 'The server stopped during the update.'
    if (state === 'done_with_errors') return 'The update ended with an error.'
    if (state === 'failed') return failureOf(error, result)
    if (result?.skipped !== undefined) return 'No app was updated.'
    if (result?.packages.length !== 0) return 'The apps were updated.'
    return (result.leftOut ?? []).length === 0 ? 'No app had a new version.' : 'No app was updated.'
}

function failureOf(error: string | null, result: Result | undefined): string {
    const again = result?.wayBack ? undefined : TRIED_AGAIN[error ?? '']
    return again ?? 'The update failed.'
}

function leftOutLine({ name, from, to, reason }: NonNullable<Result['leftOut']>[number]): string {
    const versions = to === undefined ? from : `${from} → ${to}`
    return `${name} ${versions}: ${LEFT_OUT[reason] ?? 'The new version cannot be installed.'}`
}

/** A stop of the server says `manual`, but no way back was tried. */
const STOPPED = 'Somebody must look at the server to see which versions are in use.'

function backOf({ state }: OperatorRun, result: Result | undefined): string | undefined {
    const kind = result?.wayBack?.kind
    if (kind === undefined) return undefined
    return state === 'interrupted' ? STOPPED : WAY_BACK[kind]
}

function notesOf(run: OperatorRun, result: Result | undefined): string[] {
    const back = backOf(run, result)
    const skipped = result?.skipped === 'set_failed_before' ? SKIPPED : undefined
    return [back, skipped].filter(note => note !== undefined)
}

/** `runs` are those of the group `packages`, the newest first. Null when no automatic update ran. */
export function lastUpdateOf(runs: readonly OperatorRun[]) {
    const run = runs.find(({ fn }) => fn === 'auto_upgrade')
    if (run === undefined) return null
    const result = resultSchema.safeParse(run.result).data
    return {
        at: run.endedAt ?? run.createdAt,
        status: statusOf(run, result),
        packages: (result?.packages ?? []).map(({ name, from, to }) => `${name}: ${from} → ${to}`),
        leftOut: (result?.leftOut ?? []).map(leftOutLine),
        notes: notesOf(run, result),
    }
}

export type LastUpdate = NonNullable<ReturnType<typeof lastUpdateOf>>
