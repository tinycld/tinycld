// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { expect, test } from 'vitest'

const renderDialogs = () => renderHook(() => useDialogs<'link', string>('link')).result

test('a closed dialog keeps its row until it is gone', () => {
    const result = renderDialogs()
    act(() => result.current.open('link', 'secret'))
    act(() => result.current.close())
    expect(result.current.dialog).toMatchObject({ isOpen: false, row: 'secret' })
    act(() => result.current.dropRow())
    expect(result.current.dialog).toMatchObject({ isOpen: false, row: undefined })
})

test('an open dialog keeps its row', () => {
    const result = renderDialogs()
    act(() => result.current.open('link', 'secret'))
    act(() => result.current.dropRow())
    expect(result.current.dialog).toMatchObject({ isOpen: true, row: 'secret' })
})

test('the end of an old dialog does not take the row of the next one', () => {
    const result = renderDialogs()
    act(() => result.current.open('link', 'first'))
    act(() => result.current.close())
    const { dropRow } = result.current
    act(() => result.current.open('link', 'second'))
    act(() => result.current.close())
    act(() => dropRow())
    expect(result.current.dialog.row).toBe('second')
})
