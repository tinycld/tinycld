import { userOf } from '@tinycld/core/client/internal/lib/presence-people'
import { colorForUser } from '@tinycld/core/shared/lib/util/color'
import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { relativePositionToAbsolutePosition } from '@tiptap/y-tiptap'
import type { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import * as z from 'zod/mini'

type State = Record<string, unknown>

/** Marks the text of an editor in which other people can have a caret. The style sheet makes room above its first line. */
export const RoomForCaretNames = Extension.create({
    name: 'roomForCaretNames',
    addProseMirrorPlugins: () => [
        new Plugin({ props: { attributes: { 'data-has-carets': 'true' } } }),
    ],
})

/**
 * The awareness that the carets of an editor read. Each client says what it wants about itself, also one that can only
 * read, and the plugins check none of it: a cursor that cannot be read makes them throw, after which the editor takes no
 * update of the others, and the next edit removes their text. So a state of another person keeps only what is safe.
 *
 * The cursor of the own state has the same check, because another client can send a state for the id of this one.
 */
export function awarenessForCarets(awareness: Awareness, doc: Y.Doc, field: string) {
    const fragment = doc.getXmlFragment(field)
    const cursorOf = cursorReader(doc, fragment, field)
    const ownState = (state: State | null): State | null => {
        if (state === null || state.cursor == null || cursorOf(state.cursor)) return state
        return { ...state, cursor: null }
    }
    const cleaned = (): Map<number, State> => {
        const states = new Map<number, State>()
        for (const [client, state] of awareness.getStates()) {
            const isOwn = client === awareness.clientID
            states.set(client, isOwn ? (ownState(state) ?? {}) : remoteState(state, cursorOf))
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
        getLocalState: () => ownState(awareness.getLocalState()),
        setLocalStateField: (name: string, value: unknown) =>
            awareness.setLocalStateField(name, value),
        on: awareness.on.bind(awareness),
        off: awareness.off.bind(awareness),
    }
}

/** A new object each time, because the plugin writes into the user. */
function remoteState(state: unknown, cursorOf: CursorReader): State {
    const { user, cursor } = (state ?? {}) as { user?: unknown; cursor?: unknown }
    const person = userOf(user)
    if (person === null) return {}
    const color = hexColor(person.color ?? '') ?? hexColor(colorForUser(person.id))
    const shown = { user: { id: person.id, name: person.name, color } }
    const read = cursorOf(cursor)
    return read ? { ...shown, cursor: read } : shown
}

// Each node has a size, so that the walk goes through all parts that it can reach in the editor
const ANY_MAPPING = { get: () => ({ nodeSize: 1 }) } as unknown as Parameters<
    typeof relativePositionToAbsolutePosition
>[3]

/** A whole number from 0 that has no rounding. */
const count = z.int().check(z.gte(0))
const itemId = z.strictObject({ client: count, clock: count })

/**
 * A cursor as Yjs writes it, or as this editor keeps its own, and nothing else. Yjs takes much more and fails later: a
 * clock between two characters makes ProseMirror throw, and each unknown `tname` makes a new root in the document.
 */
function cursorSchema(field: string) {
    const end = z
        .strictObject({
            type: z.nullish(itemId),
            tname: z.nullish(z.literal(field)),
            item: z.nullish(itemId),
            assoc: z.int(),
        })
        .check(z.refine(({ type, tname, item }) => Boolean(type ?? tname ?? item)))
    return z.strictObject({ anchor: end, head: end })
}

type CursorReader = ReturnType<typeof cursorReader>

/** Reads a cursor that the plugin can resolve with no throw. Null for each other value. */
function cursorReader(doc: Y.Doc, fragment: Y.XmlFragment, field: string) {
    const schema = cursorSchema(field)
    return (cursor: unknown) => {
        const { data } = schema.safeParse(cursor)
        if (!data) return null
        try {
            const isInFragment = [data.anchor, data.head].every(end => {
                const position = relativePositionToAbsolutePosition(
                    doc,
                    fragment,
                    Y.createRelativePositionFromJSON(end),
                    ANY_MAPPING
                )
                // The plugin cuts a position that is after the end. It does nothing for the others
                return position !== null && Number.isSafeInteger(position) && position >= 0
            })
            return isInFragment ? data : null
        } catch {
            // Ids that name no position. There is nothing to tell and nothing to do
            return null
        }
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
