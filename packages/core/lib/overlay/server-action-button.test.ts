// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useConnectivityStore } from '@tinycld/core/lib/stores/connectivity-store'
import { ButtonText, ServerActionButton } from '@tinycld/core/ui/button'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

function renderSave(props: { onPress: () => void; isDisabled?: boolean }) {
    return render(h(ServerActionButton, { testID: 'save', ...props }, h(ButtonText, null, 'Save')))
}

describe('ServerActionButton', () => {
    beforeEach(() => useConnectivityStore.setState({ isOnline: true, isServerReachable: true }))
    afterEach(cleanup)

    it('acts like a plain button while changes can be saved', () => {
        const onPress = vi.fn()
        const { getByText } = renderSave({ onPress })
        fireEvent.click(getByText('Save'))
        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('is disabled offline', () => {
        useConnectivityStore.setState({ isOnline: false })
        const onPress = vi.fn()
        const { getByText } = renderSave({ onPress })
        fireEvent.click(getByText('Save'))
        expect(onPress).not.toHaveBeenCalled()
    })

    it('is disabled while the server is unreachable', () => {
        useConnectivityStore.setState({ isServerReachable: false })
        const onPress = vi.fn()
        const { getByText } = renderSave({ onPress })
        fireEvent.click(getByText('Save'))
        expect(onPress).not.toHaveBeenCalled()
    })

    it('comes back when the connection does', () => {
        useConnectivityStore.setState({ isOnline: false })
        const onPress = vi.fn()
        const { getByText } = renderSave({ onPress })
        act(() => useConnectivityStore.setState({ isOnline: true }))
        fireEvent.click(getByText('Save'))
        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('keeps its own disabled state while online', () => {
        const onPress = vi.fn()
        const { getByText } = renderSave({ onPress, isDisabled: true })
        fireEvent.click(getByText('Save'))
        expect(onPress).not.toHaveBeenCalled()
    })
})
