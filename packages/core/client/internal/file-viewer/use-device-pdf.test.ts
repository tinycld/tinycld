// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { useDevicePdf } from '@tinycld/core/client/internal/file-viewer/use-device-pdf'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

let logged: string[]

beforeEach(() => {
    logged = []
    for (const level of ['debug', 'info', 'warn', 'error'] as const) {
        vi.spyOn(console, level).mockImplementation((...line: unknown[]) => {
            logged.push(line.map(part => JSON.stringify(part) ?? String(part)).join(' '))
        })
    }
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

function failWith(message: string) {
    const onUnreadable = vi.fn<(sentence: string, canRetry: boolean) => void>()
    const { result } = renderHook(() => useDevicePdf({ onUnreadable }))
    act(() => result.current.fail(new Error(message)))
    return onUnreadable.mock.calls
}

test('a broken file has no second try, and writes no line', () => {
    expect(failWith('Load pdf failed. path=/secret')).toEqual([
        ['This PDF is damaged, so the app cannot show it.', false],
    ])
    expect(logged).toEqual([])
})

test('an unknown failure can be tried again, and writes one line with no text of it', () => {
    expect(failWith('boom at /secret/path?sig=topsecret')).toEqual([
        ['Could not show this file.', true],
    ])
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('core.pdf')
    expect(logged[0]).not.toMatch(/boom|secret/)
})
