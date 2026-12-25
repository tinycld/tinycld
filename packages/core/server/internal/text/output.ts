import type { Block, List } from './blocks'
import type { Tags } from './write'

interface Group {
    tag: string
    open: string
    /** The list of the second text that the group shows, when it has an item of it. */
    listId?: number
    /** The list of the first text of its removed items. */
    removedId?: number
    parts: string[]
}

export interface Item {
    block: Block
    markup: string
    /** A removed block is from a list of the first text. */
    isRemoved: boolean
}

/** Puts the items of one list again in one list element, so that an added item stays in its list. */
export function writeItems(items: Item[], wrapper: Tags | null): string {
    const parts: (string | Group)[] = []
    for (const { block, markup, isRemoved } of items) {
        const { list, lead } = block
        if (!list) {
            parts.push(lead + markup)
            continue
        }
        const last = parts.at(-1)
        let group = typeof last === 'object' && joins(last, list, isRemoved) ? last : undefined
        if (!group) {
            group = { tag: list.tag, open: list.open, parts: [] }
            parts.push(group)
        }
        if (isRemoved) group.removedId = list.id
        else if (group.listId === undefined) {
            // The group began with removed items, or it is new
            group.listId = list.id
            group.open = list.open
        }
        group.parts.push(markup)
    }
    const body = parts
        .map(part =>
            typeof part === 'string' ? part : `${part.open}${part.parts.join('')}</${part.tag}>`
        )
        .join('')
    return wrapper ? `${wrapper.head}${wrapper.tail}${body}${wrapper.end}` : body
}

// A removed item goes to a list of its kind beside it: its own list is of the other text. Two lists of one text stay two
function joins(group: Group, list: List, isRemoved: boolean): boolean {
    if (group.tag !== list.tag) return false
    const id = isRemoved ? group.removedId : group.listId
    return id === undefined || id === list.id
}
