import { clientBuild } from '@tinycld/core/client/internal/lib/client-build'
import { expect, test, vi } from 'vitest'

const checkAfterStale = vi.hoisted(() => vi.fn(async () => ({ status: 'disabled' })))
vi.mock('@ferrobase/client/updates', () => ({ running: { updateId: 'bundle-1' }, checkAfterStale }))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

test('a version that the server refuses asks for the update, and learns if it failed on this device', () => {
    const { build, platform, onStale } = clientBuild()
    expect({ build, platform }).toEqual({ build: 'bundle-1', platform: 'ios' })
    onStale?.()
    expect(checkAfterStale).toHaveBeenCalledTimes(1)
})
