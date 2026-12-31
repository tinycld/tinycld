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

const NOT_FITTING = 'The apps do not fit each other.'

const PROBLEMS: Readonly<Record<string, string>> = {
    package_origin_app: 'The app comes with the server, so only the server can change it.',
    package_installed: 'The app was installed already.',
    package_not_installed: 'The app was not installed.',
    not_an_upgrade: 'The version was not higher than the one in use.',
    not_a_downgrade: 'The version was not lower than the one in use.',
    rust_version_fixed: 'This app has only the version that comes with the server.',
    package_required_by: 'Another app needs this one.',
    peer_missing: 'An app that is needed was absent.',
    peer_conflict: NOT_FITTING,
    dependency_cycle: NOT_FITTING,
    downgrade_diverged: 'The older version does not fit the data.',
    no_down: 'The change of the data cannot be undone.',
    irreversible_migration: 'The change of the data cannot be undone.',
    uninstall_needs_down: 'The app cannot remove its data, so it cannot be removed.',
    uninstall_left_objects: 'The app did not remove all of its data, so nothing was changed.',
    data_loss_needs_permission: 'The change deletes data, and nobody permitted that.',
    not_enough_memory: 'The server did not have enough memory.',
    operation_running: 'Another operation was in progress.',
    seed_running: 'The server was filling in sample data.',
    package_source_gone: 'The files of the app were not found.',
    plan_stale: 'An app changed before the operation could start.',
    operation_bad_state: 'The operation could not continue.',
    plan_internal_error: 'The server could not plan the operation.',
    swap_failed: 'The server could not run the new versions.',
    stopped: 'The server stopped during the operation.',
    interrupted_after_commit: 'The server stopped after it stored the change.',
    prebuilt_native_stale: 'Some mobile devices get no new data until the app is built again.',
}

const UNKNOWN_PROBLEM = 'The operation had an error.'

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
    const code = errorSchema.safeParse(error).data?.code
    return PROBLEMS[code ?? ''] ?? UNKNOWN_PROBLEM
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
