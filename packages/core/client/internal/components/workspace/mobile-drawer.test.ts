// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { MobileDrawer } from '@tinycld/core/client/internal/components/workspace/MobileDrawer'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { afterEach, expect, it } from 'vitest'
import { h } from '../../../../../../tests/element'

const isOpen = () => useWorkspaceStore.getState().isDrawerOpen
const setOpen = (open: boolean) => act(() => useWorkspaceStore.getState().setDrawerOpen(open))

afterEach(() => {
    setOpen(false)
    cleanup()
})

// The same rule closes it for the back button of Android, which else leaves the page below an open drawer
it('closes on Escape, and leaves Escape to the page when it is closed', () => {
    const { container } = render(h(MobileDrawer, { isVisible: true }, 'sidebar'))
    setOpen(true)
    expect(container.textContent).toContain('sidebar')

    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
    expect(isOpen()).toBe(false)
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true)
})
