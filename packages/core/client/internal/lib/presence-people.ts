import type { RemoteAwarenessEntry } from '@tinycld/core/client/lib/realtime/use-remote-awareness'

/** A person who has the document open. Each client says it about itself, so nothing in it is sure. */
export interface PresentPerson {
    id: string
    name: string
    /** Undefined when the client sent none that a screen can show. The color then comes from the id. */
    color?: string
}

const SHOWN_COLOR = /^(#[0-9a-f]{6}|(hsl|rgb)\([\d\s.,%]+\))$/i

/** The most characters of a name that a screen shows. */
export const PERSON_NAME_MOST = 60

/** The person of the `user` of an awareness state, or null when it is none. */
export function userOf(value: unknown): PresentPerson | null {
    const user = value as Partial<Record<string, unknown>> | null | undefined
    if (typeof user?.id !== 'string' || typeof user.name !== 'string') return null
    const { id, name, color } = user
    const isShown = typeof color === 'string' && SHOWN_COLOR.test(color)
    // By code point: a cut in a pair of surrogates leaves a sign that no font has
    const shown = Array.from(name.slice(0, 2 * PERSON_NAME_MOST))
        .slice(0, PERSON_NAME_MOST)
        .join('')
    return { id, name: shown, color: isShown ? color : undefined }
}

/** The person of an awareness state, or null when the state has none: another kind of client can be in the room. */
export function personOf(state: unknown): PresentPerson | null {
    return userOf((state as { user?: unknown } | null | undefined)?.user)
}

export const isSamePerson = (a: PresentPerson, b: PresentPerson) =>
    a.id === b.id && a.name === b.name && a.color === b.color

/** Each person one time: someone with two tabs has two clients. */
export function peopleOf(entries: readonly RemoteAwarenessEntry<PresentPerson>[]): PresentPerson[] {
    const people = new Map<string, PresentPerson>()
    for (const { state } of entries) if (!people.has(state.id)) people.set(state.id, state)
    return [...people.values()]
}
