import type { RefObject } from 'react'
import type { ScrollViewInstance, ViewInstance } from 'react-native'

const FOCUSABLE =
    'input, textarea, button, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [tabindex="0"]'

/** Brings the user to a field: on the web its wrong control takes the focus, which also scrolls to it. */
export function revealField(cell: ViewInstance, _scroll?: RefObject<ScrollViewInstance | null>) {
    const node = cell as unknown as HTMLElement
    // The wrong control, when one is marked: a table has many. A marked group takes no focus, so its first control does
    const wrong = node.querySelector<HTMLElement>('[aria-invalid="true"]')
    const own = wrong?.matches(FOCUSABLE) ? wrong : wrong?.querySelector<HTMLElement>(FOCUSABLE)
    const target = own ?? node.querySelector<HTMLElement>(FOCUSABLE)
    target?.focus()
}
