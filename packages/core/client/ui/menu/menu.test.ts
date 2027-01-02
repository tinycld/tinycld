// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render as renderBare } from '@testing-library/react'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { Menu } from '@tinycld/core/client/ui/menu'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { triggerName } from '@tinycld/core/client/ui/popover/trigger-name'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// Every surface renders through the overlay host, which the app mounts once.
const render = (ui: ReactElement) => renderBare(h(OverlayProvider, null, ui))

const noop = () => {}

const rows = (root: ParentNode) =>
    Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]'))

describe('Menu (web)', () => {
    afterEach(cleanup)

    it('renders nothing until opened, then rows with menu roles inside the host', () => {
        const onSelect = vi.fn()
        const { container, queryByText, getByText } = render(
            h(
                Menu,
                {
                    trigger: h(Pressable, { testID: 'trigger' }, h(Text, null, 'Open')),
                    presentation: 'popover',
                },
                h(Menu.Item, { label: 'Rename', onSelect, testID: 'rename' }),
                h(Menu.Item, { label: 'Delete', isDestructive: true, onSelect: () => {} })
            )
        )
        expect(queryByText('Rename')).toBeNull()

        fireEvent.click(getByText('Open'))

        const surface = container.querySelector('[role="menu"]')
        expect(surface).not.toBeNull()
        expect(rows(container).map(row => row.textContent)).toEqual(['Rename', 'Delete'])

        fireEvent.click(getByText('Rename'))
        expect(onSelect).toHaveBeenCalledTimes(1)
        // Choosing a row closes the menu.
        expect(queryByText('Rename')).toBeNull()
    })

    it('activates a focused row on Enter and Space, never a disabled one', () => {
        const onSelect = vi.fn()
        const onDisabled = vi.fn()
        const { getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Item, { label: 'Pick me', onSelect, testID: 'pick' }),
                h(Menu.Item, {
                    label: 'Not me',
                    onSelect: onDisabled,
                    isDisabled: true,
                    testID: 'no',
                })
            )
        )
        fireEvent.keyDown(getByTestId('pick'), { key: 'Enter' })
        fireEvent.keyDown(getByTestId('pick'), { key: ' ' })
        fireEvent.keyDown(getByTestId('pick'), { key: 'a' })
        expect(onSelect).toHaveBeenCalledTimes(2)

        fireEvent.click(getByTestId('no'))
        fireEvent.keyDown(getByTestId('no'), { key: 'Enter' })
        expect(onDisabled).not.toHaveBeenCalled()
        expect(getByTestId('no').getAttribute('aria-disabled')).toBe('true')
    })

    // The page below has one-key shortcuts, which it reads on `window`
    it('keeps each printable key from the page below, also one that no row starts with', () => {
        const { getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: noop,
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Item, { label: 'Rename', onSelect: noop, testID: 'rename' })
            )
        )
        const seen = vi.fn()
        const listen = (event: KeyboardEvent) => seen(event.key)
        window.addEventListener('keydown', listen)
        for (const key of ['r', 'z', '/', ' ']) fireEvent.keyDown(getByTestId('rename'), { key })
        fireEvent.keyDown(getByTestId('rename'), { key: 's', metaKey: true })
        window.removeEventListener('keydown', listen)
        expect(seen.mock.calls).toEqual([['s']])
    })

    it('moves focus with the arrow keys, wrapping, and skips disabled rows', () => {
        const { container } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Item, { label: 'One', onSelect: () => {}, testID: 'one' }),
                h(Menu.Item, { label: 'Two', onSelect: () => {}, isDisabled: true, testID: 'two' }),
                h(Menu.Item, { label: 'Three', onSelect: () => {}, testID: 'three' })
            )
        )
        const surface = container.querySelector<HTMLElement>('[role="menu"]')
        if (!surface) throw new Error('no surface')
        const focused = () => document.activeElement?.getAttribute('data-testid')

        // Opening puts focus on the first row, so the keyboard has somewhere to start.
        expect(focused()).toBe('one')
        fireEvent.keyDown(surface, { key: 'ArrowDown' })
        expect(focused()).toBe('three')
        fireEvent.keyDown(surface, { key: 'ArrowDown' })
        expect(focused()).toBe('one')
        fireEvent.keyDown(surface, { key: 'ArrowUp' })
        expect(focused()).toBe('three')
        fireEvent.keyDown(surface, { key: 'Home' })
        expect(focused()).toBe('one')
        fireEvent.keyDown(surface, { key: 't' })
        expect(focused()).toBe('three')
    })

    it('opens a submenu beside the surface, outside the scroll region, pinned to its origin', () => {
        const { container, getByText, getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(
                    Menu.Sub,
                    { label: 'Status' },
                    h(Menu.Item, { label: 'Backlog', onSelect: () => {}, testID: 'sub-item' })
                )
            )
        )
        fireEvent.click(getByText('Status'))

        const subItem = getByTestId('sub-item')
        const surface = container.querySelector('[role="menu"]')
        const parts = Array.from(surface?.children ?? [])
        const scroll = parts.find(part => part.contains(getByText('Status')))
        const slot = parts.find(part => part.contains(subItem))
        // Out of the scroll region, which clips it, but still in the surface: a press on it is a press inside
        expect(scroll).toBeDefined()
        expect(slot).toBeDefined()
        expect(slot).not.toBe(scroll)
        // At the origin of the surface, so the offsets of the panel put it at its row
        expect(getComputedStyle(slot as Element)).toMatchObject({
            position: 'absolute',
            top: '0px',
            left: '0px',
        })
    })

    it('keeps a submenu open when its hover-opened trigger is then clicked', () => {
        const { getByText, queryByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(
                    Menu.Sub,
                    { label: 'Status' },
                    h(Menu.Item, { label: 'Backlog', onSelect: () => {}, testID: 'sub-item' })
                )
            )
        )
        // A real pointer enters the row before it clicks it. The hover opens
        // the submenu; the click that follows must not close it again.
        fireEvent.mouseEnter(getByText('Status').closest('[role="menuitem"]') as HTMLElement)
        expect(queryByTestId('sub-item')).not.toBeNull()

        fireEvent.click(getByText('Status'))
        expect(queryByTestId('sub-item')).not.toBeNull()
    })

    it('closes on a press outside the surface and its trigger, and toggles on the trigger', () => {
        const onOpenChange = vi.fn()
        const { getByText, queryByText } = render(
            h(
                Menu,
                {
                    trigger: h(Pressable, null, h(Text, null, 'Open')),
                    onOpenChange,
                    presentation: 'popover',
                },
                h(Menu.Item, { label: 'Row', onSelect: () => {} })
            )
        )
        fireEvent.click(getByText('Open'))
        expect(queryByText('Row')).not.toBeNull()

        fireEvent.pointerDown(document.body)
        expect(queryByText('Row')).toBeNull()
        expect(onOpenChange).toHaveBeenLastCalledWith(false)

        fireEvent.click(getByText('Open'))
        expect(queryByText('Row')).not.toBeNull()
        fireEvent.click(getByText('Open'))
        expect(queryByText('Row')).toBeNull()
    })

    it('closes on Escape even when a field inside it has focus', () => {
        const onOpenChange = vi.fn()
        const { getByPlaceholderText } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange, anchor: { x: 10, y: 10 }, presentation: 'popover' },
                h(Menu.Custom, null, h('input', { placeholder: 'Search' })),
                h(Menu.Item, { label: 'Row', onSelect: () => {} })
            )
        )
        const field = getByPlaceholderText('Search')
        field.focus()
        fireEvent.keyDown(field, { key: 'Escape' })
        expect(onOpenChange).toHaveBeenLastCalledWith(false)
    })

    it('goes from a search field to the rows and back, and leaves the arrows to an open IME', () => {
        const { getByPlaceholderText, getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Custom, null, h('input', { placeholder: 'Search' })),
                h(Menu.Item, { label: 'One', onSelect: () => {}, testID: 'one' }),
                h(Menu.Item, { label: 'Two', onSelect: () => {}, testID: 'two' })
            )
        )
        const field = getByPlaceholderText('Search')
        field.focus()
        // The arrow picks a word of the IME
        fireEvent.keyDown(field, { key: 'ArrowDown', isComposing: true })
        expect(document.activeElement).toBe(field)
        fireEvent.keyDown(field, { key: 'ArrowDown' })
        expect(document.activeElement).toBe(getByTestId('one'))
        fireEvent.keyDown(getByTestId('one'), { key: 'ArrowUp' })
        expect(document.activeElement).toBe(field)
    })

    it('draws a description under the label, also on a disabled row, and typeahead reads the label', () => {
        const { container, getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Item, { label: 'Download PDF', onSelect: () => {}, testID: 'pdf' }),
                h(Menu.Item, {
                    label: 'Email report…',
                    description: 'Email sending is not set up',
                    onSelect: () => {},
                    isDisabled: true,
                    testID: 'email',
                }),
                h(Menu.Item, {
                    label: 'Share',
                    description: 'Anyone with the link',
                    onSelect: () => {},
                    testID: 'share',
                })
            )
        )
        const email = getByTestId('email')
        const emailNote = email.querySelector('[data-testid="email-description"]')
        expect(emailNote?.textContent).toBe('Email sending is not set up')
        expect(email.getAttribute('aria-disabled')).toBe('true')

        const share = getByTestId('share')
        const shareNote = share.querySelector('[data-testid="share-description"]')
        expect(shareNote?.textContent).toBe('Anyone with the link')
        // The description is a line of its own under the label, not appended to it.
        const label = Array.from(share.querySelectorAll('*')).find(
            el => el.textContent === 'Share' && el.children.length === 0
        )
        expect(label).toBeTruthy()
        expect(
            (label as Element).compareDocumentPosition(shareNote as Element) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()

        // A row without a description draws none.
        expect(container.querySelector('[data-testid="pdf-description"]')).toBeNull()

        // Typeahead matches the label: "s" finds Share, "a" (its description) finds nothing.
        const surface = container.querySelector<HTMLElement>('[role="menu"]')
        if (!surface) throw new Error('no surface')
        const focused = () => document.activeElement?.getAttribute('data-testid')
        expect(focused()).toBe('pdf')
        fireEvent.keyDown(surface, { key: 'a' })
        expect(focused()).toBe('pdf')
        fireEvent.keyDown(surface, { key: 's' })
        expect(focused()).toBe('share')
    })

    it('renders a checkbox row that toggles without closing', () => {
        const onToggle = vi.fn()
        const { getByText, queryByText } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.CheckboxItem, { label: 'Show done', isChecked: true, onToggle })
            )
        )
        const row = getByText('Show done').closest('[role="menuitemcheckbox"]')
        expect(row?.getAttribute('aria-checked')).toBe('true')
        fireEvent.click(getByText('Show done'))
        expect(onToggle).toHaveBeenCalledTimes(1)
        expect(queryByText('Show done')).not.toBeNull()
    })
})

/**
 * The browser fires `mouseenter` when a layout change moves a row under a
 * pointer that has not moved (a picker's options arriving under the pointer
 * resting on its trigger). Only real pointer movement may move the focus, or
 * such a row steals it from the menu's search field.
 */
describe('Menu (web) pointer focus', () => {
    afterEach(() => {
        cleanup()
        vi.useRealTimers()
    })

    // Names the focused node, so a failure says what took the focus.
    const focusedName = () => {
        const el = document.activeElement
        return el?.getAttribute('data-testid') ?? el?.getAttribute('placeholder') ?? el?.tagName
    }

    // A real move: the pointer travels, so the event carries a movement and a new position.
    const move = (row: HTMLElement) => {
        const init = { clientX: 24, clientY: 36, movementX: 4, movementY: 6 }
        fireEvent.pointerMove(row, init)
        fireEvent.mouseMove(row, init)
    }

    // What WebKit sends after a scroll or a reflow under a pointer that has not
    // moved: an enter, then move events with no movement at the same position.
    const slideUnder = (row: HTMLElement) => {
        const init = { clientX: 20, clientY: 30, movementX: 0, movementY: 0 }
        fireEvent.mouseEnter(row, init)
        fireEvent.pointerMove(row, init)
        fireEvent.mouseMove(row, init)
    }

    it('leaves the focus in the search field when a row only gets mouseenter', () => {
        const { getByPlaceholderText, getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Custom, null, h('input', { placeholder: 'Search' })),
                h(Menu.Item, { label: 'One', onSelect: () => {}, testID: 'one' }),
                h(Menu.Item, { label: 'Two', onSelect: () => {}, testID: 'two' })
            )
        )
        getByPlaceholderText('Search').focus()
        expect(focusedName()).toBe('Search')

        fireEvent.mouseEnter(getByTestId('two'))
        expect(focusedName()).toBe('Search')
    })

    it('leaves the focus in the search field when a row gets a move with no movement', () => {
        const { getByPlaceholderText, getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Custom, null, h('input', { placeholder: 'Search' })),
                h(Menu.Item, { label: 'One', onSelect: () => {}, testID: 'one' }),
                h(Menu.Item, { label: 'Two', onSelect: () => {}, testID: 'two' })
            )
        )
        getByPlaceholderText('Search').focus()
        expect(focusedName()).toBe('Search')

        slideUnder(getByTestId('two'))
        expect(focusedName()).toBe('Search')
    })

    // The event has the movement of the finger, and the list scrolls below it
    it('leaves the focus in the search field when a finger scrolls the rows', () => {
        const { getByPlaceholderText, getByTestId } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange: noop, anchor: { x: 10, y: 10 } },
                h(Menu.Custom, null, h('input', { placeholder: 'Search' })),
                h(Menu.Item, { label: 'One', onSelect: noop, testID: 'one' })
            )
        )
        getByPlaceholderText('Search').focus()
        const init = { pointerType: 'touch', movementX: 0, movementY: -2 }
        fireEvent.pointerMove(getByTestId('one'), init)
        expect(focusedName()).toBe('Search')
    })

    it('focuses a row the pointer moves over', () => {
        const { getByPlaceholderText, getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Custom, null, h('input', { placeholder: 'Search' })),
                h(Menu.Item, { label: 'One', onSelect: () => {}, testID: 'one' }),
                h(Menu.Item, { label: 'Two', onSelect: () => {}, testID: 'two' })
            )
        )
        getByPlaceholderText('Search').focus()

        move(getByTestId('two'))
        expect(focusedName()).toBe('two')
    })

    it('starts the arrow keys from the row the pointer moved onto', () => {
        const { container, getByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(Menu.Item, { label: 'One', onSelect: () => {}, testID: 'one' }),
                h(Menu.Item, { label: 'Two', onSelect: () => {}, testID: 'two' }),
                h(Menu.Item, { label: 'Three', onSelect: () => {}, testID: 'three' })
            )
        )
        const surface = container.querySelector<HTMLElement>('[role="menu"]')
        if (!surface) throw new Error('no surface')
        expect(focusedName()).toBe('one')

        move(getByTestId('two'))
        fireEvent.keyDown(surface, { key: 'ArrowDown' })
        expect(focusedName()).toBe('three')
    })

    it('closes a hover-opened submenu after the pointer leaves its row', () => {
        vi.useFakeTimers()
        const { getByText, queryByTestId } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    presentation: 'popover',
                },
                h(
                    Menu.Sub,
                    { label: 'Status' },
                    h(Menu.Item, { label: 'Backlog', onSelect: () => {}, testID: 'sub-item' })
                )
            )
        )
        const row = getByText('Status').closest('[role="menuitem"]') as HTMLElement
        fireEvent.mouseEnter(row)
        expect(queryByTestId('sub-item')).not.toBeNull()

        fireEvent.mouseLeave(row)
        act(() => {
            vi.advanceTimersByTime(500)
        })
        expect(queryByTestId('sub-item')).toBeNull()
    })
})

describe('the name of a Menu', () => {
    afterEach(() => {
        cleanup()
        useWindowSizeStore.getState().setSize(1024, 768)
    })

    const button = (props: object, text = '…') => h(Pressable, props, h(Text, null, text))
    const named = {
        'its label': [{ label: 'Actions', title: 'Notes', trigger: button({}) }, 'Actions'],
        'its title': [{ title: 'Notes', trigger: button({ accessibilityLabel: 'More' }) }, 'Notes'],
        'the name of its trigger': [
            { trigger: button({ accessibilityLabel: 'More' }, 'Text') },
            'More',
        ],
        'the text of its trigger': [{ trigger: button({}, 'Add…') }, 'Add…'],
    } as const

    const open = (props: object) =>
        render(
            h(
                Menu,
                { ...props, isOpen: true, onOpenChange: noop },
                h(Menu.Item, { label: 'Rename', onSelect: noop })
            )
        )

    it.each(Object.entries(named))('is %s, as a popover', (_, [props, name]) => {
        const { getByRole } = open(props)
        expect(getByRole('menu').getAttribute('aria-label')).toBe(name)
    })

    it.each(Object.entries(named))('is %s, as a sheet', (_, [props, name]) => {
        useWindowSizeStore.getState().setSize(390, 844)
        const { getByRole, getByText } = open(props)
        expect(getByRole('dialog').getAttribute('aria-label')).toBe(name)
        expect(getByRole('menu').getAttribute('aria-label')).toBe(name)
        expect(getByRole('menu').contains(getByText('Rename'))).toBe(true)
    })

    it('is the label of its row for a submenu', () => {
        const row = h(Menu.Item, { label: 'Backlog', onSelect: noop })
        const { getAllByRole, getByText } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange: noop, anchor: { x: 10, y: 10 }, label: 'Card' },
                h(Menu.Sub, { label: 'Status' }, row)
            )
        )
        fireEvent.click(getByText('Status'))
        const names = getAllByRole('menu').map(menu => menu.getAttribute('aria-label'))
        expect(names).toEqual(['Card', 'Status'])
    })
})

describe('triggerName', () => {
    const text = (...children: (string | number)[]) => h(Text, null, ...children)

    it('puts a space between two elements', () => {
        expect(triggerName(h(View, null, text('Filter'), text('3')))).toBe('Filter 3')
    })

    it('keeps the parts of one text together', () => {
        expect(triggerName(h(View, null, text('Page ', 3, ', of Ada', "'s book")))).toBe(
            "Page 3, of Ada's book"
        )
    })
})

describe('Menu (phone)', () => {
    // The window is a desktop window; the breakpoint reads the size store,
    // so a phone is one store write away.
    beforeEach(() => useWindowSizeStore.getState().setSize(390, 844))
    afterEach(() => {
        cleanup()
        useWindowSizeStore.getState().setSize(1024, 768)
    })

    const sheetOf = (root: ParentNode) => {
        const sheet = root.querySelector<HTMLElement>('[data-testid="sheet"]')
        if (!sheet) throw new Error('menu did not render as a sheet')
        return sheet
    }

    it('renders its rows in a sheet hanging from the edge nearest the trigger', () => {
        const onSelect = vi.fn()
        const { container, getByText } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange: () => {}, anchor: { x: 10, y: 10 }, testID: 'sheet' },
                h(Menu.Item, { label: 'Rename', onSelect }),
                h(Menu.Item, { label: 'Delete', isDestructive: true, onSelect: () => {} })
            )
        )
        const sheet = sheetOf(container)
        expect(sheet.className).toContain('top-0')
        expect(sheet.contains(getByText('Rename'))).toBe(true)
        expect(sheet.contains(getByText('Delete'))).toBe(true)
        fireEvent.click(getByText('Rename'))
        expect(onSelect).toHaveBeenCalledTimes(1)
    })

    it('draws a row’s description under its label in the sheet', () => {
        const { container, getByText } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange: () => {}, anchor: { x: 10, y: 10 }, testID: 'sheet' },
                h(Menu.Item, {
                    label: 'Email report…',
                    description: 'Email sending is not set up',
                    onSelect: () => {},
                    isDisabled: true,
                    testID: 'email',
                })
            )
        )
        const sheet = sheetOf(container)
        const note = sheet.querySelector('[data-testid="email-description"]')
        expect(note?.textContent).toBe('Email sending is not set up')
        const label = getByText('Email report…')
        expect(
            label.compareDocumentPosition(note as Element) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
    })

    it('rests on the bottom edge for a trigger low on the screen', () => {
        // No sheetSide passed: the side is derived from the anchor, which sits
        // in the bottom half of the 844-tall phone window.
        const { container } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 800 },
                    testID: 'sheet',
                },
                h(Menu.Item, { label: 'Rename', onSelect: () => {} })
            )
        )
        expect(sheetOf(container).className).toContain('bottom-0')
    })

    it('moves the focus between its rows with the keys of the popover, also from the close button', () => {
        const { getByLabelText } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange: noop, anchor: { x: 10, y: 10 }, title: 'Actions' },
                h(Menu.Item, { label: 'One', onSelect: noop, testID: 'one' }),
                h(Menu.Item, { label: 'Two', onSelect: noop, isDisabled: true, testID: 'two' }),
                h(
                    Menu.Section,
                    { label: 'More' },
                    h(Menu.Item, { label: 'Three', onSelect: noop, testID: 'three' }),
                    h(Menu.CheckboxItem, {
                        label: 'Four',
                        isChecked: true,
                        onToggle: noop,
                        testID: 'four',
                    })
                )
            )
        )
        const press = (key: string) => {
            fireEvent.keyDown(document.activeElement as Element, { key })
            return document.activeElement?.getAttribute('data-testid')
        }
        act(() => getByLabelText('Close', { selector: '[role="dialog"] *' }).focus())
        expect(press('ArrowDown')).toBe('one')
        expect(press('ArrowDown')).toBe('three')
        expect(press('ArrowUp')).toBe('one')
        expect(press('ArrowUp')).toBe('four')
        expect(press('ArrowDown')).toBe('one')
        expect(press('End')).toBe('four')
        expect(press('Home')).toBe('one')
        expect(press('t')).toBe('three')
    })

    // A person with no pointer reads why the row is refused
    it('gives the focus to a disabled row that says why, and the keys do nothing on it', () => {
        const onSelect = vi.fn()
        const onOpenChange = vi.fn()
        const refused = { onSelect, isDisabled: true, isReasonDescribed: true }
        render(
            h(
                Menu,
                { isOpen: true, onOpenChange, anchor: { x: 10, y: 10 }, title: 'Records' },
                h(Menu.Item, { ...refused, label: 'One', description: 'Not yours', testID: 'one' }),
                h(Menu.Item, { ...refused, label: 'Two', description: 'Not yours', testID: 'two' })
            )
        )
        const press = (key: string) => {
            fireEvent.keyDown(document.activeElement as Element, { key })
            return document.activeElement?.getAttribute('data-testid')
        }
        act(() => (document.querySelector('[role="menu"]') as HTMLElement).focus())
        expect(press('ArrowDown')).toBe('one')
        expect(press('ArrowDown')).toBe('two')
        expect(press('Home')).toBe('one')
        expect(press('End')).toBe('two')
        expect(document.activeElement?.getAttribute('aria-disabled')).toBe('true')
        expect(document.activeElement?.textContent).toContain('Not yours')
        press('Enter')
        press(' ')
        expect(onSelect).not.toHaveBeenCalled()
        expect(onOpenChange).not.toHaveBeenCalled()
    })

    it.each(['Enter', ' '])('chooses a row one time with the key "%s"', key => {
        const onSelect = vi.fn()
        const onToggle = vi.fn()
        const { getByTestId } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange: noop, anchor: { x: 10, y: 10 } },
                h(Menu.Item, { label: 'Rename', onSelect, testID: 'rename' }),
                h(Menu.CheckboxItem, { label: 'On', isChecked: true, onToggle, testID: 'on' })
            )
        )
        const press = (testID: string) => {
            const row = getByTestId(testID)
            act(() => row.focus())
            // The answer is false when the row stops the scroll of the page
            const isNotStopped = fireEvent.keyDown(row, { key })
            fireEvent.keyUp(row, { key })
            return isNotStopped
        }
        expect(press('rename')).toBe(false)
        expect(onSelect).toHaveBeenCalledTimes(1)
        expect(press('on')).toBe(false)
        expect(onToggle).toHaveBeenCalledTimes(1)
    })

    it.each(['Enter', ' '])('does nothing with the key "%s" on a disabled row', key => {
        const onSelect = vi.fn()
        const onToggle = vi.fn()
        const onOpenChange = vi.fn()
        const isDisabled = true
        const { getByTestId } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange, anchor: { x: 10, y: 10 } },
                h(Menu.Item, { label: 'Rename', onSelect, isDisabled, testID: 'rename' }),
                h(Menu.CheckboxItem, {
                    label: 'On',
                    isChecked: true,
                    onToggle,
                    isDisabled,
                    testID: 'on',
                })
            )
        )
        for (const testID of ['rename', 'on']) {
            const row = getByTestId(testID)
            act(() => row.focus())
            fireEvent.keyDown(row, { key })
            fireEvent.keyUp(row, { key })
        }
        expect(onSelect).not.toHaveBeenCalled()
        expect(onToggle).not.toHaveBeenCalled()
        expect(onOpenChange).not.toHaveBeenCalled()
    })

    it('has the role and the state of a checkbox row', () => {
        const options = { isOpen: true, onOpenChange: noop, anchor: { x: 10, y: 10 } }
        const { getByTestId } = render(
            h(
                Menu,
                options,
                h(Menu.CheckboxItem, {
                    label: 'On',
                    isChecked: true,
                    onToggle: noop,
                    testID: 'on',
                }),
                h(Menu.CheckboxItem, {
                    label: 'Off',
                    isChecked: false,
                    onToggle: noop,
                    isDisabled: true,
                    testID: 'off',
                }),
                h(Menu.Item, { label: 'Rename', onSelect: noop, testID: 'rename' })
            )
        )
        const stateOf = (testID: string) =>
            ['role', 'aria-checked', 'aria-disabled'].map(name =>
                getByTestId(testID).getAttribute(name)
            )
        expect(stateOf('on')).toEqual(['menuitemcheckbox', 'true', null])
        expect(stateOf('off')).toEqual(['menuitemcheckbox', 'false', 'true'])
        expect(stateOf('rename')).toEqual(['menuitem', null, null])
    })

    it('goes from a search field to the rows and back', () => {
        const { getByPlaceholderText, getByTestId } = render(
            h(
                Menu,
                { isOpen: true, onOpenChange: noop, anchor: { x: 10, y: 10 }, title: 'Records' },
                h(Menu.Custom, null, h('input', { placeholder: 'Search' })),
                h(Menu.Item, { label: 'One', onSelect: noop, testID: 'one' })
            )
        )
        const field = getByPlaceholderText('Search')
        act(() => field.focus())
        fireEvent.keyDown(field, { key: 'o' })
        expect(document.activeElement).toBe(field)
        fireEvent.keyDown(field, { key: 'ArrowDown' })
        expect(document.activeElement).toBe(getByTestId('one'))
        fireEvent.keyDown(getByTestId('one'), { key: 'ArrowUp' })
        expect(document.activeElement).toBe(field)
    })

    it('lets an explicit sheetSide override the derived edge', () => {
        // A top-half anchor would derive 'top'; the caller asked for bottom.
        const { container } = render(
            h(
                Menu,
                {
                    isOpen: true,
                    onOpenChange: () => {},
                    anchor: { x: 10, y: 10 },
                    sheetSide: 'bottom',
                    testID: 'sheet',
                },
                h(Menu.Item, { label: 'Rename', onSelect: () => {} })
            )
        )
        expect(sheetOf(container).className).toContain('bottom-0')
    })
})
