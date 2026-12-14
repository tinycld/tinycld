// @vitest-environment happy-dom

import { OverlayProvider as PortalHost } from '@gluestack-ui/core/overlay/creator'
import { cleanup, render } from '@testing-library/react'
import {
    type EditorMount,
    EditorMountProvider,
    useEditorMountOptional,
} from '@tinycld/core/lib/editor/editor-mount'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/ui/drawer'
import { OverlayProvider } from '@tinycld/core/ui/overlay'
import { Text } from 'react-native'
import { afterEach, describe, expect, it } from 'vitest'

// Gluestack's portal renders an overlay drawer's content at its host, outside the
// screen's providers, on every platform. A comments drawer's mention search reads the
// editor mount (canMention), so a registered context must reach the content.
function MountName() {
    return <Text testID="mount">{useEditorMountOptional()?.itemName ?? 'none'}</Text>
}

describe('Drawer and carried contexts', () => {
    afterEach(cleanup)

    it('provides a carried context inside an overlay drawer', () => {
        const mount = { itemName: 'Budget' } as EditorMount
        const { container } = render(
            <OverlayProvider>
                <PortalHost>
                    <EditorMountProvider value={mount}>
                        <Drawer isOpen onClose={() => {}} anchor="right">
                            <DrawerContent>
                                <DrawerBody>
                                    <MountName />
                                </DrawerBody>
                            </DrawerContent>
                        </Drawer>
                    </EditorMountProvider>
                </PortalHost>
            </OverlayProvider>
        )
        expect(container.querySelector('[testid="mount"]')?.textContent).toBe('Budget')
    })
})
