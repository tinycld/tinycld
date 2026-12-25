// @vitest-environment happy-dom
//
// One answer can close a question and the layer below it, and one press can close a layer and open the next one. The
// real surfaces, because a Sheet stays on the page while it slides out, and a Dialog and a Drawer do not.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, render } from '@testing-library/react'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import type { ReactElement, ReactNode } from 'react'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

afterEach(() => {
    cleanup()
    resetLayers()
})

interface SurfaceProps {
    isOpen: boolean
    onRestoreFocus?: () => void
    children?: ReactNode
}

const onClose = () => {}
const dialog = ({ children, ...props }: SurfaceProps) =>
    h(Dialog, { ...props, onClose, title: 'Dialog', presentation: 'dialog' }, children)
const sheet = ({ children, ...props }: SurfaceProps) =>
    h(Sheet, { ...props, onClose, title: 'Sheet' }, children)
const drawer = ({ children, ...props }: SurfaceProps) =>
    h(Drawer, { ...props, onClose }, h(DrawerContent, null, h(DrawerBody, null, children)))
const LOWER: Record<string, (props: SurfaceProps) => ReactElement> = { sheet, dialog, drawer }
const QUESTION: Record<string, (props: SurfaceProps) => ReactElement> = { sheet, dialog }

const button = (id: string) => h('button', { id, key: id, type: 'button' }, id)
const focus = (id: string) => document.getElementById(id)?.focus()
const focused = () => document.activeElement?.id
const page = (...children: ReactNode[]) =>
    h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, h(DrawerHost, null, h(View, null, ...children)))
    )

/** The focus moves in the frame after a close, and the surface of a drawer mounts some commits after its open. */
async function settle() {
    for (let frame = 0; frame < 3; frame += 1) {
        await act(() => new Promise<void>(done => requestAnimationFrame(() => done())))
    }
}

const CASES = Object.keys(LOWER).flatMap(lower =>
    Object.keys(QUESTION).flatMap(question =>
        ['in it', 'beside it'].map(place => [lower, question, place] as const)
    )
)

describe.each(CASES)('a %s below a question as a %s %s', (lowerName, questionName, place) => {
    /** Opens the two layers, and closes both, by default in one commit. */
    async function closeBoth(options: CloseOptions) {
        const { isOpenerGone = false, isFocusLost = false, onRestoreFocus, order } = options
        const root = (
            isLowerOpen: boolean,
            isQuestionOpen: boolean,
            hasOpener = true,
            hasContent = true
        ) => {
            const question = h(
                View,
                { key: 'question' },
                QUESTION[questionName]({ isOpen: isQuestionOpen, children: button('discard') })
            )
            const field = h('input', { id: 'field', key: 'field' })
            const content = h(View, null, field, place === 'in it' ? question : null)
            const lower = LOWER[lowerName]({
                isOpen: isLowerOpen,
                onRestoreFocus,
                children: hasContent ? content : null,
            })
            return page(
                hasOpener ? button('opener') : null,
                button('other'),
                h(View, { key: 'lower' }, lower),
                place === 'in it' ? null : question
            )
        }
        const { rerender } = render(root(false, false))
        focus('opener')
        rerender(root(true, false))
        await settle()
        focus('field')
        rerender(root(true, true))
        await settle()
        focus('discard')
        expect(focused()).toBe('discard')
        if (isFocusLost) document.getElementById('discard')?.blur()
        if (order) rerender(root(false, true, !isOpenerGone))
        if (order === 'some frames later') await settle()
        rerender(root(false, false, !isOpenerGone, order === undefined))
        await settle()
    }
    interface CloseOptions {
        isOpenerGone?: boolean
        /** The browser takes the focus from a button that goes off while its action works. */
        isFocusLost?: boolean
        onRestoreFocus?: () => void
        /** The lower one closes first, and its content goes with the question this much later. */
        order?: 'one commit later' | 'some frames later'
    }

    // A drawer whose content reads a record that goes: the drawer closes, and the content is there until the next commit
    describe.each([
        'one commit later',
        'some frames later',
    ] as const)('when its content goes %s', order => {
        it('gives the focus to the opener of the lower one', async () => {
            await closeBoth({ order })
            expect(focused()).toBe('opener')
        })

        it('leaves the focus to the owner of the lower one', async () => {
            const onRestoreFocus = vi.fn(() => focus('other'))
            await closeBoth({ order, onRestoreFocus })
            expect(onRestoreFocus).toHaveBeenCalledOnce()
            expect(focused()).toBe('other')
        })

        // Until the question goes, the page is inert, and an inert element takes no focus
        it('asks the owner only when the page can take the focus', async () => {
            const wasInert: boolean[] = []
            const onRestoreFocus = () => {
                const isInert = document.getElementById('other')?.closest('[inert]') != null
                wasInert.push(isInert)
            }
            await closeBoth({ order, onRestoreFocus, isFocusLost: true })
            expect(wasInert).toEqual([false])
        })
    })

    it('gives the focus to the opener of the lower one', async () => {
        await closeBoth({})
        expect(focused()).toBe('opener')
    })

    it.each([
        ['the opener is there', false],
        ['the opener is gone', true],
    ])('leaves the focus to the owner of the lower one when %s', async (_, isOpenerGone) => {
        const onRestoreFocus = vi.fn(() => focus('other'))
        await closeBoth({ isOpenerGone, onRestoreFocus })
        expect(onRestoreFocus).toHaveBeenCalledOnce()
        expect(focused()).toBe('other')
    })

    it('asks the owner one time, also when it moves no focus', async () => {
        const onRestoreFocus = vi.fn()
        await closeBoth({ onRestoreFocus })
        expect(onRestoreFocus).toHaveBeenCalledOnce()
    })
})

// A drawer, a question in it, and the question for the password above that one
describe.each(
    CASES.filter(([, , place]) => place === 'beside it')
)('a %s below two questions, each a %s', (lowerName, questionName) => {
    type Name = 'lower' | 'middle' | 'top'

    it.each([
        ['the lowest first', [['middle', 'top'], ['top']]],
        ['the middle one first', [['lower', 'top'], ['top']]],
        ['in one commit', [['top']]],
    ] as [
        string,
        Name[][],
    ][])('asks the owner of the lowest one after the close of the top one, %s', async (_, steps) => {
        const wasInert: boolean[] = []
        const onRestoreFocus = () => {
            const isInert = document.getElementById('other')?.closest('[inert]') != null
            wasInert.push(isInert)
            focus('other')
        }
        const question = QUESTION[questionName]
        const root = (...open: Name[]) =>
            page(
                button('opener'),
                button('other'),
                h(
                    View,
                    { key: 'lower' },
                    LOWER[lowerName]({
                        isOpen: open.includes('lower'),
                        onRestoreFocus,
                        children: button('delete'),
                    })
                ),
                h(
                    View,
                    { key: 'middle' },
                    question({ isOpen: open.includes('middle'), children: button('yes') })
                ),
                h(
                    View,
                    { key: 'top' },
                    question({ isOpen: open.includes('top'), children: button('confirm') })
                )
            )
        const { rerender } = render(root())
        const show = async (...open: Name[]) => {
            rerender(root(...open))
            await settle()
        }
        focus('opener')
        await show('lower')
        focus('delete')
        await show('lower', 'middle')
        focus('yes')
        await show('lower', 'middle', 'top')
        focus('confirm')
        expect(focused()).toBe('confirm')
        document.getElementById('confirm')?.blur()
        for (const open of steps) await show(...open)
        expect(wasInert).toEqual([])
        await show()
        expect(wasInert).toEqual([false])
        expect(focused()).toBe('other')
    })
})

// The sheet slides out with its backdrop, and the backdrop is gone when the dialog closes
it('a press on a backdrop that closes a sheet and opens a dialog keeps the opener', async () => {
    const root = (open: 'sheet' | 'dialog' | null) =>
        page(
            button('opener'),
            h(View, { key: 'sheet' }, sheet({ isOpen: open === 'sheet', children: 'first' })),
            h(View, { key: 'dialog' }, dialog({ isOpen: open === 'dialog', children: 'second' }))
        )
    const { rerender } = render(root(null))
    focus('opener')
    rerender(root('sheet'))
    await settle()
    const backdrop = document.querySelector<HTMLElement>('[data-overlay-backdrop]')
    backdrop?.focus()
    expect(document.activeElement).toBe(backdrop)
    rerender(root('dialog'))
    await vi.waitFor(() => expect(backdrop?.isConnected).toBe(false))
    rerender(root(null))
    await settle()
    expect(focused()).toBe('opener')
})
