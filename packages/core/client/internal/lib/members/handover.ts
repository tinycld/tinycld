// What the dialog that removes a member says about the work that goes to another person. Core knows no package, so it reads
// only the names of the counts: "Offboard" in CONVERSION.md tells the rule to the packages.
import type { Auth } from '@ferrobase/client/auth'

export type RemovalAnswer = Pick<
    Awaited<ReturnType<Auth['admin']['remove']>>,
    'reassigned' | 'packages'
>

interface NamedPackage {
    readonly name: string
    readonly nav: { readonly label: string } | null
}

export interface MovedWork {
    /** The name of a package, for the `key` of a row. */
    name: string
    label: string
    count: number
}

const isMoved = (count: string) => count.endsWith('Moved') && !count.endsWith('NotMoved')

/** The records that go to the new owner, for each package that has some, in the order of the labels. */
export function movedWork(
    { reassigned, packages }: RemovalAnswer,
    installed: readonly NamedPackage[]
): MovedWork[] {
    const counts = new Map<string, number>()
    const add = (name: string, count: number) => counts.set(name, (counts.get(name) ?? 0) + count)
    // The key is `<package>/<collection>.<field>`
    for (const [field, count] of Object.entries(reassigned)) add(field.split('/')[0], count)
    for (const [name, ofPackage] of Object.entries(packages)) {
        for (const [key, count] of Object.entries(ofPackage)) if (isMoved(key)) add(name, count)
    }
    const labelOf = (name: string) => {
        if (name === 'core') return 'Rules of the organization'
        return installed.find(entry => entry.name === name)?.nav?.label ?? name
    }
    return [...counts]
        .filter(([, count]) => count > 0)
        .map(([name, count]) => ({ name, label: labelOf(name), count }))
        .sort((a, b) => a.label.localeCompare(b.label))
}

/** The rules of the organization that the new owner cannot have, because only an owner or an admin can. */
export const rulesNotMoved = ({ packages }: RemovalAnswer): number =>
    packages.core?.orgRulesNotMoved ?? 0
