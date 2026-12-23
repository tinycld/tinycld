// @vitest-environment happy-dom

import { cleanup, render as renderBare } from '@testing-library/react'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Popover } from '@tinycld/core/client/ui/popover'
import type { ReactElement } from 'react'
import { Text } from 'react-native'
import { afterEach, describe, expect, it } from 'vitest'
import { h } from '../../../../../tests/element'

const render = (ui: ReactElement) => renderBare(h(OverlayProvider, null, ui))

function surface(): Element {
    const node = document.querySelector('[data-testid="surf"]')
    if (!node) throw new Error('no popover surface rendered')
    return node
}

/**
 * A hover tooltip is placed against the very element the pointer is on, so an
 * interactive surface lands between a press and its release and swallows the
 * mouseup — the control under it silently never fires. Only such a surface
 * opts out of pointer events; everything with its own controls needs them.
 */
describe('Popover pointerTransparent', () => {
    afterEach(cleanup)

    it('lets presses through when set', () => {
        render(
            h(
                Popover,
                {
                    anchor: { x: 10, y: 10 },
                    isOpen: true,
                    testID: 'surf',
                    pointerTransparent: true,
                },
                h(Text, null, 'who reacted')
            )
        )
        expect(getComputedStyle(surface()).pointerEvents).toBe('none')
    })

    it('captures presses by default, so a menu keeps its own', () => {
        render(
            h(
                Popover,
                { anchor: { x: 10, y: 10 }, isOpen: true, testID: 'surf' },
                h(Text, null, 'a menu item')
            )
        )
        expect(getComputedStyle(surface()).pointerEvents).toBe('auto')
    })
})
