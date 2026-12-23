// @vitest-environment happy-dom
//
// On native, the page below stays mounted when another page opens above it. Its overlays are drawn in a host above all
// pages, so they would stay on the screen of the new page. The web has the same for an overlay of a layout.
import { FerrobaseError } from '@ferrobase/client'
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, render, screen } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { currentScopeId, resetScopes } from '@tinycld/core/client/lib/shortcuts/scopes'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { TextInput, useForm } from '@tinycld/core/client/ui/form'
import { Menu } from '@tinycld/core/client/ui/menu'
import { modalLayerCount, OverlayHost, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Fragment, type ReactElement, type ReactNode, useState } from 'react'
import { Platform, TextInput as RNTextInput, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const page = vi.hoisted(() => {
    const listeners = new Set<() => void>()
    return {
        pathname: '/cogs',
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        open: (pathname: string) => {
            page.pathname = pathname
            for (const listener of [...listeners]) listener()
        },
    }
})
// Each reader renders by itself at a navigation, as in the app
vi.mock('@tinycld/core/client/lib/use-url', async () => {
    const { useSyncExternalStore } = await import('react')
    const urlOf = (pathname: string) => ({ pathname, params: {}, href: pathname })
    const readCommitted = () => urlOf(page.pathname)
    return {
        useUrl: () => urlOf(useSyncExternalStore(page.subscribe, () => page.pathname)),
        useReadCommittedUrl: () => readCommitted,
    }
})
// The page keeps the focus here, so only the overlay itself can take its scope away
vi.mock('one', async () => ({
    ...(await import('../../../../../tests/focus-effect')),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

const goTo = (pathname: string) => act(() => page.open(pathname))

const webOS = Platform.OS

afterEach(() => {
    cleanup()
    resetLayers()
    resetScopes()
    page.pathname = '/cogs'
    Platform.OS = webOS
})

function shell(children: ReactNode, { hasSheetHost = false } = {}) {
    const sheetHost = hasSheetHost ? h(OverlayHost, { name: 'sheet', key: 'host' }) : null
    return h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, sheetHost, h(DrawerHost, { key: 'app' }, children))
    )
}

function isShown(testID: string) {
    const element = screen.queryByTestId(testID)
    if (!element) return false
    for (let at: Element | null = element; at; at = at.parentElement) {
        if (getComputedStyle(at).display === 'none') return false
    }
    return true
}

interface PanelProps {
    isOpen: boolean
    onClose: () => void
    closesOnNavigate?: boolean
    children?: ReactNode
}

const AT_POINT = { anchor: { x: 1, y: 1 } }
const popover = (presentation: 'popover' | 'sheet', { onClose, children, ...props }: PanelProps) =>
    h(Popover, { ...AT_POINT, presentation, onOpenChange: onClose, ...props }, children)
const dialog = (presentation: 'dialog' | 'sheet', { children, ...props }: PanelProps) =>
    h(Dialog, { title: 'Cog', presentation, ...props }, children)

const PANELS = {
    dialog: props => dialog('dialog', props),
    'dialog as a sheet': props => dialog('sheet', props),
    sheet: ({ children, ...props }) => h(Sheet, props, children),
    drawer: ({ children, ...props }) =>
        h(Drawer, props, h(DrawerContent, null, h(DrawerBody, null, children))),
    popover: props => popover('popover', props),
    'popover as a sheet': props => popover('sheet', props),
    menu: ({ onClose, children, ...props }) =>
        h(
            Menu,
            { ...AT_POINT, presentation: 'popover', onOpenChange: onClose, ...props },
            children
        ),
} satisfies Record<string, (props: PanelProps) => ReactElement>

type PanelName = keyof typeof PANELS
const ALL = Object.keys(PANELS) as PanelName[]
const WITH_FORMS: PanelName[] = ['dialog', 'dialog as a sheet', 'sheet', 'drawer']

const body = h(Text, { testID: 'body' }, 'body')

const refusal = new FerrobaseError('rejected', 'This name is taken', undefined, {
    reason: 'taken',
    field: 'name',
})

describe.each(['ios', 'web'] as const)('on %s', os => {
    beforeEach(() => {
        Platform.OS = os
        // React Native Web has this function only with its older name
        const state = RNTextInput.State as unknown as Record<string, () => unknown>
        state.currentlyFocusedInput = () => state.currentlyFocusedField()
    })

    test.each(ALL)('a %s asks its owner to close one time when another page opens', name => {
        const onClose = vi.fn()
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            const close = () => {
                onClose()
                setIsOpen(false)
            }
            return PANELS[name]({ isOpen, onClose: close, children: body })
        }
        render(shell(h(Owner)))
        expect(isShown('body')).toBe(true)
        expect(onClose).not.toHaveBeenCalled()

        goTo('/gizmos')
        expect(onClose).toHaveBeenCalledOnce()
    })

    test.each(ALL)('a %s that its route owns stays', name => {
        const onClose = vi.fn()
        const props = { isOpen: true, onClose, closesOnNavigate: false, children: body }
        render(shell(PANELS[name](props)))
        goTo('/cogs/1')
        expect(onClose).not.toHaveBeenCalled()
        expect(isShown('body')).toBe(true)
    })

    test.each(ALL)('a %s that the path itself closes does not ask', name => {
        const onClose = vi.fn()
        function Owner() {
            const { pathname } = useUrl()
            return PANELS[name]({ isOpen: pathname === '/cogs/1', onClose, children: body })
        }
        page.pathname = '/cogs/1'
        render(shell(h(Owner)))
        expect(isShown('body')).toBe(true)

        goTo('/cogs')
        expect(onClose).not.toHaveBeenCalled()
    })

    test('a sheet closes also when its host goes away with the page', () => {
        const onClose = vi.fn()
        const sheet = h(Sheet, { isOpen: true, onClose }, body)
        const { rerender } = render(shell(sheet, { hasSheetHost: true }))
        act(() => {
            page.open('/gizmos')
            rerender(shell(sheet))
        })
        expect(onClose).toHaveBeenCalled()
    })

    /** Its form is above the panel, and it does not close while it saves, as the forms of the app. */
    function renderBusyOwner(name: PanelName) {
        const owner = { open: () => {}, refuse: () => {}, succeed: () => {} }
        const notices: ErrorNotice[] = []
        onTestFinished(onErrorNotice(notice => notices.push(notice)))
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            const [isSaving, setIsSaving] = useState(true)
            const { control, setError, getValues } = useForm({ defaultValues: { name: 'Cog' } })
            owner.open = () => setIsOpen(true)
            owner.refuse = () => {
                handleMutationErrorsWithForm({ setError, getValues, rootMessage: true })(refusal)
                setIsSaving(false)
            }
            owner.succeed = () => {
                setIsSaving(false)
                setIsOpen(false)
            }
            const onClose = () => {
                if (!isSaving) setIsOpen(false)
            }
            const input = h(TextInput<{ name: string }>, { control, name: 'name' })
            return PANELS[name]({ isOpen, onClose, children: input })
        }
        render(shell(h(Owner)))
        expect(isShown('name')).toBe(true)
        return { owner, notices }
    }

    test.each(
        WITH_FORMS
    )('a %s that saves hides, and its late refusal is a message', async name => {
        const { owner, notices } = renderBusyOwner(name)
        goTo('/gizmos')
        await vi.waitFor(() => {
            expect(isShown('name')).toBe(false)
            // An effect, so it comes after the change of the DOM
            expect(currentScopeId('modal')).toBeNull()
        })
        // Hidden, and not gone: the end of the save can need what is in it
        expect(screen.queryByTestId('name')).not.toBeNull()
        expect(modalLayerCount()).toBe(0)

        goTo('/cogs')
        expect(isShown('name')).toBe(false)

        act(() => owner.refuse())
        expect(notices.map(notice => notice.body)).toEqual(['Name: This name is taken'])
        await vi.waitFor(() => expect(screen.queryByTestId('name')).toBeNull())

        // The next open is a new one
        act(() => owner.open())
        expect(isShown('name')).toBe(true)
        act(() => owner.refuse())
        expect(notices).toHaveLength(1)
        expect(screen.queryByText('This name is taken')).not.toBeNull()
    })

    test.each(WITH_FORMS)('a %s that saves closes with its late success', async name => {
        const { owner, notices } = renderBusyOwner(name)
        goTo('/gizmos')
        act(() => owner.succeed())
        await vi.waitFor(() => expect(screen.queryByTestId('name')).toBeNull())
        expect(notices).toEqual([])
    })

    /** The outer panel waits for the answer to the dialog in it, as a form that asks for the password. */
    function renderNested(name: PanelName, isAskedAtStart: boolean) {
        const owner = { ask: () => {}, closes: 0 }
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            const [isAsking, setIsAsking] = useState(isAskedAtStart)
            const [isSaving, setIsSaving] = useState(true)
            owner.ask = () => setIsAsking(true)
            const answer = () => {
                setIsAsking(false)
                setIsSaving(false)
            }
            const onClose = () => {
                if (isSaving) return
                owner.closes += 1
                setIsOpen(false)
            }
            const inner = h(
                Dialog,
                { isOpen: isAsking, onClose: answer, title: 'Inner' },
                h(Text, { testID: 'inner' }, 'inner')
            )
            const outer = h(Text, { testID: 'outer' }, 'outer')
            return PANELS[name]({ isOpen, onClose, children: h(Fragment, null, outer, inner) })
        }
        render(shell(h(Owner)))
        expect(isShown('outer')).toBe(true)
        return owner
    }

    test.each(WITH_FORMS)('a dialog in a %s closes, and then the busy one below it', async name => {
        const owner = renderNested(name, true)
        expect(isShown('inner')).toBe(true)
        goTo('/gizmos')
        await vi.waitFor(() => expect(screen.queryByTestId('outer')).toBeNull())
        expect(screen.queryByTestId('inner')).toBeNull()
        expect(owner.closes).toBe(1)
    })

    test.each(
        WITH_FORMS
    )('a dialog that opens in a %s after the user left does not show', async name => {
        const owner = renderNested(name, false)
        goTo('/gizmos')
        await vi.waitFor(() => expect(isShown('outer')).toBe(false))
        const shown: boolean[] = []
        const observer = new MutationObserver(() => shown.push(isShown('inner')))
        observer.observe(document.body, { childList: true, subtree: true, attributes: true })
        onTestFinished(() => observer.disconnect())
        act(() => owner.ask())
        await vi.waitFor(() => expect(screen.queryByTestId('outer')).toBeNull())
        expect(shown).not.toContain(true)
        expect(owner.closes).toBe(1)
    })
})
