import { type MoveAction, movePage } from '@tinycld/core/client/internal/lib/page-moves'
import type { Href } from 'one'

/**
 * Opens a page of the app. Use it in place of `push`, `navigate` and `replace` of `router`: with those, an older press whose
 * files come later takes the user away from the page of a newer one. Here the last move of the user wins, also a Back. A
 * press of the page that is open adds no entry to the history.
 *
 * On native, `navigate` adds no second entry for the page on top of the stack. `replace` takes the place of the present page
 * in the history.
 *
 * On web, a page whose files do not come opens as a new document.
 */
export function openPage(href: Href, { action = 'push' }: { action?: MoveAction } = {}): void {
    void movePage(href, action)
}
