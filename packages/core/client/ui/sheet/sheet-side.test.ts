// @vitest-environment happy-dom

import { cleanup, render as renderBare } from '@testing-library/react'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Sheet, sheetBodyContentStyle } from '@tinycld/core/client/ui/sheet'
import type { ReactElement } from 'react'
import { Text } from 'react-native'
import { afterEach, describe, expect, it } from 'vitest'
import { h } from '../../../../../tests/element'

const render = (ui: ReactElement) => renderBare(h(OverlayProvider, null, ui))

const surfaceOf = (root: ParentNode) => {
    const surface = root.querySelector<HTMLElement>('[data-testid="sheet"]')
    if (!surface) throw new Error('sheet surface not rendered')
    return surface
}

// The drag pill sits at the edge the user pulls away from: last child of a
// top sheet, first of a bottom one.
const handleIsAfterContent = (surface: HTMLElement) => {
    const handle = surface.querySelector('[data-testid="sheet-handle"]')
    const content = surface.querySelector('[data-testid="content"]')
    if (!handle || !content) throw new Error('handle or content missing')
    return Boolean(content.compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING)
}

describe('Sheet side', () => {
    afterEach(cleanup)

    it('rests on the bottom edge by default, pill first', () => {
        const { container } = render(
            h(
                Sheet,
                { isOpen: true, onClose: () => {}, testID: 'sheet' },
                h(Text, { testID: 'content' }, 'Body')
            )
        )
        const surface = surfaceOf(container)
        expect(surface.className).toContain('bottom-0')
        expect(surface.className).toContain('rounded-t-2xl')
        expect(surface.className).not.toContain('top-0')
        expect(handleIsAfterContent(surface)).toBe(false)
    })

    it('hangs from the top edge with side="top", pill last', () => {
        const { container } = render(
            h(
                Sheet,
                { isOpen: true, onClose: () => {}, side: 'top', testID: 'sheet' },
                h(Text, { testID: 'content' }, 'Body')
            )
        )
        const surface = surfaceOf(container)
        expect(surface.className).toContain('top-0')
        expect(surface.className).toContain('rounded-b-2xl')
        expect(surface.className).not.toContain('bottom-0')
        expect(handleIsAfterContent(surface)).toBe(true)
    })
})

describe('Sheet.Body', () => {
    afterEach(cleanup)

    it('stretches its content to the sheet width', () => {
        // The surfaces that BECOME a sheet (Popover, Menu, Dialog) are often
        // authored around a popover's narrow box, and content laid out at that
        // intrinsic width leaves a phone-width sheet hugging its left edge.
        // Stretching makes filling the default, so a body has to opt OUT
        // rather than every caller remembering to opt in.
        //
        // The prop and not the place on the screen: a test document has no layout.
        const { container } = render(
            h(
                Sheet,
                { isOpen: true, onClose: () => {}, testID: 'sheet' },
                h(Sheet.Body, { testID: 'body' }, h(Text, { testID: 'content' }, 'Body'))
            )
        )
        const body = container.querySelector<HTMLElement>('[data-testid="body"]')
        if (!body) throw new Error('sheet body not rendered')
        expect(sheetBodyContentStyle).toMatchObject({ alignItems: 'stretch' })
        expect(body.contains(container.querySelector('[data-testid="content"]'))).toBe(true)
    })
})
