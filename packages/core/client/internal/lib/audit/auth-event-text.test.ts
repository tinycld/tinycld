import { eventFacts } from '@tinycld/core/client/internal/lib/audit/auth-event-text'
import { expect, test } from 'vitest'

// No spec makes so many failed sign-ins that the server counts them in one event
test('an event for many failed sign-ins says how many there were', () => {
    expect(eventFacts({ detail: { name: 'anna', count: 12 } })).toBe('Name: anna · Count: 12')
})

test('a name and an email show as they are, and the words of the server lose their _', () => {
    const detail = {
        name: 'anna_b',
        email: 'anna_b@example.com',
        role: 'super_admin',
        method: 'recovery_code',
        protocol: 'web_dav',
        reason: 'wrong_password',
    }
    expect(eventFacts({ detail })).toBe(
        'Name: anna_b · Role: super admin · Email: anna_b@example.com · Method: recovery code · Protocol: web dav · Reason: wrong password'
    )
})

test('a detail that is not in the list does not show', () => {
    expect(eventFacts({ detail: { method: 'password', session: 'one', count: null } })).toBe(
        'Method: password'
    )
})
