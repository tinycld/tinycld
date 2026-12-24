// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { expect, test } from 'vitest'

const renderDialogs = () => renderHook(() => useDialogs<'delete', string>('delete')).result

test('a closed dialog keeps its row, which it shows while it slides out', () => {
    const result = renderDialogs()
    act(() => result.current.open('delete', 'first'))
    act(() => result.current.close())
    expect(result.current.dialog).toMatchObject({ isOpen: false, row: 'first' })
})

test('the end of an old dialog does not close the next one', () => {
    const result = renderDialogs()
    act(() => result.current.open('delete', 'first'))
    const { close } = result.current
    act(() => result.current.open('delete', 'second'))
    act(() => close())
    expect(result.current.dialog).toMatchObject({ isOpen: true, row: 'second' })
})
