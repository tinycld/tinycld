import type { AuthEventName, EventRow } from '@ferrobase/client/auth/events'
import { wordsOf } from '@tinycld/core/client/internal/lib/audit/audit-text'
import { isRecord } from '@tinycld/core/client/lib/errors'

// Each event of the server, so that a new one of a later version is an error of the types
const NAMES: Record<AuthEventName, string> = {
    sign_in: 'Signed in',
    'sign_in.failed': 'Sign-in failed',
    'sign_in.failed_suppressed': 'More failed sign-ins',
    sign_out: 'Signed out',
    'sign_out.all': 'Signed out everywhere',
    'session.reuse': 'An old session key was used again',
    'session.reissue': 'Sign-in renewed again after a lost answer',
    'session.late_refresh': 'Sign-in renewed late',
    'session.expired': 'Session ended',
    'password.changed': 'Password changed',
    'password.reset': 'Password reset',
    'password.reset_link': 'Password reset link made',
    'password.set': 'Password set',
    'email.change_requested': 'Email change requested',
    'email.changed': 'Email changed',
    'email.verified': 'Email verified',
    'mfa.enabled': 'Second factor turned on',
    'mfa.disabled': 'Second factor turned off',
    'mfa.reset': 'Second factor removed',
    'mfa.recovery_used': 'Recovery code used',
    'mfa.recovery_regenerated': 'New recovery codes made',
    'mfa.required_changed': 'Rule for the second factor changed',
    'invite.created': 'Invited',
    'invite.revoked': 'Invite revoked',
    'invite.accepted': 'Invite accepted',
    'user.role_changed': 'Role changed',
    'user.disabled': 'Account disabled',
    'user.enabled': 'Account enabled',
    'user.superuser_changed': 'Server administrator changed',
    'user.deleted': 'Account deleted',
    'user.renamed': 'Username changed',
    'api_token.created': 'API token made',
    'api_token.revoked': 'API token revoked',
    'app_password.created': 'App password made',
    'app_password.revoked': 'App password revoked',
    basic_signin: 'Signed in with an app password',
    'identity.linked': 'Sign-in provider linked',
    'identity.unlinked': 'Sign-in provider removed',
    'provider.changed': 'Settings of a sign-in provider changed',
    'provider.removed': 'Settings of a sign-in provider removed',
    'impersonation.start': 'An administrator started to work as this person',
    'impersonation.stop': 'An administrator stopped working as this person',
    'key.rotated': 'Signing key changed',
    'key.master_rotated': 'Main key changed',
    'secrets.reset': 'Secrets reset',
    'secret.set': 'Secret set',
    'secret.removed': 'Secret removed',
    'setup.completed': 'Setup completed',
    'setup.locked': 'Setup locked',
    'token.cli': 'Session made on the server',
    'mail.failed': 'An email was not sent',
    'mail.dropped': 'An email was dropped',
    'operator.grant.created': 'Permission for a server change made',
    'operator.grant.used': 'Permission for a server change used',
    'operator.grant.revoked': 'Permission for a server change revoked',
    'operator.settings.set': 'Server setting changed',
    'operator.settings.removed': 'Server setting removed',
    'operator.settings.api_token_step_up': 'Rule for server changes with API tokens changed',
    'operator.secrets.set': 'Server secret set',
    'operator.secrets.removed': 'Server secret removed',
    'operator.mfa.set': 'Two-step verification requirement changed',
    'operator.packages.auto_upgrade': 'Automatic update of apps',
    'session.package_start': 'Signed in through an app',
    'user.created': 'Account made',
    'user.demo_set': 'Demo account turned on',
    'user.demo_cleared': 'Demo account turned off',
}

/** The words for an event. A server that is newer than the app can send one that the app does not know. */
export const eventName = (event: string): string =>
    Object.hasOwn(NAMES, event) ? NAMES[event as AuthEventName] : wordsOf(event)

const FACTS = ['name', 'role', 'email', 'method', 'protocol', 'reason'] as const

/** The facts whose value is a word of the server, such as `recovery_code`. A name and an email stay as they are. */
const CODES = new Set<string>(['role', 'method', 'protocol', 'reason'])

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** The settings of the server that a screen of the app writes. Another one shows with its key. */
const SETTING_NAMES: Partial<Record<string, string>> = {
    'upgrades.auto': 'Automatic updates',
    'upgrades.window': 'Time of the automatic updates',
    'upgrades.timeZone': 'Time zone of the automatic updates',
}

const REFUSED = new Set(['forbidden', 'reauth_required'])

/** The value of a setting as text, or null when the event has none. */
function valueText(value: unknown): string | null {
    if (typeof value === 'boolean') return value ? 'On' : 'Off'
    if (typeof value === 'number') return String(value)
    return isText(value) ? value : null
}

/** "old → new" for a change. An event of a setting also has `value`, and can have it with no old one. */
function changeFacts(detail: Record<string, unknown>): string[] {
    const old = valueText(detail.old)
    const value = valueText(detail.value)
    const now = value ?? valueText(detail.new)
    if (old !== null && now !== null) return [`${old} → ${now}`]
    return value === null ? [] : [value]
}

function settingFacts({ key }: Record<string, unknown>): string[] {
    return isText(key) ? [`Setting: ${SETTING_NAMES[key] ?? key}`] : []
}

/**
 * The facts of an event that help a person to read it. It is a list of what may show, because the detail can hold more, for
 * example for a person who manages the server.
 */
export function eventFacts({ detail }: Pick<EventRow, 'detail'>): string | null {
    if (!isRecord(detail)) return null
    const facts = FACTS.flatMap(key => {
        const value = detail[key]
        if (!isText(value)) return []
        return [`${wordsOf(key)}: ${CODES.has(key) ? value.replaceAll('_', ' ') : value}`]
    })
    const count = typeof detail.count === 'number' ? [`Count: ${detail.count}`] : []
    const refused = REFUSED.has(String(detail.outcome)) ? ['Refused'] : []
    const all = [...settingFacts(detail), ...changeFacts(detail), ...facts, ...count, ...refused]
    return all.join(' · ') || null
}
