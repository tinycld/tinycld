import type { Block, List } from './blocks'
import type { Tags } from './write'

interface Group {
    tag: string
    open: string
    /** The list of the second text that the group shows, when it has an item of it. */
    listId?: number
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
        const listId = isRemoved ? undefined : list.id
        if (typeof last === 'object' && joins(last, list, listId)) {
            if (listId !== undefined) {
                last.listId = listId
                last.open = list.open
            }
            last.parts.push(markup)
        } else parts.push({ tag: list.tag, open: list.open, listId, parts: [markup] })
    }
    const body = parts
        .map(part =>
            typeof part === 'string' ? part : `${part.open}${part.parts.join('')}</${part.tag}>`
        )
        .join('')
    return wrapper ? `${wrapper.head}${wrapper.tail}${body}${wrapper.end}` : body
}

// A removed item goes to any list of its kind beside it: its own list is of the other text
function joins(group: Group, list: List, listId: number | undefined): boolean {
    if (group.tag !== list.tag) return false
    return listId === undefined || group.listId === undefined || group.listId === listId
}
