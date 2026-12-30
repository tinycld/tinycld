import { userOf } from '@tinycld/core/client/internal/lib/presence-people'
import { colorForUser } from '@tinycld/core/shared/lib/util/color'
import { relativePositionToAbsolutePosition } from '@tiptap/y-tiptap'
import type { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

type State = Record<string, unknown>

/**
 * The awareness that the carets of an editor read. Each client says what it wants about itself, also one that can only
 * read, and the plugins check none of it: a cursor that cannot be read makes them throw, after which the editor takes no
 * update of the others, and the next edit removes their text. So a state of another person keeps only what is safe.
 */
export function awarenessForCarets(awareness: Awareness, doc: Y.Doc, field: string) {
    const fragment = doc.getXmlFragment(field)
    const cleaned = (): Map<number, State> => {
        const states = new Map<number, State>()
        for (const [client, state] of awareness.getStates()) {
            const isOwn = client === awareness.clientID
            states.set(client, isOwn ? state : remoteState(state, doc, fragment))
        }
        return states
    }
    // The members that `CollaborationCaret` and `yCursorPlugin` use
    return {
        clientID: awareness.clientID,
        get states() {
            return cleaned()
        },
        getStates: cleaned,
        getLocalState: () => awareness.getLocalState(),
        setLocalStateField: (name: string, value: unknown) =>
            awareness.setLocalStateField(name, value),
        on: awareness.on.bind(awareness),
        off: awareness.off.bind(awareness),
    }
}

/** A new object each time, because the plugin writes into the user. */
function remoteState(state: unknown, doc: Y.Doc, fragment: Y.XmlFragment): State {
    const { user, cursor } = (state ?? {}) as { user?: unknown; cursor?: unknown }
    const person = userOf(user)
    if (person === null) return {}
    const color = hexColor(person.color ?? '') ?? hexColor(colorForUser(person.id))
    const shown = { user: { id: person.id, name: person.name, color } }
    return isReadable(cursor, doc, fragment) ? { ...shown, cursor } : shown
}

// Each node has a size, so that the walk goes through all parts that it can reach in the editor
const ANY_MAPPING = { get: () => ({ nodeSize: 1 }) } as unknown as Parameters<
    typeof relativePositionToAbsolutePosition
>[3]

/** True when the plugin can resolve both ends of `cursor` with no throw. */
function isReadable(cursor: unknown, doc: Y.Doc, fragment: Y.XmlFragment): boolean {
    if (typeof cursor !== 'object' || cursor === null) return false
    const { anchor, head } = cursor as { anchor?: unknown; head?: unknown }
    try {
        return [anchor, head].every(end => {
            const position = Y.createRelativePositionFromJSON(end)
            return relativePositionToAbsolutePosition(doc, fragment, position, ANY_MAPPING) !== null
        })
    } catch {
        // What the other client sent is not a position. There is nothing to tell and nothing to do
        return false
    }
}

/** `css` as `#rrggbb`, the one form that the plugin takes, or null. */
function hexColor(css: string): string | null {
    if (css.startsWith('#')) return css
    const parts = css.match(/[\d.]+%?/g) ?? []
    const [first, second, third] = parts.map(part => Number.parseFloat(part))
    if (first === undefined || second === undefined || third === undefined) return null
    const channels = css.toLowerCase().startsWith('hsl')
        ? rgbOfHsl(first, second / 100, third / 100)
        : [first, second, third].map((value, i) => (parts[i]?.endsWith('%') ? value * 2.55 : value))
    if (channels.some(value => !Number.isFinite(value))) return null
    const hex = channels.map(value =>
        Math.round(Math.min(Math.max(value, 0), 255))
            .toString(16)
            .padStart(2, '0')
    )
    return `#${hex.join('')}`
}

function rgbOfHsl(hue: number, saturation: number, lightness: number): number[] {
    const chroma = saturation * Math.min(lightness, 1 - lightness)
    return [0, 8, 4].map(offset => {
        const k = (offset + hue / 30) % 12
        return 255 * (lightness - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
    })
}
