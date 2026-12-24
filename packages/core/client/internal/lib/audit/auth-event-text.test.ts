import { eventFacts } from '@tinycld/core/client/internal/lib/audit/auth-event-text'
import { expect, test } from 'vitest'

// No spec makes so many failed sign-ins that the server counts them in one event
test('an event for many failed sign-ins says how many there were', () => {
    expect(eventFacts({ detail: { name: 'anna', count: 12 } })).toBe('Name: anna · Count: 12')
})

test('a detail that is not in the list does not show', () => {
    expect(eventFacts({ detail: { method: 'password', session: 'one', count: null } })).toBe(
        'Method: password'
    )
})
