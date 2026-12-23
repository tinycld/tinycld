const MAX_LENGTH = 32

// Ferrobase has the same rule, and refuses each other username
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/

export const isValidUsername = (name: string): boolean => USERNAME.test(name)

/**
 * A username for the person with this email: always a valid one, and `user` when the email gives none. Another person can
 * have it already.
 */
export function deriveUsername(email: string): string {
    const [local = ''] = email.split('@')
    const name = local
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '')
        .replace(/^[_-]+/, '')
        .slice(0, MAX_LENGTH)
    return isValidUsername(name) ? name : 'user'
}
