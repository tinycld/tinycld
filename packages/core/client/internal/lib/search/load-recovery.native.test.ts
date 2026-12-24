import { recoveryOf } from '@tinycld/core/client/internal/lib/search/load-recovery'
import { expect, test, vi } from 'vitest'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

test('a native app loads the code again', () => {
    const retry = vi.fn()
    const { label, run } = recoveryOf(retry)
    expect(label).toBe('Try again')
    run()
    expect(retry).toHaveBeenCalledOnce()
})
