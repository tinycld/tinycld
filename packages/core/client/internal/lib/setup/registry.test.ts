import { paramToStepId, stepIdToParam } from '@tinycld/core/client/internal/lib/setup/registry'
import { expect, test } from 'vitest'

test('an id goes through the address and comes back', () => {
    expect(stepIdToParam('widgets:web-address')).toBe('widgets.web-address')
    expect(paramToStepId('widgets.web-address')).toBe('widgets:web-address')
})
