// @vitest-environment happy-dom
//
// The role can change while the app is open, and the groups of the old role must not stay.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { useOperatorGroups } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

const given = vi.hoisted(() => ({ role: 'admin', groups: ['backups'] }))
vi.mock('@tinycld/core/client/lib/use-current-role', () => ({
    useCurrentRole: () => ({ role: given.role, isAdmin: true }),
}))
vi.mock('@tinycld/core/client/lib/data-context', () => ({
    useDb: () => ({ userId: 'ada' }),
    useServerFetch: () => async () => Response.json({ user: {}, groups: given.groups, stepUp: {} }),
}))

afterEach(cleanup)

it('reads the groups again for another role', async () => {
    const client = new QueryClient()
    const wrapper = ({ children }: { children?: unknown }) =>
        h(QueryClientProvider, { client }, children as never)
    const { result, rerender } = renderHook(useOperatorGroups, { wrapper })
    await waitFor(() => expect(result.current.groups).toEqual(['backups']))
    Object.assign(given, { role: 'owner', groups: ['backups', 'packages'] })
    rerender()
    await waitFor(() => expect(result.current.groups).toEqual(['backups', 'packages']))
})
