import type { Block, List } from './blocks'
import type { Tags } from './write'

/**
 * In UTF-16 code units. A list that removed blocks split has its start tag again for each part, so the output can be many
 * times its inputs. An output of this length fits the memory of a call, also when the route sends it in JSON. It is more
 * than the largest text that is all characters to escape.
 */
export const MAX_OUTPUT_LENGTH = 512 * 1024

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

const openOf = ({ start }: Block, list: List) =>
    start === undefined ? list.own : `${list.rest} start="${start}">`

/** For each item, the list of the next item that is not removed, when that one is in a list. */
function listsAfter(items: Item[]): (number | undefined)[] {
    const lists: (number | undefined)[] = []
    let following: number | undefined
    for (let index = items.length - 1; index >= 0; index -= 1) {
        lists[index] = following
        if (!items[index].isRemoved) following = items[index].block.list?.id
    }
    return lists
}

/**
 * Puts the items of one list again in one list element, so that an added item stays in its list. Without the removed
 * parts and the marks, each list of the second text is one list again, except where a removed block that is not an item is
 * in it. It gives null for an output over `MAX_OUTPUT_LENGTH`, before it joins the parts.
 */
export function writeItems(items: Item[], wrapper: Tags | null): string | null {
    const parts: (string | Group)[] = []
    const after = listsAfter(items)
    let length = wrapper ? wrapper.head.length + wrapper.tail.length + wrapper.end.length : 0
    for (const [index, { block, markup, isRemoved }] of items.entries()) {
        const { list, lead } = block
        length += markup.length
        if (!list) {
            length += lead.length
            parts.push(lead + markup)
        } else {
            const last = parts.at(-1)
            let group =
                typeof last === 'object' && joins(last, list, isRemoved, after[index])
                    ? last
                    : undefined
            if (!group) {
                group = { tag: list.tag, open: openOf(block, list), parts: [] }
                length += group.open.length + list.tag.length + 3
                parts.push(group)
            }
            if (isRemoved) group.removedId = list.id
            else if (group.listId === undefined) {
                // The group began with removed items, or it is new
                const open = openOf(block, list)
                length += open.length - group.open.length
                group.listId = list.id
                group.open = open
            }
            group.parts.push(markup)
        }
        if (length > MAX_OUTPUT_LENGTH) return null
    }
    // One join of all pieces: a string for each list and then one for the body would take the memory of the output twice more
    const pieces = wrapper ? [wrapper.head, wrapper.tail] : []
    for (const part of parts) {
        if (typeof part === 'string') pieces.push(part)
        else {
            pieces.push(part.open)
            for (const item of part.parts) pieces.push(item)
            pieces.push(`</${part.tag}>`)
        }
    }
    if (wrapper) pieces.push(wrapper.end)
    return pieces.join('')
}

function joins(group: Group, list: List, isRemoved: boolean, after: number | undefined): boolean {
    // A removed item between two items of one new list must not end that list, also when it is of another kind
    if (isRemoved && group.listId !== undefined && group.listId === after) return true
    if (group.tag !== list.tag) return false
    // Else a removed item goes to a list of its kind beside it: its own list is of the other text. Two lists of one text
    // stay two
    const id = isRemoved ? group.removedId : group.listId
    return id === undefined || id === list.id
}
