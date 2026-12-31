// Which of the changed fields a form that saves itself must not send.
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'

export interface FieldIssue {
    /** The field of the error, or '' for the whole record. */
    key: string
    /** Tells one error from another. */
    id: string
    message: string
}

/**
 * The changed keys that are wrong, and each one that is wrong only together with them: a rule of the whole record puts
 * its error on one field, so a key is part of it when the error goes away with the change of that key. A changed key with
 * an error of its own is wrong, also when the stored value had the same one. What is left brings no error that the stored
 * record does not have, so it can be saved alone.
 */
export async function wrongKeysOf(
    changed: readonly string[],
    typed: FormValues,
    stored: FormValues,
    issuesOf: (values: FormValues) => Promise<FieldIssue[]>
): Promise<Set<string>> {
    const without = (keys: readonly string[]) => ({
        ...typed,
        ...Object.fromEntries(keys.map(key => [key, stored[key]])),
    })
    const idsOf = async (values: FormValues) => new Set((await issuesOf(values)).map(i => i.id))
    const before = await idsOf(stored)
    const now = await issuesOf(typed)
    const found = now.filter(issue => !before.has(issue.id))
    const wrong = new Set(changed.filter(key => now.some(issue => issue.key === key)))
    // First each key alone: when each of two changes breaks a rule, the error stays while one of them is taken back
    const explained = new Set<string>()
    for (const key of changed) {
        const alone = await idsOf(without(changed.filter(other => other !== key)))
        const own = found.filter(issue => alone.has(issue.id))
        if (own.length > 0) wrong.add(key)
        for (const issue of own) explained.add(issue.id)
    }
    // Then the keys that break a rule only together: without one of them, its error goes
    const together = found.filter(issue => !explained.has(issue.id))
    for (const key of changed) {
        const left = await idsOf(without([key]))
        if (together.some(issue => !left.has(issue.id))) wrong.add(key)
    }
    // What goes out must not bring an error of its own, such as with half of a pair
    for (;;) {
        const sent = changed.filter(key => !wrong.has(key))
        const left = await issuesOf(without([...wrong]))
        const added = left.filter(issue => !before.has(issue.id))
        const culprits = sent.filter(key => added.some(issue => issue.key === key))
        if (sent.length === 0 || added.length === 0) return wrong
        for (const key of culprits.length > 0 ? culprits : sent) wrong.add(key)
    }
}
