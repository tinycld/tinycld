// What the dialog that removes a member says about the work. Core knows no package, so it shows each count that a package
// gives, with the key as its name: see "Offboard" in CONVERSION.md.
import type { Auth } from '@ferrobase/client/auth'
import { fieldLabel } from '@tinycld/core/client/internal/lib/field-label'

export type RemovalAnswer = Pick<
    Awaited<ReturnType<Auth['admin']['remove']>>,
    'reassigned' | 'packages'
>

interface NamedPackage {
    readonly name: string
    readonly nav: { readonly label: string } | null
}

export interface PackageWork {
    /** The name of the package, for the `key` of a row. */
    name: string
    label: string
    counts: { key: string; label: string; count: number }[]
}

const CORE_LABELS: Readonly<Record<string, string>> = {
    orgRulesMoved: 'Rules of the organization that get the new owner',
    orgRulesOff: 'Rules of the organization that go off',
    // They stop with the removal, and a job turns them off after it. So no text says that they are off
    personalRulesStopped: 'Personal rules that stop',
    reportsMoved: 'Reports that go to an owner or an admin',
    reportSharesRemoved: 'Shares of reports that end',
    draftsKept: 'Shared report drafts that stay with the person who leaves',
    draftsRemoved: 'Report drafts that are not shared, which are deleted',
}

/** The counts of core that are work which goes to another person. */
const MOVES: ReadonlySet<string> = new Set(['orgRulesMoved', 'reportsMoved'])

// It has a sentence of its own: see `rulesNotMoved`
const NOT_MOVED = 'orgRulesNotMoved'

/** Each count that is not zero, with the name of its package. */
function countsOf({ reassigned, packages }: RemovalAnswer) {
    // The key is `<package>/<collection>.<field>`
    const ofFields = Object.entries(reassigned).map(([field, count]) => {
        const [name, key = ''] = field.split('/')
        return { name, key, label: fieldLabel(key.split('.')[0]), count, isMoved: true }
    })
    const ofHooks = Object.entries(packages).flatMap(([name, counts]) =>
        Object.entries(counts).map(([key, count]) => {
            const label = (name === 'core' ? CORE_LABELS[key] : undefined) ?? fieldLabel(key)
            // Nobody knows what a count of a package means, so it can be work that moves
            return { name, key, label, count, isMoved: name !== 'core' || MOVES.has(key) }
        })
    )
    return [...ofFields, ...ofHooks].filter(({ count }) => count !== 0)
}

/** What the removal does, for each package that has a count, in the order of the labels. */
export function workOf(answer: RemovalAnswer, installed: readonly NamedPackage[]): PackageWork[] {
    const labelOf = (name: string) => {
        if (name === 'core') return 'Organization'
        return installed.find(entry => entry.name === name)?.nav?.label ?? name
    }
    const shown = countsOf(answer).filter(({ name, key }) => name !== 'core' || key !== NOT_MOVED)
    return [...new Set(shown.map(({ name }) => name))]
        .map(name => ({
            name,
            label: labelOf(name),
            counts: shown
                .filter(row => row.name === name)
                .map(({ key, label, count }) => ({ key, label, count })),
        }))
        .sort((a, b) => a.label.localeCompare(b.label))
}

/** The sentence above the counts. */
export function workTitle(answer: RemovalAnswer): string {
    const counts = countsOf(answer)
    if (counts.length === 0) return 'The person who leaves owns no work.'
    if (!counts.some(({ isMoved }) => isMoved)) return 'No records go to this person.'
    return 'What the removal does:'
}

/** The rules of the organization that the new owner cannot have, because only an owner or an admin can. */
export const rulesNotMoved = ({ packages }: RemovalAnswer): number =>
    packages.core?.[NOT_MOVED] ?? 0

const asText = (answer: RemovalAnswer) =>
    countsOf(answer)
        .map(({ name, key, count }) => `${name}/${key} ${count}`)
        .sort()
        .join('\n')

/**
 * What a delete with no new owner does with report drafts, for the dialog before the delete, or null. `answer` is the
 * one of a dry run: the server counts again at the delete.
 */
export function draftsNote({ packages }: RemovalAnswer): string | null {
    const count = packages.core?.draftsRemoved ?? 0
    if (count === 0) return null
    return count === 1
        ? '1 report draft that is not shared will be deleted.'
        : `${count} report drafts that are not shared will be deleted.`
}

/**
 * What the manager does not know after the removal, or null. `shown` is the count before the press: a record can come or
 * go between the two. It is null when the manager chose no new owner.
 *
 * With no new owner, the server gives the published reports to an owner or an admin. The answer does not say to whom. The
 * dialog counts only the drafts that are deleted before that, so this is the only place that counts these reports and the
 * drafts that stay.
 */
export function removalNews(
    leaver: string,
    done: RemovalAnswer,
    shown: RemovalAnswer | null
): string | null {
    const { personalRulesStopped = 0, orgRulesOff = 0 } = done.packages.core ?? {}
    const stopped = personalRulesStopped + orgRulesOff
    const news: string[] = []
    if (stopped > 0) {
        news.push(`${stopped === 1 ? '1 rule' : `${stopped} rules`} of ${leaver} stopped.`)
    }
    const { reportsMoved = 0, draftsKept = 0, draftsRemoved = 0 } = done.packages.core ?? {}
    if (reportsMoved > 0) {
        const reports = reportsMoved === 1 ? '1 report' : `${reportsMoved} reports`
        news.push(`${reports} of ${leaver} went to an owner or an admin.`)
    }
    if (draftsRemoved === 1) {
        news.push(`1 report draft of ${leaver} that was not shared is deleted.`)
    }
    if (draftsRemoved > 1) {
        news.push(`${draftsRemoved} report drafts of ${leaver} that were not shared are deleted.`)
    }
    if (draftsKept > 0) {
        const drafts = draftsKept === 1 ? 'report draft' : 'report drafts'
        news.push(`${draftsKept} shared ${drafts} of ${leaver} stayed.`)
    }
    if (shown !== null && asText(shown) !== asText(done)) {
        const counts = countsOf(done).map(({ label, count }) => `${label}: ${count}`)
        const list = counts.join(', ') || 'nothing'
        news.push(`The work changed after the count. The removal did this: ${list}.`)
    }
    return news.join(' ') || null
}
