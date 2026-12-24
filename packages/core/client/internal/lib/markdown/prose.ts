import { translateShortcutGlyphs } from '@ferrobase/client/packages'
import { readReferences } from '@tinycld/core/client/internal/lib/markdown/references'
import type { ReactNode } from 'react'

/**
 * The text of one token, with the character of each reference (`&amp;`), and with `Ctrl+` in place of `⌘` when
 * `translates` is true. Text that is already drawn stays.
 */
export function proseText(text: string | ReactNode[], translates: boolean): string | ReactNode[] {
    if (typeof text !== 'string') return text
    const read = readReferences(text)
    return translates ? translateShortcutGlyphs(read, false) : read
}
