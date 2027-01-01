// Users that a spec makes for itself, with the admin API. `createInvitedUser` of `helpers.ts` goes through the screens.
import { randomBytes, randomUUID } from 'node:crypto'
import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import type { Page } from '@playwright/test'
import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from '../helpers'
import type { TestServer } from './test'
import { totpCode } from './totp'

export const NEW_PASSWORD = 'NewUser12345!'

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A ULID for a new user. Not `newId` of `@ferrobase/client`: Node does not find the packages that its module imports. */
export function newUserId(): string {
    const digits = (value: bigint, count: number) =>
        Array.from({ length: count }, (_, index) => {
            const shift = BigInt(5 * (count - 1 - index))
            return CROCKFORD[Number((value >> shift) & 31n)]
        }).join('')
    return `${digits(BigInt(Date.now()), 10)}${digits(BigInt(`0x${randomBytes(10).toString('hex')}`), 16)}`
}

let addresses = 0

/**
 * The next address of 198.18.0.0/15, the range for tests of networks. The server counts invites and reset links for each
 * client address, and the specs of a worker need more than its limit. `test.ts` gives one to each browser context too.
 */
export function nextAddress(): string {
    addresses = (addresses + 1) % 2 ** 17
    return `198.${18 + (addresses >> 16)}.${(addresses >> 8) & 255}.${addresses & 255}`
}

const authOf = (server: TestServer): Auth =>
    createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
        fetch: (input, init) => server.fetchFrom(nextAddress(), input, init),
    })

const MAIL_LIMIT_TEXT = [
    'The test server refused this call: it takes 30 requests in 15 minutes from one client address, and 3 in an hour for one email address.',
    'It counts each invite, reset link, reset request, email verification, email change and sign-in code, of all specs of the worker.',
    "Ways out: an account of the seed; users in a seed environment, with test.use({ seedEnv: 'test-<word>' }); a server of its own, with startSecondServer().",
].join('\n')

/** Runs a call that the server counts as a mail. The error of the limit alone does not say what a spec can do. */
export async function withMailLimitText<T>(call: () => Promise<T>): Promise<T> {
    try {
        return await call()
    } catch (error) {
        const isLimit = error instanceof Error && 'code' in error && error.code === 'rate_limited'
        if (!isLimit) throw error
        throw new Error(`${MAIL_LIMIT_TEXT}\n${error.message}`, { cause: error })
    }
}

/** A user on a device with no page, such as the native app: it can call what only that app calls. */
export async function signInOnDevice(server: TestServer, { email, password }: NewMember) {
    const auth = authOf(server)
    await auth.signIn(email, password)
    return auth
}

async function signInOwner(server: TestServer): Promise<Auth> {
    const auth = authOf(server)
    await auth.signIn(TEST_USER_EMAIL, TEST_USER_PASSWORD)
    return auth
}

const owners = new WeakMap<TestServer, Promise<Auth>>()

// False for each failure: the next sign-in then gives the error of a server that does not answer
const hasSession = (owner: Promise<Auth>): Promise<boolean> =>
    owner
        .then(auth => auth.listSessions())
        .then(
            () => true,
            () => false
        )

/**
 * The seeded owner, with one session for each server, so that a spec does not add a session at each call. A page can end
 * that session ("Sign out everywhere"): the next call then makes a new one.
 */
export async function ownerOf(server: TestServer): Promise<Auth> {
    const kept = owners.get(server)
    if (kept !== undefined && (await hasSession(kept))) return kept
    const current = owners.get(server)
    // Another call can make the new session during the check
    if (current !== undefined && current !== kept) return current
    const owner = signInOwner(server)
    owners.set(server, owner)
    return owner
}

/**
 * Gives a user a level in a package, as the owner, with no screen: a setup for a spec of something else.
 * `package-access.spec.ts` chooses it in the drawer of the member.
 */
export async function setPackageAccess(
    server: TestServer,
    user: string,
    pkg: string,
    access: 'full' | 'readonly' | 'none'
): Promise<void> {
    const auth = await ownerOf(server)
    const row = { id: newUserId(), user, pkg, access }
    const response = await auth.fetch('/api/ferrobase/v1/records/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify({ ops: [{ op: 'insert', collection: 'core/org_pkg_access', row }] }),
    })
    if (!response.ok) throw new Error(`The access was not saved: ${await response.text()}`)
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

/** The paths of a link of the server, which a spec opens on the address of its server. */
function pathsOf(link: string | null, page: string): LinkPaths {
    if (link === null) throw new Error('the server gave no link')
    const { pathname, hash } = new URL(link)
    return { openPath: `${pathname}${hash}`, path: `${page}${hash}` }
}

export async function inviteAsOwner(server: TestServer, role: string): Promise<Invite> {
    const id = newUserId()
    const email = `${id.toLowerCase()}@example.com`
    const { admin } = await ownerOf(server)
    const { invite } = await withMailLimitText(() => admin.invite({ id, email, role }))
    return { id, email, token: invite.token, ...pathsOf(invite.link, '/a/accept-invite') }
}

/** Fills the two fields of a form that sets a password, and sends it. */
export async function setPassword(page: Page, password: string): Promise<void> {
    await page.getByTestId('password').fill(password)
    await page.getByTestId('confirmPassword').fill(password)
    await page.getByTestId('password-submit').click()
}

/** Fills the page of an invite link and sends it. */
export async function acceptInvite(page: Page, name = 'Invited User'): Promise<void> {
    await page.getByTestId('name').fill(name)
    await setPassword(page, NEW_PASSWORD)
}

/** Ends each session of the user on the server. A browser keeps its cookie, which the server then refuses. */
export async function endSessionsOf(server: TestServer, userId: string): Promise<void> {
    await (await ownerOf(server)).admin.signOut(userId)
}

/** The username of the user with this email. */
export async function usernameOf(server: TestServer, email: string): Promise<string | null> {
    return (await userOf(await ownerOf(server), email)).username
}

/** Reads all pages: the server of a worker can have more users than one page. */
async function userOf({ admin }: Awaited<ReturnType<typeof ownerOf>>, email: string) {
    let after: string | undefined
    do {
        const page = await admin.users({ after, limit: 100 })
        const user = page.users.find(row => row.email === email)
        if (user !== undefined) return user
        after = page.next ?? undefined
    } while (after !== undefined)
    throw new Error('the server has no user with this email')
}

/** Disables a user, who then cannot sign in. The user stays in the lists of a manager. */
export async function disableUser(server: TestServer, userId: string): Promise<void> {
    await (await ownerOf(server)).admin.update(userId, { disabled: true })
}

/** Takes `disableUser` back. */
export async function enableUser(server: TestServer, userId: string): Promise<void> {
    await (await ownerOf(server)).admin.update(userId, { disabled: false })
}

/** Gives a user another role, as another manager does at the same time. */
export async function changeRole(
    server: TestServer,
    userId: string,
    role: NewMemberRole
): Promise<void> {
    await (await ownerOf(server)).admin.update(userId, { role })
}

/** Deletes the user with this email. The row stays in `users`, with no email. */
export async function deleteUser(server: TestServer, email: string): Promise<void> {
    const auth = await ownerOf(server)
    const user = await userOf(auth, email)
    await auth.reauth({ password: TEST_USER_PASSWORD })
    await auth.admin.remove(user.id)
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
 * The user stays in the database of the worker, so a spec must not count the users of a shared server.
 */
export async function newMemberOf(
    server: TestServer,
    role: NewMemberRole = 'member'
): Promise<NewMember> {
    const { id, email, token } = await inviteAsOwner(server, role)
    await authOf(server).acceptInvite(token, 'New User', NEW_PASSWORD)
    return { id, email, password: NEW_PASSWORD }
}

async function enrolTotp(auth: Auth) {
    const { secret } = await auth.startMfaEnrol()
    const { recoveryCodes } = await auth.confirmMfaEnrol(totpCode(secret))
    return { secret, recoveryCodes }
}

/** A new user with a second factor. The code of the current time step is used. */
export async function userWithTotp(server: TestServer) {
    const { email, token } = await inviteAsOwner(server, 'member')
    const auth = authOf(server)
    await auth.acceptInvite(token, 'New User', NEW_PASSWORD)
    return { email, password: NEW_PASSWORD, ...(await enrolTotp(auth)) }
}

/**
 * Gives a user a second factor from a session of its own. A page that is signed in as this user stays signed in, and its
 * next request that needs a proof gets `reauth_required`. The code of the current time step is used.
 */
export async function addTotp(
    server: TestServer,
    { email, password }: { email: string; password: string }
) {
    const auth = authOf(server)
    await auth.signIn(email, password)
    return enrolTotp(auth)
}

/** A second session of the user, which no page has. */
export async function signInElsewhere(
    server: TestServer,
    { email, password }: { email: string; password: string }
): Promise<void> {
    await authOf(server).signIn(email, password)
}

/** The header of a request as the user, for a route that no page calls. */
export async function authorizationOf(
    server: TestServer,
    { email, password }: { email: string; password: string }
): Promise<{ authorization: string }> {
    const auth = authOf(server)
    await auth.signIn(email, password)
    return { authorization: `Bearer ${await auth.accessToken()}` }
}

/** The person who manages the server works as the user, which gives the user a session that they did not start. */
export async function impersonate(server: TestServer, userId: string): Promise<void> {
    const auth = authOf(server)
    await auth.signIn('admin@tinycld.org', 'AdminPass1234!')
    await auth.reauth({ password: 'AdminPass1234!' })
    await auth.impersonate(userId)
}

/** Changes the name of a user from a session of its own, as another device does. */
export async function renameElsewhere(
    server: TestServer,
    { email, password }: { email: string; password: string },
    name: string
): Promise<void> {
    const auth = authOf(server)
    await auth.signIn(email, password)
    await auth.updateProfile({ name })
}

/** A password reset link of a new user. */
export async function resetLinkAsOwner(server: TestServer): Promise<LinkPaths & { email: string }> {
    const { id, email } = await newMemberOf(server)
    const auth = await ownerOf(server)
    await auth.reauth({ password: TEST_USER_PASSWORD })
    const { link } = await withMailLimitText(() => auth.admin.passwordResetLink(id))
    return { email, ...pathsOf(link, '/a/reset-password') }
}

/** Each user of the server then needs a second factor. Only for a server that the spec started for itself. */
export async function requireMfa(server: TestServer): Promise<void> {
    const auth = authOf(server)
    await auth.signIn('admin@tinycld.org', 'AdminPass1234!')
    await auth.reauth({ password: 'AdminPass1234!' })
    await auth.admin.updateSettings({ requireMfa: true })
}
