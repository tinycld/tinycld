import { eventFacts, eventName } from '@tinycld/core/client/internal/lib/audit/auth-event-text'
import { expect, test } from 'vitest'

test.each([
    ['operator.settings.set', 'Server setting changed'],
    ['operator.settings.removed', 'Server setting removed'],
    ['operator.settings.api_token_step_up', 'Rule for server changes with API tokens changed'],
    ['operator.secrets.set', 'Server secret set'],
    ['operator.secrets.removed', 'Server secret removed'],
    ['operator.mfa.set', 'Two-step verification requirement changed'],
    ['operator.packages.auto_upgrade', 'Automatic update of apps'],
])('%s has a text', (event, text) => {
    expect(eventName(event)).toBe(text)
})

test.each([
    [
        'a change of a setting',
        { key: 'upgrades.auto', old: 'off', value: 'on', outcome: 'ok' },
        'Setting: Automatic updates · off → on',
    ],
    [
        'a setting with no name in the app',
        { key: 'mail.from', old: null, value: 'a@example.com' },
        'Setting: mail.from · a@example.com',
    ],
    [
        'a setting whose value is not in the log',
        { key: 'mail.smtp.host', changed: true },
        'Setting: mail.smtp.host',
    ],
    ['the requirement on', { value: true }, 'On'],
    [
        'a refused change',
        { key: 'upgrades.window', outcome: 'forbidden' },
        'Setting: Time of the automatic updates · Refused',
    ],
])('the facts of %s', (_name, detail, text) => {
    expect(eventFacts({ detail })).toBe(text)
})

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
