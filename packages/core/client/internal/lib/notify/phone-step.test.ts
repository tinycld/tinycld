import { phoneStepOf } from '@tinycld/core/client/internal/lib/notify/phone-step'
import { expect, test } from 'vitest'

test.each([
    ['ask', 'waiting', 'Turn on'],
    ['blocked', 'registered', 'Open settings'],
    ['on', 'failed', 'Try again'],
    ['on', 'removed', 'Turn on'],
    ['on', 'waiting', undefined],
    ['on', 'registered', undefined],
] as const)('with the permission "%s" and the phone "%s", the button is %s', (permission, registration, label) => {
    expect(phoneStepOf(permission, registration)?.button?.label).toBe(label)
})

test('only a registered phone says that it shows the notifications', () => {
    const says = (['waiting', 'registered', 'failed', 'removed'] as const).filter(registration =>
        phoneStepOf('on', registration)?.text.includes('shows your notifications')
    )
    expect(says).toEqual(['registered'])
    expect(phoneStepOf('unknown', 'waiting')).toBeNull()
})
