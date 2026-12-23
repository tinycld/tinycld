import { translateShortcutGlyphs } from '@ferrobase/client/packages'
import type { ReactNode } from 'react'

/** The text of one token, with `Ctrl+` in place of `⌘` when `translates` is true. Text that is already drawn stays. */
export function proseText(text: string | ReactNode[], translates: boolean): string | ReactNode[] {
    return translates && typeof text === 'string' ? translateShortcutGlyphs(text, false) : text
}
