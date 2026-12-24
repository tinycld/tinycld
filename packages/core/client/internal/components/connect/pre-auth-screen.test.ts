// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { PreAuthScreen } from '@tinycld/core/client/internal/components/connect/PreAuthScreen'
import { useSafeAreaInsets } from 'one'
import { Text } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

afterEach(cleanup)

const paddingTopOf = (element: Element | null) =>
    element === null ? null : getComputedStyle(element).paddingTop

// An e2e test cannot show it: a page of a browser has no status bar
it.each([
    { inset: 59, frame: '59px', content: '0px' },
    { inset: 10, frame: '10px', content: '6px' },
    { inset: 0, frame: '0px', content: '16px' },
])('the content scrolls below a status bar of $inset, and not behind it', params => {
    const insets = { top: params.inset, right: 0, bottom: 0, left: 0 }
    vi.mocked(useSafeAreaInsets).mockReturnValue(insets)
    render(h(PreAuthScreen, { testID: 'frame' }, h(Text, { testID: 'text' }, 'text')))
    expect(paddingTopOf(screen.getByTestId('frame'))).toBe(params.frame)
    expect(paddingTopOf(screen.getByTestId('text').parentElement)).toBe(params.content)
})
