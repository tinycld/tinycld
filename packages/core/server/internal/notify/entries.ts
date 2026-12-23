import { entryProblems } from '@tinycld/core/server/internal/notify/checks'
import { CORE_KINDS, type NotificationKind } from '@tinycld/core/server/internal/notify/kinds'

type Kinds = ReadonlyMap<string, NotificationKind>

const byType = (kinds: readonly NotificationKind[]): Kinds =>
    new Map(kinds.map(kind => [kind.type, kind]))

// Each start of the server code makes the same list, so it is no state that one call leaves for the next. The kinds of
// core need no object of `ferrobase:server`, so they are here from the start.
const entries = new Map<string, Kinds>([['core', byType(CORE_KINDS)]])
let isLoaded = false

/** Adds the kinds of a feature package. */
export function addEntries(pkg: string, kinds: readonly NotificationKind[]): void {
    if (isLoaded) throw new Error(`${pkg}: give the kinds while the server code loads`)
    if (entries.has(pkg)) throw new Error(`notifications: ${pkg} is registered`)
    const problems = entryProblems(pkg, kinds)
    if (problems.length > 0) throw new Error(problems.join('\n'))
    entries.set(pkg, byType(kinds))
}

/**
 * The kind of a type of a package. Packages share the type of a mention, so the type alone does not name a kind.
 *
 * Call it only in a function, a hook or a job. It ends the registration, so a call at the top of a file makes the
 * `provideNotificationKinds` of the next package fail.
 */
export function kindOf(pkg: string, type: string): NotificationKind | undefined {
    isLoaded = true
    return entries.get(pkg)?.get(type)
}
