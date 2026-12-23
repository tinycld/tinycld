import { isValidElement, type ReactNode } from 'react'

const SHORTCUT = /[⌘⇧⌥]|\b(?:Ctrl|Shift|Alt)\b/

function textOf(node: ReactNode): string {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
    return ''
}

/**
 * True for a table with keyboard shortcuts in its first column. One row can have another text there, such as a
 * double-click. A wrong answer only gives other column widths.
 */
export function looksLikeShortcutTable(rows: ReactNode[][]): boolean {
    if (rows.some(row => row.length < 2)) return false
    const hits = rows.filter(([first]) => SHORTCUT.test(textOf(first))).length
    return hits >= 1 && hits >= rows.length - 1
}
