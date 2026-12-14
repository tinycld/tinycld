// @vitest-environment happy-dom

import { render } from '@testing-library/react'
import {
    type EditorMount,
    EditorMountProvider,
    useEditorMountOptional,
} from '@tinycld/core/lib/editor/editor-mount'
import { OverlayPortal, OverlayProvider } from '@tinycld/core/ui/overlay'
import { carryIntoOverlays } from '@tinycld/core/ui/overlay/carried-contexts'
import { createContext, use } from 'react'
import { Platform, Text } from 'react-native'
import { afterEach, describe, expect, it } from 'vitest'

// A package's own context, as a feature's provider would declare it.
const ShelfContext = createContext<string | null>(null)
carryIntoOverlays(ShelfContext)
const UncarriedContext = createContext<string | null>(null)

function ShelfName() {
    const shelf = use(ShelfContext)
    const other = use(UncarriedContext)
    return <Text testID="shelf">{`${shelf ?? 'none'}/${other ?? 'none'}`}</Text>
}

// The provider sits inside OverlayProvider, as a screen's does, so on native the root
// host (OverlayProvider's last child) is outside it.
function Screen() {
    return (
        <OverlayProvider>
            <ShelfContext value="east">
                <UncarriedContext value="kept">
                    <OverlayPortal>
                        <ShelfName />
                    </OverlayPortal>
                </UncarriedContext>
            </ShelfContext>
        </OverlayProvider>
    )
}

function MountName() {
    return <Text testID="mount">{useEditorMountOptional()?.itemName ?? 'none'}</Text>
}

function shelfText(container: HTMLElement) {
    return container.querySelector('[testid="shelf"]')?.textContent
}

const webOS = Platform.OS

afterEach(() => {
    Platform.OS = webOS
})

describe('carryIntoOverlays', () => {
    it('provides a carried context inside a native layer, and only a carried one', () => {
        Platform.OS = 'ios'
        const { container } = render(<Screen />)
        expect(shelfText(container)).toBe('east/none')
    })

    // Core registers the editor mount, which text's native suggestion sheet reads.
    it('carries the editor mount into a native layer', () => {
        Platform.OS = 'ios'
        const mount = { itemName: 'Plan' } as EditorMount
        const { container } = render(
            <OverlayProvider>
                <EditorMountProvider value={mount}>
                    <OverlayPortal>
                        <MountName />
                    </OverlayPortal>
                </EditorMountProvider>
            </OverlayProvider>
        )
        expect(container.querySelector('[testid="mount"]')?.textContent).toBe('Plan')
    })

    it('leaves the web portal as it is, which keeps every context', () => {
        const { container } = render(<Screen />)
        expect(shelfText(container)).toBe('east/kept')
    })
})
