// What the screen of the installed apps says of an operation and of the permissions of a package. A plan and an error of
// the server hold paths and messages, so only codes, names and versions come out of them.
import type { Capabilities, OperatorPackage, PackageOp } from '@ferrobase/client/operator'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const KINDS: Readonly<Record<string, string>> = {
    install: 'Installation',
    upgrade: 'Update',
    downgrade: 'Change to an older version',
    uninstall: 'Removal',
    base_set: 'Change of the apps of the server',
}

const STATES: Readonly<Record<string, string>> = {
    planned: 'Not started',
    running: 'In progress',
    done: 'Done',
    done_with_errors: 'Done, with an error',
    failed: 'Failed',
    interrupted: 'Stopped before its end',
}

const NOT_STORED = 'The server could not write what it needed for the operation.'
const NOT_BUILT = 'The server could not build the apps.'
const NOT_STARTED = 'The server could not start the new versions.'
const NO_MEMORY = 'The server did not have enough memory.'

// Only the codes that can end a row. A plan that the server refuses makes no row.
const PROBLEMS: Readonly<Record<string, string>> = {
    storage: NOT_STORED,
    writer: NOT_STORED,
    build_failed: NOT_BUILT,
    load_failed: NOT_STARTED,
    open_failed: 'The server could not open the database for the change.',
    operation_failed: 'The server could not change the data.',
    shape_mismatch: 'The data did not have the form that the new versions need.',
    operation_panicked: 'The operation stopped because of a fault of the server.',
    memory_read_failed: 'The server could not find out how much memory is free.',
    sessions_not_ended: 'The change is done, but some users of an app are still signed in to it.',
    stop_failed: 'The server could not close the database after the change.',
    backup_failed: 'The server could not make a backup, so it changed nothing.',
    downgrade_diverged: 'The older version does not fit the data.',
    no_down: 'The change of the data cannot be undone.',
    irreversible_migration: 'The change of the data cannot be undone.',
    uninstall_needs_down: 'The app cannot remove its data, so it cannot be removed.',
    uninstall_left_objects: 'The app did not remove all of its data, so nothing was changed.',
    data_loss_needs_permission: 'The change deletes data, and nobody permitted that.',
    not_enough_memory: NO_MEMORY,
    plan_stale: 'An app changed before the operation could start.',
    plan_internal_error: 'The server could not prepare the operation.',
    swap_failed: 'The server could not run the new versions.',
    stopped: 'The server stopped during the operation.',
    interrupted: 'The server stopped during the operation.',
    interrupted_after_commit: 'The server stopped after it stored the change.',
    prebuilt_native_stale: 'Some mobile devices get no new data until the app is built again.',
}

/** The publish of the app updates stores the code of what failed, and each of these can be it. */
const OTA_CODES: ReadonlySet<string> = new Set([
    'release_failed',
    'native_line_retire_failed',
    'ota_bundle_invalid',
    'ota_no_fingerprint',
    'ota_unknown_update',
    'ota_unknown_line',
    'ota_limit',
    'ota_store_invalid',
    'plain_js_refused',
    'ios_link_set_missing',
    'ios_link_set_invalid',
    'ios_group_not_linked',
    'io_error',
])
const OTA_PROBLEM = 'The server could not update the apps on mobile devices.'

const UNKNOWN_PROBLEM = 'The operation had an error.'
/** The fetch of the files of an app has a code for each reason, and each starts so. */
const NPM_PROBLEM = 'The server could not get the files of an app.'

const COMMAND = 'By a command on the server'

const ACTORS: Readonly<Record<string, string>> = {
    cli: COMMAND,
    sighup: COMMAND,
    start: 'At a start of the server',
    system: 'By the server',
}

const planSchema = z.object({
    changes: z.array(
        z.object({
            package: z.string(),
            from: z.string().nullish(),
            to: z.string().nullish(),
        })
    ),
})

const errorSchema = z.object({ code: z.string() })

type Change = z.infer<typeof planSchema>['changes'][number]

function changeText({ package: name, from, to }: Change): string {
    if (!from) return to ? `${name}: ${to} (new)` : name
    if (!to) return `${name}: ${from} (removed)`
    return `${name}: ${from} → ${to}`
}

function problemOf(error: unknown): string | undefined {
    if (error === null || error === undefined) return undefined
    const code = errorSchema.safeParse(error).data?.code ?? ''
    if (code.startsWith('npm_')) return NPM_PROBLEM
    if (OTA_CODES.has(code)) return OTA_PROBLEM
    return PROBLEMS[code] ?? UNKNOWN_PROBLEM
}

export function operationText(op: PackageOp) {
    return {
        id: op.id,
        title: KINDS[op.kind] ?? 'Change of apps',
        state: STATES[op.state] ?? 'Not known',
        at: op.endedAt ?? op.startedAt,
        // `cli:<user id>` is a command too
        actor: ACTORS[op.actor.split(':')[0] ?? ''],
        changes: (planSchema.safeParse(op.plan).data?.changes ?? []).map(changeText),
        problem: problemOf(op.error),
    }
}

const hostText = (host: string) => (host === '*' ? 'each host' : host)

function missingOf(asked: Capabilities, granted: Capabilities): string[] {
    const isAbsent = (wanted: readonly string[], held: readonly string[]) =>
        wanted.some(one => !held.includes(one))
    return [
        isAbsent(asked.fetch, granted.fetch) ? 'connections to other hosts' : undefined,
        asked.sql && !granted.sql ? 'direct use of the database' : undefined,
        isAbsent(asked.listen, granted.listen) ? 'network services' : undefined,
    ].filter(text => text !== undefined)
}

export function permissionTexts({ asked, granted }: OperatorPackage['grants']): string[] {
    const held = [
        granted.fetch.length > 0
            ? `Can connect to: ${granted.fetch.map(hostText).join(', ')}`
            : undefined,
        granted.sql ? 'Can read and write the database directly' : undefined,
        granted.listen.length > 0
            ? `Can open network services: ${granted.listen.join(', ')}`
            : undefined,
    ].filter(text => text !== undefined)
    const missing = missingOf(asked, granted)
    const lines = held.length > 0 ? held : ['No special permission']
    if (missing.length === 0) return lines
    return [...lines, `Asks for, and does not have: ${missing.join(', ')}`]
}
