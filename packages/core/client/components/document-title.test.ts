// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import type { ReactNode } from 'react'
import { Platform } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

const useOrgInfo = vi.hoisted(() =>
    vi.fn(() => ({ org: { name: 'Acme', logoUrl: null, logoCrop: null } }))
)

vi.mock('@tinycld/core/client/lib/use-org-info', () => ({ useOrgInfo }))
// React puts a rendered <title> into the head
vi.mock('one', () => ({ Head: ({ children }: { children?: ReactNode }) => children }))

const webOS = Platform.OS

afterEach(() => {
    cleanup()
    Platform.OS = webOS
    useOrgInfo.mockClear()
})

it('puts the brand first by default', () => {
    render(h(DocumentTitle, { title: 'Invoice 1001', pkg: 'Gizmos' }))
    expect(document.title).toBe('TinyCld: Acme — Gizmos — Invoice 1001')
})

it('shows exactly the given title with includeBrand={false}', () => {
    render(h(DocumentTitle, { title: 'Invoice 1001 from Acme', includeBrand: false }))
    expect(document.title).toBe('Invoice 1001 from Acme')
})

// A device has no tab, so the title must not be a reason for a request
it('renders nothing on native, and does not read the organization', () => {
    Platform.OS = 'ios'
    const { container } = render(h(DocumentTitle, { title: 'Connect', includeOrg: false }))
    expect(container.firstChild).toBeNull()
    expect(useOrgInfo).not.toHaveBeenCalled()
})
