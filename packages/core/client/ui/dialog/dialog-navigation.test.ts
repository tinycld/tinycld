// @vitest-environment happy-dom
//
// On native, the page below stays mounted when another page opens above it. Its overlays are drawn in a host above all
// pages, so they would stay on the screen of the new page. The web has the same for an overlay of a layout.
import { FerrobaseError } from '@ferrobase/client'
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { IsFocusedContext } from '@react-navigation/native'
import { act, cleanup, render, screen } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { currentScopeId, resetScopes } from '@tinycld/core/client/lib/shortcuts/scopes'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { TextInput, useForm } from '@tinycld/core/client/ui/form'
import { Menu } from '@tinycld/core/client/ui/menu'
import {
    modalLayerCount,
    OverlayHost,
    OverlayProvider,
    useIsSheetHostInUse,
} from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Fragment, type ReactElement, type ReactNode, useEffect, useState } from 'react'
import { AccessibilityInfo, Platform, TextInput as RNTextInput, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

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
        setOS(os)
        // React Native Web does not have this function, which the error of a field calls on iOS
        Object.assign(AccessibilityInfo, { announceForAccessibilityWithOptions: () => {} })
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

    test('a confirm and a prompt can stay too', () => {
        const onClose = vi.fn()
        const props = { isOpen: true, onClose, closesOnNavigate: false }
        const confirm = h(ConfirmDialog, { ...props, title: 'Remove', onConfirm: () => {} })
        const prompt = h(PromptDialog, { ...props, title: 'Rename', onSubmit: () => {} })
        render(shell(h(Fragment, null, confirm, prompt)))
        goTo('/cogs/1')
        expect(onClose).not.toHaveBeenCalled()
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

    // Its owner gives another `presentation`. A turn of the phone does not change the form: see the tests of `auto` below
    test.each([
        [Dialog, 'dialog', 'sheet'],
        [Dialog, 'sheet', 'dialog'],
        [Popover, 'popover', 'sheet'],
        [Popover, 'sheet', 'popover'],
    ] as const)('%o stays hidden when it changes from a %s to a %s', async (kind, first, second) => {
        const owner = { turn: () => {}, refuse: () => {}, onClose: vi.fn() }
        const notices: ErrorNotice[] = []
        onTestFinished(onErrorNotice(notice => notices.push(notice)))
        function Owner() {
            const [presentation, setPresentation] = useState<typeof first | typeof second>(first)
            const { control, setError, getValues } = useForm({ defaultValues: { name: 'Cog' } })
            owner.turn = () => setPresentation(second)
            owner.refuse = () =>
                handleMutationErrorsWithForm({ setError, getValues, rootMessage: true })(refusal)
            const input = h(TextInput<{ name: string }>, { control, name: 'name' })
            const props = { isOpen: true, onClose: owner.onClose, children: input }
            if (kind === Dialog) return dialog(presentation as 'dialog' | 'sheet', props)
            return popover(presentation as 'popover' | 'sheet', props)
        }
        render(shell(h(Owner)))
        expect(isShown('name')).toBe(true)
        goTo('/gizmos')
        await vi.waitFor(() => expect(isShown('name')).toBe(false))

        act(() => owner.turn())
        expect(isShown('name')).toBe(false)
        expect(modalLayerCount()).toBe(0)
        goTo('/cogs')
        expect(isShown('name')).toBe(false)

        act(() => owner.refuse())
        if (kind === Dialog) expect(notices).toHaveLength(1)
    })

    describe.each([
        ['dialog', 1024, 390],
        ['sheet', 390, 1024],
    ])('a surface with the choice `auto` that opens as a %s', (_form, before, after) => {
        const resize = (width: number) => act(() => useWindowSizeStore.setState({ width }))
        beforeEach(() => {
            useWindowSizeStore.setState({ width: before })
            return () => useWindowSizeStore.setState({ width: 1024 })
        })

        /** The host of the sheets is there only on a phone, or while a surface is in it, as in the app. */
        function PhoneHost() {
            const isMobile = useWindowSizeStore(state => state.width < 768)
            const isInUse = useIsSheetHostInUse()
            return isMobile || isInUse ? h(OverlayHost, { name: 'sheet' }) : null
        }

        const AUTO = {
            dialog: (props: PanelProps) =>
                h(Dialog, { title: 'Cog', ...props, children: props.children }),
            popover: ({ onClose, ...props }: PanelProps) =>
                h(Popover, {
                    ...AT_POINT,
                    ...props,
                    onOpenChange: onClose,
                    children: props.children,
                }),
            sheet: (props: PanelProps) => h(Sheet, { ...props, children: props.children }),
        }

        test.each(
            Object.keys(AUTO) as (keyof typeof AUTO)[]
        )('a %s keeps its content when the window crosses the breakpoint', async kind => {
            const mounts = { count: 0 }
            function Content() {
                useEffect(() => {
                    mounts.count += 1
                }, [])
                return body
            }
            const owner = { setOpen: (_isOpen: boolean) => {} }
            function Owner() {
                const [isOpen, setIsOpen] = useState(true)
                owner.setOpen = setIsOpen
                return AUTO[kind]({ isOpen, onClose: () => {}, children: h(Content) })
            }
            render(shell(h(Fragment, null, h(PhoneHost), h(Owner))))
            expect(isShown('body')).toBe(true)
            const atStart = mounts.count
            resize(after)
            expect(isShown('body')).toBe(true)
            resize(before)
            expect(isShown('body')).toBe(true)
            expect(mounts.count).toBe(atStart)

            // The next open takes the form of the width of that time
            act(() => owner.setOpen(false))
            await vi.waitFor(() => expect(screen.queryByTestId('body')).toBeNull())
            resize(after)
            act(() => owner.setOpen(true))
            expect(isShown('body')).toBe(true)
            const isHandleShown = screen.queryByTestId('sheet-handle') !== null
            expect(isHandleShown).toBe(kind === 'sheet' || after === 390)
        })
    })

    describe.each(['dialog', 'sheet'] as const)('a %s with a draft', name => {
        function renderDraft() {
            const owner = { onClose: vi.fn(), setKept: (_isKept: boolean) => {} }
            function Owner() {
                const [isOpen, setIsOpen] = useState(true)
                const [keepsDraft, setKeepsDraft] = useState(true)
                owner.setKept = setKeepsDraft
                const onClose = () => {
                    owner.onClose()
                    setIsOpen(false)
                }
                const presentation = name
                const props = { isOpen, onClose, keepsDraft, title: 'Cog', presentation }
                return h(Dialog, { ...props, children: h(RNTextInput, { testID: 'field' }) })
            }
            render(shell(h(Owner)))
            expect(isShown('field')).toBe(true)
            return owner
        }

        test('hides on another page, and is there again on the way back', async () => {
            const owner = renderDraft()
            const field = screen.getByTestId('field')
            goTo('/gizmos')
            await vi.waitFor(() => expect(isShown('field')).toBe(false))
            expect(modalLayerCount()).toBe(0)
            goTo('/cogs')
            await vi.waitFor(() => expect(isShown('field')).toBe(true))
            // The same node, with the typed text
            expect(screen.getByTestId('field')).toBe(field)
            expect(modalLayerCount()).toBe(1)
            expect(owner.onClose).not.toHaveBeenCalled()
        })

        test('closes when its draft is not kept any more', async () => {
            const owner = renderDraft()
            goTo('/gizmos')
            act(() => owner.setKept(false))
            await vi.waitFor(() => expect(screen.queryByTestId('field')).toBeNull())
            expect(owner.onClose).toHaveBeenCalledOnce()
        })
    })

    // Another host would mount the content again, and the typed text would go away
    test.each([
        ['closes', true],
        ['opens', false],
    ])('a sheet with a draft keeps its content when a dialog %s while it is hidden', async (_change, isAtOpen) => {
        const mounts = { count: 0 }
        function Content() {
            useEffect(() => {
                mounts.count += 1
            }, [])
            return h(RNTextInput, { testID: 'field' })
        }
        const owner = { setDialog: (_isOpen: boolean) => {}, openSheet: () => {} }
        function Owner() {
            const [isDialogOpen, setIsDialogOpen] = useState(isAtOpen)
            const [isOpen, setIsOpen] = useState(false)
            owner.setDialog = setIsDialogOpen
            owner.openSheet = () => setIsOpen(true)
            const other = { isOpen: isDialogOpen, onClose: () => {}, closesOnNavigate: false }
            const draft = { isOpen, onClose: () => {}, keepsDraft: true, title: 'Cog' }
            return h(
                Fragment,
                null,
                PANELS.dialog({ ...other, children: body }),
                h(Dialog, { ...draft, presentation: 'sheet', children: h(Content) })
            )
        }
        render(shell(h(Owner), { hasSheetHost: true }))
        act(() => owner.openSheet())
        const field = screen.getByTestId('field')
        expect(mounts.count).toBe(1)

        goTo('/gizmos')
        await vi.waitFor(() => expect(isShown('field')).toBe(false))
        act(() => owner.setDialog(!isAtOpen))
        goTo('/cogs')
        await vi.waitFor(() => expect(isShown('field')).toBe(true))
        expect(screen.getByTestId('field')).toBe(field)
        expect(mounts.count).toBe(1)
    })

    /** `null` is a place outside of all pages, as the root layout. */
    const onPage = (isFocused: boolean | null, children: ReactNode) =>
        h(IsFocusedContext.Provider, { value: isFocused ?? undefined }, children)

    test.each(ALL)('a %s that a left page opens closes at once, and never shows', name => {
        const owner = { open: () => {}, onClose: vi.fn() }
        function Owner() {
            const [isOpen, setIsOpen] = useState(false)
            owner.open = () => setIsOpen(true)
            const close = () => {
                owner.onClose()
                setIsOpen(false)
            }
            return PANELS[name]({ isOpen, onClose: close, children: body })
        }
        const element = h(Owner)
        const { rerender } = render(shell(onPage(false, element)))
        const shown: boolean[] = []
        const observer = new MutationObserver(() => shown.push(isShown('body')))
        observer.observe(document.body, { childList: true, subtree: true, attributes: true })
        onTestFinished(() => observer.disconnect())

        act(() => owner.open())
        expect(owner.onClose).toHaveBeenCalledOnce()
        rerender(shell(onPage(true, element)))
        expect(isShown('body')).toBe(false)
        expect(shown).not.toContain(true)

        act(() => owner.open())
        expect(isShown('body')).toBe(true)
    })

    test.each(ALL)('a busy %s that a left page opens stays hidden on the way back', name => {
        const panel = PANELS[name]({ isOpen: true, onClose: () => {}, children: body })
        const { rerender } = render(shell(onPage(false, panel)))
        expect(isShown('body')).toBe(false)
        rerender(shell(onPage(true, panel)))
        expect(isShown('body')).toBe(false)
    })

    test.each(ALL)('a %s outside of all pages opens', name => {
        const panel = PANELS[name]({ isOpen: true, onClose: () => {}, children: body })
        render(shell(onPage(null, panel)))
        expect(isShown('body')).toBe(true)
    })

    test.each(ALL)('a %s that its route owns opens on a page below another one', name => {
        const props = { isOpen: true, onClose: () => {}, closesOnNavigate: false, children: body }
        render(shell(onPage(false, PANELS[name](props))))
        expect(isShown('body')).toBe(true)
    })

    test.each(
        WITH_FORMS
    )('a dialog with `closesOnNavigate` false in a %s hides with it, and is not asked', async name => {
        const onClose = vi.fn()
        const inner = h(
            Dialog,
            { isOpen: true, onClose, closesOnNavigate: false, title: 'Inner' },
            h(Text, { testID: 'inner' }, 'inner')
        )
        render(shell(PANELS[name]({ isOpen: true, onClose: () => {}, children: inner })))
        expect(isShown('inner')).toBe(true)
        goTo('/gizmos')
        await vi.waitFor(() => expect(isShown('inner')).toBe(false))
        expect(onClose).not.toHaveBeenCalled()
    })

    test.each(ALL)('a %s whose refusal renders its owner each time does not hang', name => {
        // React says it too, in a development build
        const printed = vi.spyOn(console, 'error').mockImplementation(() => {})
        const logged = vi.spyOn(log, 'warn').mockImplementation(() => {})
        vi.useFakeTimers()
        onTestFinished(() => {
            vi.useRealTimers()
            printed.mockRestore()
            logged.mockRestore()
        })
        const asked = { count: 0 }
        function Owner() {
            const [, setRefusals] = useState(0)
            const refuse = () => {
                asked.count += 1
                // The test itself must end when the panel does not stop
                if (asked.count < 1000) setRefusals(asked.count)
            }
            return PANELS[name]({ isOpen: true, onClose: refuse, children: body })
        }
        render(shell(h(Owner)))
        goTo('/gizmos')
        expect(asked.count).toBe(1)
        // Then it asks after a pause that grows to 1.6 s, and says one time why
        const seconds = 60
        for (let ms = 0; ms < seconds * 1000; ms += 100) act(() => vi.advanceTimersByTime(100))
        expect(asked.count).toBeGreaterThan(5)
        expect(asked.count).toBeLessThanOrEqual(5 + Math.ceil(seconds / 1.6))
        expect(logged).toHaveBeenCalledOnce()
        expect(logged.mock.calls[0]?.[0]).toBe('core.overlay.navigate')
    })

    test.each(ALL)('a busy %s whose owner renders many times closes after the end', name => {
        vi.useFakeTimers()
        const logged = vi.spyOn(log, 'warn').mockImplementation(() => {})
        onTestFinished(() => {
            vi.useRealTimers()
            logged.mockRestore()
        })
        const owner = { progress: (_percent: number) => {}, isSaving: true, closes: 0 }
        const refuseWhileSaving = () => {
            if (!owner.isSaving) owner.closes += 1
        }
        function Owner() {
            const [, setPercent] = useState(0)
            owner.progress = setPercent
            return PANELS[name]({ isOpen: true, onClose: refuseWhileSaving, children: body })
        }
        render(shell(h(Owner)))
        goTo('/gizmos')
        for (let percent = 1; percent <= 50; percent++) act(() => owner.progress(percent))
        expect(owner.closes).toBe(0)

        owner.isSaving = false
        act(() => owner.progress(100))
        act(() => vi.advanceTimersByTime(1000))
        expect(owner.closes).toBeGreaterThan(0)
        // It is no defect of the owner
        expect(logged).not.toHaveBeenCalled()
    })

    test.each([
        ['dialog', 1024],
        ['sheet', 390],
    ])('a prompt as a %s gives its late error as a message', (_presentation, width) => {
        useWindowSizeStore.setState({ width })
        onTestFinished(() => useWindowSizeStore.setState({ width: 1024 }))
        const owner = { fail: (_message: string | null) => {} }
        const notices: ErrorNotice[] = []
        onTestFinished(onErrorNotice(notice => notices.push(notice)))
        function Owner() {
            const [errorMessage, setErrorMessage] = useState<string | null>(null)
            owner.fail = setErrorMessage
            const props = { isOpen: true, onClose: () => {}, onSubmit: () => {} }
            return h(PromptDialog, { ...props, title: 'Rename', errorMessage })
        }
        render(shell(h(Owner)))
        act(() => owner.fail('This name is taken'))
        expect(screen.queryByText('This name is taken')).not.toBeNull()
        goTo('/gizmos')
        // The user saw this one
        expect(notices).toEqual([])

        act(() => owner.fail(null))
        act(() => owner.fail('This name is taken'))
        expect(notices).toEqual([
            {
                title: 'Something went wrong in the form you left',
                body: 'Rename: This name is taken',
                operation: 'core.prompt',
            },
        ])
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
