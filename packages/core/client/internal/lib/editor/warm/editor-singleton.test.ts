// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { useEffect } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'
import { eventually } from '../editor-test-surface'
import {
    EditorSingletonProvider,
    type EditorSingletonValue,
    useEditorSingleton,
} from './editor-singleton'
import { useEditorNeeded } from './use-editor-needed'

// The number of editors is the subject here, and a real editor does not show it. `lazy-editor.test.ts` has a real one.
const counts = vi.hoisted(() => ({ editors: 0, screens: 0, isOffline: false }))

vi.mock('./BootedEditor', () => ({
    get BootedEditor() {
        if (counts.isOffline) throw new Error('offline')
        return function FakeEditor() {
            useEffect(() => {
                counts.editors += 1
            }, [])
            return null
        }
    },
}))

let singleton: EditorSingletonValue | null = null
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeEach(() => {
    Object.assign(counts, { editors: 0, screens: 0, isOffline: false })
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    cleanup()
    stopNotices()
})

function Section() {
    useEditorNeeded()
    return null
}

function Screen() {
    singleton = useEditorSingleton()
    useEffect(() => {
        counts.screens += 1
    }, [])
    return null
}

const app = (...sections: string[]) =>
    h(EditorSingletonProvider, null, h(Screen), ...sections.map(key => h(Section, { key })))

const show = (...sections: string[]) => act(async () => render(app(...sections)))

// The only test in which the chunk did not load before: the module keeps it
test('a failed load has a message only for a surface that waits, and the next need tries again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    counts.isOffline = true
    await show('notes')
    await eventually(() =>
        expect(logged).toHaveBeenCalledWith('[core.editor.warm.load]', expect.any(Error))
    )
    expect(notices).toHaveLength(0)

    singleton?.store.acquire('note:1')
    await act(async () => {
        // The section and the surface ask at the same time
        singleton?.declareNeed()
        singleton?.declareNeed()
    })
    await eventually(() => expect(notices).toHaveLength(1))
    expect(notices[0].action?.label).toBe('Reload')
    logged.mockRestore()

    counts.isOffline = false
    await act(async () => singleton?.declareNeed())
    await eventually(() => expect(counts.editors).toBe(1))
    expect(notices).toHaveLength(1)
})

test('the app has no editor until a section needs one', async () => {
    await show()
    expect(counts.editors).toBe(0)
})

test('all sections share one editor, and it stays when they go away', async () => {
    const { rerender } = await show('notes', 'replies')
    await eventually(() => expect(counts.editors).toBe(1))
    await act(async () => rerender(app()))
    await act(async () => rerender(app('notes')))
    expect(counts.editors).toBe(1)
})

test('the load of the editor does not mount the screens again', async () => {
    await show('notes')
    await eventually(() => expect(counts).toMatchObject({ editors: 1, screens: 1 }))
})
