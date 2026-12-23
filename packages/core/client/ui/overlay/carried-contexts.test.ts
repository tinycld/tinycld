// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import type { Db } from '@tinycld/core/client/lib/data'
import { DbProvider, useDb } from '@tinycld/core/client/lib/data-context'
import { OverlayPortal, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { carryIntoOverlays } from '@tinycld/core/client/ui/overlay/carried-contexts'
import { createContext, createElement as h, type ReactNode, use } from 'react'
import { Platform, Text } from 'react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'

// A context of a package, as its layout provides it
const ShelfContext = createContext<string | null>(null)
carryIntoOverlays(ShelfContext)
const UncarriedContext = createContext<string | null>(null)

function ShelfName() {
    const shelf = use(ShelfContext)
    const other = use(UncarriedContext)
    return h(Text, { testID: 'shelf' }, `${shelf ?? 'none'}/${other ?? 'none'}`)
}

function UserName() {
    return h(Text, { testID: 'user' }, useDb()?.userId ?? 'none')
}

// The layer is declared inside the providers of a page. On native the host at the root of the app draws it, outside them.
const pageWith = (layer: ReactNode) =>
    h(
        ShelfContext,
        { value: 'east' },
        h(UncarriedContext, { value: 'kept' }, h(OverlayPortal, null, layer))
    )

const webOS = Platform.OS

afterEach(() => {
    cleanup()
    Platform.OS = webOS
})

describe('carryIntoOverlays', () => {
    it('provides a carried context inside a native layer, and only a carried one', () => {
        Platform.OS = 'ios'
        render(h(OverlayProvider, null, pageWith(h(ShelfName))))
        expect(screen.getByTestId('shelf').textContent).toBe('east/none')
    })

    it('leaves the web portal as it is, which keeps every context', () => {
        render(h(OverlayProvider, null, pageWith(h(ShelfName))))
        expect(screen.getByTestId('shelf').textContent).toBe('east/kept')
    })

    // A dialog of a page writes records, so on native it needs the data of the page
    it('carries the data of the signed-in user into a native layer', () => {
        Platform.OS = 'ios'
        const db = {
            userId: 'u1',
            queryClient: createQueryClient(),
            context: { connection: null, userId: 'u1', collection: vi.fn() },
        } as unknown as Db
        const page = h(DbProvider, { db }, h(OverlayPortal, null, h(UserName)))
        render(h(OverlayProvider, null, page))
        expect(screen.getByTestId('user').textContent).toBe('u1')
    })
})
