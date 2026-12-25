// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { log } from '@tinycld/core/client/lib/logger'
import { useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import { StrictMode, useLayoutEffect } from 'react'
import { Platform } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setOS } from '../../../../../tests/native-os'

type Options = Parameters<typeof useLayerFocus>[0]

const originalOS = Platform.OS
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
const byId = (id: string) => document.getElementById(id) as HTMLElement

beforeEach(() => {
    document.body.innerHTML = '<button id="opener">Opener</button><input id="elsewhere" />'
    byId('opener').focus()
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    Platform.OS = originalOS
    document.body.innerHTML = ''
})

/** The node of a layer with one button, as the host of a layer puts it on the page. */
function mountSurface(style = ''): HTMLElement {
    const surface = document.createElement('div')
    surface.setAttribute('style', style)
    surface.innerHTML = '<button id="row">Row</button>'
    document.body.append(surface)
    return surface
}

/** A layer on the page. `close` takes the surface away before the effects run, as React does. */
function openLayer(options: Partial<Options> = {}, style = '') {
    const container = mountSurface(style)
    const open: Options = { isActive: true, container, ...options }
    const { rerender, unmount } = renderHook((props: Options) => useLayerFocus(props), {
        initialProps: open,
    })
    const close = (changed: Partial<Options> = {}) => {
        container.remove()
        rerender({ ...open, ...changed, isActive: false })
    }
    const change = (changed: Partial<Options>) => rerender({ ...open, ...changed })
    return { container, close, change, unmount }
}

describe('the focus on open', () => {
    it('moves at once into a surface that shows', () => {
        openLayer()
        expect(document.activeElement).toBe(byId('row'))
    })

    // Reanimated keeps a surface hidden until its enter animation starts, and the browser gives a hidden element no focus
    it('waits for the enter animation of a hidden surface', () => {
        const { container } = openLayer({}, 'visibility: hidden')
        expect(document.activeElement).toBe(byId('opener'))

        container.dispatchEvent(new Event('animationstart'))
        expect(document.activeElement).toBe(byId('row'))
    })

    it('does not take the animation of a child for its own', () => {
        const { container } = openLayer({}, 'visibility: hidden')
        byId('row').dispatchEvent(new Event('animationstart', { bubbles: true }))
        expect(document.activeElement).toBe(byId('opener'))

        container.dispatchEvent(new Event('animationstart'))
        expect(document.activeElement).toBe(byId('row'))
    })

    it('moves only one time, so a later animation takes no focus', () => {
        const { container } = openLayer({}, 'visibility: hidden')
        container.dispatchEvent(new Event('animationstart'))
        byId('elsewhere').focus()
        container.dispatchEvent(new Event('animationstart'))
        expect(document.activeElement).toBe(byId('elsewhere'))
    })

    it('does not move when the layer closes before the animation starts', () => {
        const { container, unmount } = openLayer({}, 'visibility: hidden')
        unmount()
        container.dispatchEvent(new Event('animationstart'))
        expect(document.activeElement).toBe(byId('opener'))
    })
})

describe('Tab', () => {
    /** A layer with two buttons, and the focus on `focused`. The result is true when the browser moves the focus itself. */
    function pressTab(focused: 'surface' | 'row' | 'last', shiftKey: boolean) {
        const { container } = openLayer()
        container.id = 'surface'
        container.tabIndex = -1
        container.insertAdjacentHTML('beforeend', '<button id="last">Last</button>')
        byId(focused).focus()
        const press = { key: 'Tab', shiftKey, bubbles: true, cancelable: true }
        return byId(focused).dispatchEvent(new KeyboardEvent('keydown', press))
    }

    it('at the last element goes to the first', () => {
        expect(pressTab('last', false)).toBe(false)
        expect(document.activeElement).toBe(byId('row'))
    })

    it('with Shift at the first element goes to the last', () => {
        expect(pressTab('row', true)).toBe(false)
        expect(document.activeElement).toBe(byId('last'))
    })

    // A click on plain text in the layer gives the focus to the surface
    it('with Shift on the surface goes to the last', () => {
        expect(pressTab('surface', true)).toBe(false)
        expect(document.activeElement).toBe(byId('last'))
    })

    it('stays with the browser everywhere else', () => {
        expect(pressTab('row', false)).toBe(true)
    })
})

describe('the focus on close', () => {
    it('goes back to the opener one frame later', async () => {
        const { close } = openLayer()
        close()
        await nextFrame()
        expect(document.activeElement).toBe(byId('opener'))
    })

    // A modal layer holds the rest of the page inert, and the attribute goes in a commit after the close
    it('goes back after the page is no longer inert', async () => {
        const { close } = openLayer()
        byId('opener').setAttribute('inert', '')
        const focus = vi.spyOn(byId('opener'), 'focus')
        close()
        expect(focus).not.toHaveBeenCalled()
        byId('opener').removeAttribute('inert')
        await nextFrame()
        expect(document.activeElement).toBe(byId('opener'))
    })

    // React focuses an `autoFocus` input when it puts the surface on the page, before the effects of the layer
    it('goes back to the opener when an input of the layer takes the focus as it mounts', async () => {
        const container = mountSurface()
        const { rerender } = renderHook(
            ({ isActive }) => {
                useLayerFocus({ isActive, container })
                useLayoutEffect(() => {
                    if (isActive) byId('row').focus()
                }, [isActive])
            },
            { initialProps: { isActive: true } }
        )
        expect(document.activeElement).toBe(byId('row'))
        container.remove()
        rerender({ isActive: false })
        await nextFrame()
        expect(document.activeElement).toBe(byId('opener'))
    })

    // A row of the help search closes the search and opens the drawer of the topic
    it('goes to the opener of the first layer when that layer gives way to a second', async () => {
        const first = mountSurface()
        const second = document.createElement('div')
        second.innerHTML = '<button id="second">Second</button>'
        document.body.append(second)
        const { rerender } = renderHook(
            ({ open }: { open: 'first' | 'second' | null }) => {
                useLayerFocus({ isActive: open === 'first', container: first })
                useLayerFocus({ isActive: open === 'second', container: second })
            },
            { initialProps: { open: 'first' as 'first' | 'second' | null } }
        )
        expect(document.activeElement).toBe(byId('row'))
        first.remove()
        rerender({ open: 'second' })
        await nextFrame()
        expect(document.activeElement).toBe(byId('second'))
        second.remove()
        rerender({ open: null })
        await nextFrame()
        expect(document.activeElement).toBe(byId('opener'))
    })

    // A row of a menu in a dialog closes both, and opens a third layer
    it.each([
        ['the menu first', ['menu', 'dialog'] as const],
        ['the dialog first', ['dialog', 'menu'] as const],
    ])('goes to the opener of the dialog when a third layer opens, %s', async (_, order) => {
        const surfaces = { dialog: mountSurface(), menu: mountSurface(), third: mountSurface() }
        for (const [name, surface] of Object.entries(surfaces)) {
            surface.innerHTML = `<button id="in-${name}">${name}</button>`
        }
        type Name = keyof typeof surfaces
        const { rerender } = renderHook(
            ({ open }: { open: readonly Name[] }) => {
                const layerOf = (name: Name) => ({
                    isActive: open.includes(name),
                    container: surfaces[name],
                })
                useLayerFocus(layerOf(order[0]))
                useLayerFocus(layerOf(order[1]))
                useLayerFocus(layerOf('third'))
            },
            { initialProps: { open: ['dialog'] as readonly Name[] } }
        )
        rerender({ open: ['dialog', 'menu'] })
        expect(document.activeElement).toBe(byId('in-menu'))
        surfaces.dialog.remove()
        surfaces.menu.remove()
        rerender({ open: ['third'] })
        await nextFrame()
        expect(document.activeElement).toBe(byId('in-third'))
        surfaces.third.remove()
        rerender({ open: [] })
        await nextFrame()
        expect(document.activeElement).toBe(byId('opener'))
    })

    // "Discard" closes the question and the sheet below it. On a phone both are sheets, which stay on the page while they
    // slide out
    it.each([
        ['the question first', ['question', 'sheet'] as const],
        ['the sheet first', ['sheet', 'question'] as const],
    ])('goes to the opener of the sheet when its question closes both, %s', async (_, order) => {
        const surfaces = { sheet: mountSurface(), question: mountSurface() }
        surfaces.sheet.innerHTML = '<input id="field" />'
        surfaces.question.innerHTML = '<button id="discard">Discard</button>'
        type Name = keyof typeof surfaces
        const { rerender } = renderHook(
            ({ open }: { open: readonly Name[] }) => {
                const layerOf = (name: Name) => ({
                    isActive: open.includes(name),
                    container: surfaces[name],
                })
                useLayerFocus(layerOf(order[0]))
                useLayerFocus(layerOf(order[1]))
            },
            { initialProps: { open: ['sheet'] as readonly Name[] } }
        )
        expect(document.activeElement).toBe(byId('field'))
        rerender({ open: ['sheet', 'question'] })
        expect(document.activeElement).toBe(byId('discard'))
        rerender({ open: [] })
        await nextFrame()
        expect(document.activeElement).toBe(byId('opener'))
    })

    describe('when the opener is in a layer below', () => {
        type Name = 'drawer' | 'dialog'

        /** A dialog that a button of a drawer opened. */
        function openDialogInDrawer(
            content = '<button id="delete">Delete</button>',
            options: Record<Name, Partial<Options>> = { drawer: {}, dialog: {} }
        ) {
            const surfaces = { drawer: mountSurface(), dialog: mountSurface() }
            surfaces.drawer.innerHTML = content
            surfaces.dialog.innerHTML = '<button id="answer">Answer</button>'
            const { rerender } = renderHook(
                ({ open }: { open: readonly Name[] }) => {
                    useLayerFocus({
                        isActive: open.includes('dialog'),
                        container: surfaces.dialog,
                        ...options.dialog,
                    })
                    useLayerFocus({
                        isActive: open.includes('drawer'),
                        container: surfaces.drawer,
                        ...options.drawer,
                    })
                },
                { initialProps: { open: ['drawer'] as readonly Name[] } }
            )
            const show = (...open: Name[]) => rerender({ open })
            byId('delete').focus()
            show('drawer', 'dialog')
            expect(document.activeElement).toBe(byId('answer'))
            return { surfaces, show }
        }

        /** Reanimated plays an exit on a copy, and moves the children of the element into it. */
        function moveToExitCopy(surface: HTMLElement) {
            const copy = Object.assign(document.createElement('div'), { isDummy: true })
            copy.append(...surface.childNodes)
            document.body.append(copy)
        }

        it('goes to the opener of a layer that closed before, and not into its exit copy', async () => {
            const { surfaces, show } = openDialogInDrawer()
            show('dialog')
            surfaces.drawer.remove()
            surfaces.dialog.remove()
            show()
            moveToExitCopy(surfaces.drawer)
            await nextFrame()
            expect(document.activeElement).toBe(byId('opener'))
        })

        it('goes to the surface, and not into an exit copy, when the layer is still open', async () => {
            const { surfaces, show } = openDialogInDrawer()
            surfaces.drawer.tabIndex = -1
            moveToExitCopy(surfaces.drawer)
            surfaces.dialog.remove()
            show('drawer')
            await nextFrame()
            expect(document.activeElement).toBe(surfaces.drawer)
        })

        const ROW = '<button id="delete">Delete</button>'
        const toId = (id: string) => ({ current: { focus: () => byId(id).focus() } })

        it.each([
            ['the first control', `<button id="first"></button>${ROW}`, undefined, 'first'],
            [
                'the input that asked for it',
                `<button id="first"></button><input id="asked" data-autofocus="true">${ROW}`,
                undefined,
                'asked',
            ],
            [
                'the initial focus of its owner',
                `<button id="first"></button>${ROW}<button id="initial"></button>`,
                'initial',
                'initial',
            ],
            [
                'the first control when the initial focus is disabled',
                `<button id="first"></button>${ROW}<button id="initial" disabled></button>`,
                'initial',
                'first',
            ],
        ])('goes to %s of the lower layer when the opener is gone', async (_, content, initial, expected) => {
            const drawer = initial ? { initialFocusRef: toId(initial) } : {}
            const { surfaces, show } = openDialogInDrawer(content, { drawer, dialog: {} })
            byId('delete').remove()
            surfaces.dialog.remove()
            show('drawer')
            await nextFrame()
            expect(document.activeElement).toBe(byId(expected))
        })

        it('goes to the lower surface itself when it has no control any more', async () => {
            const { surfaces, show } = openDialogInDrawer()
            surfaces.drawer.tabIndex = -1
            byId('delete').remove()
            surfaces.dialog.remove()
            show('drawer')
            await nextFrame()
            expect(document.activeElement).toBe(surfaces.drawer)
        })

        it('leaves the focus to the owner when the opener is gone', async () => {
            const onRestoreFocus = () => byId('last').focus()
            const { surfaces, show } = openDialogInDrawer(
                `<button id="first"></button>${ROW}<button id="last"></button>`,
                { drawer: {}, dialog: { onRestoreFocus } }
            )
            byId('delete').remove()
            surfaces.dialog.remove()
            show('drawer')
            await nextFrame()
            expect(document.activeElement).toBe(byId('last'))
        })

        it('goes to the opener when the layer closed and opened again', async () => {
            const { surfaces, show } = openDialogInDrawer()
            show('dialog')
            await nextFrame()
            show('drawer', 'dialog')
            byId('answer').focus()
            await nextFrame()
            surfaces.dialog.remove()
            show('drawer')
            await nextFrame()
            expect(document.activeElement).toBe(byId('delete'))
        })
    })

    it('goes to the middle layer when the lowest of three closed and opened again', async () => {
        const names = ['lowest', 'middle', 'top'] as const
        type Name = (typeof names)[number]
        const surfaces = { lowest: mountSurface(), middle: mountSurface(), top: mountSurface() }
        for (const name of names) {
            surfaces[name].innerHTML = `<button id="in-${name}">${name}</button>`
        }
        const { rerender } = renderHook(
            ({ open }: { open: readonly Name[] }) => {
                const layerOf = (name: Name) => ({
                    isActive: open.includes(name),
                    container: surfaces[name],
                })
                useLayerFocus(layerOf('lowest'))
                useLayerFocus(layerOf('middle'))
                useLayerFocus(layerOf('top'))
            },
            { initialProps: { open: ['lowest'] as readonly Name[] } }
        )
        rerender({ open: ['lowest', 'middle'] })
        rerender({ open: ['lowest', 'middle', 'top'] })
        expect(document.activeElement).toBe(byId('in-top'))
        rerender({ open: ['middle', 'top'] })
        await nextFrame()
        rerender({ open: ['lowest', 'middle', 'top'] })
        byId('in-top').focus()
        await nextFrame()
        surfaces.top.remove()
        rerender({ open: ['lowest', 'middle'] })
        await nextFrame()
        expect(document.activeElement).toBe(byId('in-middle'))
    })

    it('stays where the closing action put it', async () => {
        const { close } = openLayer()
        byId('elsewhere').focus()
        close()
        await nextFrame()
        expect(document.activeElement).toBe(byId('elsewhere'))
    })
})

describe('a layer that leaves the focus, as a tooltip', () => {
    it('takes no focus at its open and gives none at its close', async () => {
        const { close } = openLayer({ leavesFocus: true })
        expect(document.activeElement).toBe(byId('opener'))
        byId('opener').blur()
        close()
        await nextFrame()
        expect(document.activeElement).toBe(document.body)
    })
})

describe('onRestoreFocus', () => {
    const toElsewhere = () => vi.fn(() => byId('elsewhere').focus())

    it('takes the place of the default one frame after the close', async () => {
        const onRestoreFocus = toElsewhere()
        const { close } = openLayer({ onRestoreFocus })
        close()
        expect(onRestoreFocus).not.toHaveBeenCalled()
        await nextFrame()
        expect(onRestoreFocus).toHaveBeenCalledTimes(1)
        expect(document.activeElement).toBe(byId('elsewhere'))
    })

    it('runs when the opener is gone', async () => {
        const onRestoreFocus = toElsewhere()
        const { close } = openLayer({ onRestoreFocus })
        byId('opener').remove()
        close()
        await nextFrame()
        expect(document.activeElement).toBe(byId('elsewhere'))
    })

    it('does not run when the closing action moved the focus', async () => {
        const onRestoreFocus = vi.fn()
        const { close } = openLayer({ onRestoreFocus })
        byId('elsewhere').focus()
        close()
        await nextFrame()
        expect(onRestoreFocus).not.toHaveBeenCalled()
    })

    it('runs on native, which has no default', async () => {
        setOS('ios')
        const onRestoreFocus = vi.fn()
        const { close } = openLayer({ onRestoreFocus })
        expect(onRestoreFocus).not.toHaveBeenCalled()
        close()
        await nextFrame()
        expect(onRestoreFocus).toHaveBeenCalledTimes(1)
    })

    // In development, StrictMode runs each effect, its cleanup and the effect again when a layer opens
    it.each([
        'web',
        'ios',
        'android',
    ] as const)('waits for the close in StrictMode, on %s', async os => {
        setOS(os)
        const onRestoreFocus = vi.fn()
        const container = mountSurface()
        const { rerender } = renderHook((props: Options) => useLayerFocus(props), {
            // On web, a layer has no node when its effects run the first time
            initialProps: { isActive: true, container: null, onRestoreFocus } as Options,
            wrapper: StrictMode,
        })
        rerender({ isActive: true, container, onRestoreFocus })
        await nextFrame()
        await nextFrame()
        expect(onRestoreFocus).not.toHaveBeenCalled()

        byId('opener').focus()
        container.remove()
        byId('opener').blur()
        rerender({ isActive: false, container, onRestoreFocus })
        await nextFrame()
        expect(onRestoreFocus).toHaveBeenCalledTimes(1)
    })

    it('goes to the log when it throws', async () => {
        const logError = vi.spyOn(log, 'error').mockImplementation(() => {})
        const boom = new Error('boom')
        const onRestoreFocus = () => {
            throw boom
        }
        const { close } = openLayer({ onRestoreFocus })
        close()
        await nextFrame()
        expect(logError).toHaveBeenCalledWith('core.overlay.focus', boom)
    })
})

// A caller can change `trap`, and a portal can mount the surface again: the layer did not close then
describe('a change of an option while the layer is open', () => {
    it('gives no focus back', async () => {
        const { change, close } = openLayer()
        change({ trap: false })
        await nextFrame()
        expect(document.activeElement).toBe(byId('row'))

        close({ trap: false })
        await nextFrame()
        expect(document.activeElement).toBe(byId('opener'))
    })

    it('does not call onRestoreFocus', async () => {
        const onRestoreFocus = vi.fn()
        const { change, close } = openLayer({ onRestoreFocus })
        change({ trap: false })
        await nextFrame()
        expect(onRestoreFocus).not.toHaveBeenCalled()

        close({ trap: false })
        await nextFrame()
        expect(onRestoreFocus).toHaveBeenCalledTimes(1)
    })

    it('does not call onRestoreFocus on native', async () => {
        setOS('ios')
        const onRestoreFocus = vi.fn()
        const { change, close } = openLayer({ onRestoreFocus })
        change({ restore: false })
        await nextFrame()
        expect(onRestoreFocus).not.toHaveBeenCalled()

        close()
        await nextFrame()
        expect(onRestoreFocus).toHaveBeenCalledTimes(1)
    })
})
