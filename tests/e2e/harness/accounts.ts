// Users that a spec makes for itself, with the admin API: the screens that invite a user come with a later lane.
import { randomBytes } from 'node:crypto'
import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import type { Page } from '@playwright/test'
import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from '../helpers'
import type { TestServer } from './test'
import { totpCode } from './totp'

export const NEW_PASSWORD = 'NewUser12345!'

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A ULID. Not `newId` of `@ferrobase/client`: Node does not find the packages that its module imports. */
function newId(): string {
    const digits = (value: bigint, count: number) =>
        Array.from({ length: count }, (_, index) => {
            const shift = BigInt(5 * (count - 1 - index))
            return CROCKFORD[Number((value >> shift) & 31n)]
        }).join('')
    return `${digits(BigInt(Date.now()), 10)}${digits(BigInt(`0x${randomBytes(10).toString('hex')}`), 16)}`
}

const authOf = ({ url }: TestServer): Auth =>
    createAuth({ url, storage: memoryStorage(), plainStorage: memoryStorage() })

async function owner(server: TestServer): Promise<Auth> {
    const auth = authOf(server)
    await auth.signIn(TEST_USER_EMAIL, TEST_USER_PASSWORD)
    return auth
}

export interface Invite extends LinkPaths {
    id: string
    email: string
    token: string
}

interface LinkPaths {
    /** The path of the link in the mail: the page of the server that offers the app and the browser. */
    openPath: string
    /** The path of the page of the app, with the token. */
    path: string
}

/** The link of the server has no port (`global-setup.ts`), so a spec opens a path on the address of its server. */
function pathsOf(link: string | null, page: string): LinkPaths {
    if (link === null) throw new Error('the server gave no link')
    const { pathname, hash } = new URL(link)
    return { openPath: `${pathname}${hash}`, path: `${page}${hash}` }
}

export async function inviteAsOwner(server: TestServer, role: string): Promise<Invite> {
    const id = newId()
    const email = `${id.toLowerCase()}@example.com`
    const { invite } = await (await owner(server)).admin.invite({ id, email, role })
    return { id, email, token: invite.token, ...pathsOf(invite.link, '/a/accept-invite') }
}

/** Fills the two fields of a form that sets a password, and sends it. */
export async function setPassword(page: Page, password: string): Promise<void> {
    await page.getByTestId('password').fill(password)
    await page.getByTestId('confirmPassword').fill(password)
    await page.getByTestId('password-submit').click()
}

/** Fills the page of an invite link and sends it. */
export async function acceptInvite(page: Page): Promise<void> {
    await page.getByTestId('name').fill('Invited User')
    await setPassword(page, NEW_PASSWORD)
}

/** Ends each session of the user on the server. A browser keeps its cookie, which the server then refuses. */
export async function endSessionsOf(server: TestServer, userId: string): Promise<void> {
    await (await owner(server)).admin.signOut(userId)
}

/** The username of the user with this email. */
export async function usernameOf(server: TestServer, email: string): Promise<string | null> {
    const { users } = await (await owner(server)).admin.users({ limit: 100 })
    const user = users.find(row => row.email === email)
    if (user === undefined) throw new Error('the server has no user with this email')
    return user.username
}

/** The seeded owner invites, and a manager gives only a role below its own. A second owner is `admin@tinycld.org`. */
export type NewMemberRole = 'admin' | 'member' | 'guest'

export interface NewMember {
    id: string
    email: string
    password: string
}

/**
 * A user of one test, who has a password. It runs in Node with sessions of its own, so no page changes its user. A spec
 * takes the fixture `newMember`; this is for a server that the spec started with `startSecondServer`.
 *
 * A server permits 30 invites and reset links in 15 minutes, for all specs of a worker together (G26).
 */
export async function newMemberOf(
    server: TestServer,
    role: NewMemberRole = 'member'
): Promise<NewMember> {
    const { id, email, token } = await inviteAsOwner(server, role)
    await authOf(server).acceptInvite(token, 'New User', NEW_PASSWORD)
    return { id, email, password: NEW_PASSWORD }
}

/** A new user with a second factor. The code of the current time step is used. */
export async function userWithTotp(server: TestServer) {
    const { email, token } = await inviteAsOwner(server, 'member')
    const auth = authOf(server)
    await auth.acceptInvite(token, 'New User', NEW_PASSWORD)
    const { secret } = await auth.startMfaEnrol()
    const { recoveryCodes } = await auth.confirmMfaEnrol(totpCode(secret))
    return { email, password: NEW_PASSWORD, secret, recoveryCodes }
}

/** A password reset link of a new user. */
export async function resetLinkAsOwner(server: TestServer): Promise<LinkPaths & { email: string }> {
    const { id, email } = await newMemberOf(server)
    const auth = await owner(server)
    await auth.reauth({ password: TEST_USER_PASSWORD })
    const { link } = await auth.admin.passwordResetLink(id)
    return { email, ...pathsOf(link, '/a/reset-password') }
}

/** Each user of the server then needs a second factor. Only for a server that the spec started for itself. */
export async function requireMfa(server: TestServer): Promise<void> {
    const auth = authOf(server)
    await auth.signIn('admin@tinycld.org', 'AdminPass1234!')
    await auth.reauth({ password: 'AdminPass1234!' })
    await auth.admin.updateSettings({ requireMfa: true })
}
