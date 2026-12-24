// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { useFileDrop } from '@tinycld/core/client/lib/file-drop/use-file-drop'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { View } from 'react-native'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { h } from '../../../../../tests/element'

// The order of the events is in `file-drop-controller.test.ts`

interface ZoneProps {
    isEnabled?: boolean
    isMounted?: boolean
    onFiles: (names: string[]) => void
}

function Zone({ isEnabled = true, isMounted = true, onFiles }: ZoneProps) {
    const { isDragging, dropRef } = useFileDrop({
        isEnabled,
        onFiles: files => onFiles(files.map(({ name }) => name)),
    })
    const zone = isMounted ? h(View, { ref: dropRef, testID: 'zone' }) : null
    return h('div', null, h('p', { 'data-testid': 'state' }, String(isDragging)), zone)
}

const fileItem = (name: string, isDirectory = false) => ({
    kind: 'file',
    getAsFile: (): File | null => new File(['x'], name),
    webkitGetAsEntry: () => ({ isDirectory, name }),
})

function send(type: 'dragenter' | 'dragover' | 'drop', element: Element, items = [fileItem('a')]) {
    const event = new Event(type, { bubbles: true, cancelable: true })
    const dataTransfer = { types: ['Files'], dropEffect: 'none', items }
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
    act(() => {
        element.dispatchEvent(event)
    })
}

function show(first: Omit<ZoneProps, 'onFiles'> = {}) {
    const dropped: string[][] = []
    const onFiles = (names: string[]) => dropped.push(names)
    const view = render(h(Zone, { ...first, onFiles }))
    return {
        dropped,
        zone: () => view.getByTestId('zone'),
        isDragging: () => view.getByTestId('state').textContent === 'true',
        change: (props: Partial<ZoneProps>) => view.rerender(h(Zone, { onFiles, ...props })),
    }
}

const toasts = () => useToastStore.getState().toasts.map(({ title }) => title)

beforeEach(() => useToastStore.setState({ toasts: [] }))
afterEach(cleanup)

it('makes the view of the ref a target, and calls the function of the last render', () => {
    const { zone, dropped, isDragging, change } = show()
    const later: string[][] = []
    change({ onFiles: names => later.push(names) })
    send('dragover', zone())
    expect(isDragging()).toBe(true)
    send('drop', zone())
    expect(isDragging()).toBe(false)
    expect([dropped, later]).toEqual([[], [['a']]])
    expect(toasts()).toEqual([])
})

it('follows a view that goes away and comes back', () => {
    const { zone, dropped, isDragging, change } = show()
    send('dragover', zone())
    const old = zone()
    change({ isMounted: false })
    expect(isDragging()).toBe(false)
    document.body.append(old)
    send('drop', old)
    old.remove()
    expect(dropped).toEqual([])
    change({ isMounted: true })
    send('drop', zone())
    expect(dropped).toEqual([['a']])
})

it('shows no drag and gives no files while it is disabled, also when it was enabled at the start', () => {
    const { zone, dropped, isDragging, change } = show()
    send('dragover', zone())
    change({ isEnabled: false })
    expect(isDragging()).toBe(false)
    send('dragover', zone())
    send('drop', zone())
    expect(isDragging()).toBe(false)
    expect(dropped).toEqual([])
})

it('tells the user of a folder, and calls nothing for a drop with no file', () => {
    const { zone, dropped } = show()
    send('drop', zone(), [fileItem('photos', true)])
    expect(toasts()).toEqual(['Folders cannot be added'])
    expect(dropped).toEqual([])
    send('drop', zone(), [fileItem('photos', true), fileItem('b')])
    expect(toasts()).toHaveLength(2)
    expect(dropped).toEqual([['b']])
    send('drop', zone(), [])
    expect(dropped).toHaveLength(1)
})

it('names a file that the browser does not give', () => {
    const { zone, dropped } = show()
    send('drop', zone(), [fileItem('b'), { ...fileItem('c'), getAsFile: () => null }])
    expect(dropped).toEqual([['b']])
    expect(useToastStore.getState().toasts.map(({ body }) => body)).toEqual(['c'])
})
