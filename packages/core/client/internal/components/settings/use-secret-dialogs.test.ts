// @vitest-environment happy-dom
//
// On web a page goes away with its state, so no e2e reaches this. On native the page stays mounted below the next one.
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { useSecretDialogs } from '@tinycld/core/client/internal/components/settings/use-secret-dialogs'
import { WhenGone } from '@tinycld/core/client/internal/components/settings/WhenGone'
import { createElement, Fragment, type ReactNode, StrictMode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { ScreenFocus } from '../../../../../../tests/focus-effect'

vi.mock('one', () => import('../../../../../../tests/focus-effect'))

afterEach(cleanup)

function renderDialogs() {
    const page = { isInFront: true }
    const { result, rerender } = renderHook(
        () => useSecretDialogs<'form' | 'secret', never, string>('form'),
        {
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(ScreenFocus.Provider, { value: page.isInFront }, children),
        }
    )
    return {
        result,
        setInFront: (isInFront: boolean) => {
            page.isInFront = isInFront
            rerender()
        },
    }
}

test('the answer of the form opens the dialog with the secret', () => {
    const { result } = renderDialogs()
    act(() => result.current.open('form'))
    act(() => result.current.openSecret('secret', 'key'))
    expect(result.current.dialog).toMatchObject({ isOpen: true, kind: 'secret' })
    expect(result.current.secret).toBe('key')
    // A sheet shows it while it slides out
    act(() => result.current.close())
    expect(result.current.secret).toBe('key')
    act(() => result.current.dropSecret())
    expect(result.current.secret).toBeNull()
})

test('an open dialog keeps its secret', () => {
    const { result } = renderDialogs()
    act(() => result.current.openSecret('secret', 'key'))
    act(() => result.current.dropSecret())
    expect(result.current.secret).toBe('key')
})

test('the late end of an old dialog does not take the secret of the next one', () => {
    const { result } = renderDialogs()
    act(() => result.current.openSecret('secret', 'first'))
    const { dropSecret } = result.current
    act(() => result.current.close())
    act(() => result.current.openSecret('secret', 'second'))
    act(dropSecret)
    expect(result.current.secret).toBe('second')
})

test('the next form takes the secret away', () => {
    const { result } = renderDialogs()
    act(() => result.current.openSecret('secret', 'key'))
    act(() => result.current.close())
    act(() => result.current.open('form'))
    act(() => result.current.dropSecret())
    expect(result.current.secret).toBeNull()
})

test.each([
    { mode: 'in StrictMode', Mode: StrictMode },
    { mode: 'with no StrictMode', Mode: Fragment },
])('the content of an open dialog can mount again, $mode', ({ Mode }) => {
    let dialogs: ReturnType<typeof useSecretDialogs<'form' | 'secret', never, string>> | null = null
    const current = () => {
        if (dialogs === null) throw new Error('the list did not render')
        return dialogs
    }
    // An open sheet gets another `host` when its place in the page changes
    function List({ host }: { host: string }) {
        dialogs = useSecretDialogs<'form' | 'secret', never, string>('form')
        if (!dialogs.dialog.isOpen || dialogs.secret === null) return null
        return createElement(WhenGone, { key: host, run: dialogs.dropSecret })
    }
    const tree = (host: string) => createElement(Mode, null, createElement(List, { host }))
    const { rerender } = render(tree('root'))
    act(() => current().openSecret('secret', 'key'))
    expect(current().secret).toBe('key')
    rerender(tree('sheet'))
    expect(current().secret).toBe('key')
    act(() => current().close())
    expect(current().secret).toBeNull()
})

test('an answer that comes after the user left the page is dropped, and the form closes', () => {
    const { result, setInFront } = renderDialogs()
    act(() => result.current.open('form'))
    setInFront(false)
    act(() => result.current.openSecret('secret', 'key'))
    expect(JSON.stringify(result.current)).not.toContain('key')
    expect(result.current.dialog.isOpen).toBe(false)
    setInFront(true)
    expect(result.current.secret).toBeNull()
})

test('the secret goes away when the user leaves the page', () => {
    const { result, setInFront } = renderDialogs()
    act(() => result.current.openSecret('secret', 'key'))
    setInFront(false)
    expect(result.current.secret).toBeNull()
})
