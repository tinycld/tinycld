import { newId } from '@ferrobase/client'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import {
    type ActingUser,
    memberActions,
    type TargetUser,
} from '@tinycld/core/shared/internal/lib/member-actions'
import { ROLE_ORDER } from '@tinycld/core/shared/lib/roles'
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

// The server is the guard. `memberActions` only keeps a control that the server refuses off the screen, so these tests
// send each request directly and compare the answers with it.

type Fetch = TestServer['fetch']
type Actor = ActingUser & { fetch: Fetch }

const JSON_TYPE = { 'content-type': 'application/json' }
const ROOT = 'admin@tinycld.org'

let addresses = 0
// The server counts the reset links and the invites of one address, and these tests need more than its limit
const nextAddress = () => `198.18.0.${++addresses % 250}`

async function start() {
    vi.stubEnv('FERROBASE_HTTP_TRUSTED_PROXY', '127.0.0.1/32')
    return startCoreServer().finally(() => vi.unstubAllEnvs())
}

/** The code of the refusal, or `ok`. */
async function send(fetch: Fetch, method: string, path: string, body?: unknown) {
    const answer = await fetch(`/api/auth/admin/users${path}`, {
        method,
        headers: { ...JSON_TYPE, 'x-forwarded-for': nextAddress() },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (answer.ok) return 'ok'
    return (await answer.json()).error.code as string
}

const change = (fetch: Fetch, id: string, patch: object) => send(fetch, 'PATCH', `/${id}`, patch)

async function superuserOf(server: TestServer): Promise<Actor> {
    const { id, fetch } = await server.signInAs(ROOT)
    return { id, role: 'owner', isSuperuser: true, fetch }
}

async function rowOf(root: Pick<Actor, 'fetch'>, id: string) {
    for (let after = ''; ; ) {
        const answer = await root.fetch(`/api/auth/admin/users?limit=100${after}`)
        const { users, next } = await answer.json()
        const row = users.find((user: { id: string }) => user.id === id)
        if (row) return { role: row.role, disabled: row.disabled, state: row.state }
        if (next === null) throw new Error(`the server has no user ${id}`)
        after = `&after=${next}`
    }
}

const KINDS = ['owner', 'admin', 'member', 'guest', 'superuser'] as const
type Kind = (typeof KINDS)[number]

describe('each role on each role', () => {
    let server: TestServer
    let root: Actor

    beforeAll(async () => {
        server = await start()
        root = await superuserOf(server)
    })
    afterAll(() => server?.stop())

    async function actorOf(kind: Kind): Promise<Actor> {
        if (kind === 'superuser') return root
        const { id, fetch } = await server.signIn({ role: kind })
        return { id, role: kind, isSuperuser: false, fetch }
    }

    /** A superuser as a target has the role of a member: only the mark protects this person. */
    async function targetOf(kind: Kind): Promise<TargetUser> {
        const isSuperuser = kind === 'superuser'
        const role = isSuperuser ? 'member' : kind
        const { id } = await server.signIn({ role })
        if (isSuperuser) expect(await change(root.fetch, id, { superuser: true })).toBe('ok')
        return { id, role, isSuperuser, state: 'active' }
    }

    const expected = (isPermitted: boolean) => (isPermitted ? 'ok' : 'forbidden')

    test.each(
        KINDS.flatMap(actor => KINDS.map(target => [actor, target] as const))
    )('%s on %s', async (actorKind, targetKind) => {
        const actor = await actorOf(actorKind)
        const target = await targetOf(targetKind)
        const { id, role } = target
        const before = await rowOf(root, id)
        const actions = memberActions(actor, target, 9)

        for (const given of ROLE_ORDER.filter(other => other !== role)) {
            const answer = await change(actor.fetch, id, { role: given })
            // The one refusal of the rule of the app: a person who manages the server is never a guest
            const isRefusedByRule =
                given === 'guest' && target.isSuperuser && actor.isSuperuser && actor.id !== id
            const wanted = isRefusedByRule
                ? 'seat_refused'
                : expected(actions.roles.includes(given))
            expect(answer, `the role ${given}`).toBe(wanted)
            if (answer === 'ok') await change(root.fetch, id, { role })
        }
        expect(await rowOf(root, id)).toEqual(before)

        const reset = await send(actor.fetch, 'POST', `/${id}/password-reset`, {})
        expect(reset, 'the reset link').toBe(expected(actions.canResetPassword))
        const mfa = await send(actor.fetch, 'POST', `/${id}/mfa-reset`)
        expect(mfa, 'the second factor').toBe(expected(actions.canResetMfa))
        const signOut = await send(actor.fetch, 'POST', `/${id}/sign-out`)
        expect(signOut, 'the sign-out').toBe(expected(actions.canSignOut))

        const disable = await change(actor.fetch, id, { disabled: true })
        expect(disable, 'disable').toBe(expected(actions.canDisable))
        if (disable !== 'ok') {
            expect(await rowOf(root, id)).toEqual(before)
            await change(root.fetch, id, { disabled: true })
        }
        const { canEnable } = memberActions(actor, { ...target, state: 'disabled' }, 9)
        const enable = await change(actor.fetch, id, { disabled: false })
        expect(enable, 'enable').toBe(expected(canEnable))

        const tryDelete = await send(actor.fetch, 'DELETE', `/${id}?dryRun=true`)
        expect(tryDelete, 'the dry run of a delete').toBe(expected(actions.canRemove))
        const remove = await send(actor.fetch, 'DELETE', `/${id}`)
        expect(remove, 'the delete').toBe(expected(actions.canRemove))
    })

    test.each(
        KINDS.filter(kind => kind !== 'superuser').flatMap(target =>
            KINDS.map(actor => [actor, target] as const)
        )
    )('%s on the open invite of %s', async (actorKind, role) => {
        const actor = await actorOf(actorKind)
        const id = newId()
        const email = `${id.toLowerCase()}@example.test`
        expect(await send(root.fetch, 'POST', '', { id, email, role })).toBe('ok')
        const target: TargetUser = { id, role, isSuperuser: false, state: 'invited' }
        const actions = memberActions(actor, target, 9)
        const again = await send(actor.fetch, 'POST', `/${id}/invite`, {})
        expect(again).toBe(expected(actions.canInviteAgain))
        // Only the accept of the invite sets the first password
        expect(actions.canResetPassword).toBe(false)
        expect(await send(actor.fetch, 'POST', `/${id}/password-reset`, {})).not.toBe('ok')
    })

    test.each(KINDS)('%s on the own account', async kind => {
        const actor = await actorOf(kind)
        const before = await rowOf(root, actor.id)
        const answers = [
            await change(actor.fetch, actor.id, { role: 'member' }),
            await change(actor.fetch, actor.id, { disabled: true }),
            await send(actor.fetch, 'POST', `/${actor.id}/password-reset`, {}),
            await send(actor.fetch, 'POST', `/${actor.id}/mfa-reset`),
        ]
        expect(answers).toEqual(answers.map(() => 'forbidden'))
        // A superuser can delete the own account here too, but this server has only one
        const remove = await send(actor.fetch, 'DELETE', `/${actor.id}`)
        expect(remove).toBe(kind === 'superuser' ? 'last_superuser' : 'forbidden')
        expect(await rowOf(root, actor.id)).toEqual(before)
    })
})

test('the organization keeps its last owner, also when a superuser asks', async () => {
    const server = await start()
    onTestFinished(() => server.stop())
    const root = await superuserOf(server)
    const { id, fetch } = await server.signIn({ role: 'admin' })
    expect(await change(root.fetch, id, { superuser: true })).toBe('ok')
    const boss: Actor = { id, role: 'admin', isSuperuser: true, fetch }

    const seeded = await server.signInAs('user@tinycld.org')
    const second: TargetUser = { id: seeded.id, role: 'owner', isSuperuser: false, state: 'active' }
    expect(memberActions(boss, second, 2).roles).toContain('member')
    expect(await change(fetch, second.id, { role: 'member' })).toBe('ok')

    // An owner who did not accept the invite does not count
    const invited = newId()
    const email = 'late@example.test'
    expect(await send(fetch, 'POST', '', { id: invited, email, role: 'owner' })).toBe('ok')

    const last: TargetUser = { id: root.id, role: 'owner', isSuperuser: true, state: 'active' }
    expect(memberActions(boss, last, 1)).toMatchObject({
        roles: [],
        canDisable: false,
        canRemove: false,
    })
    const before = await rowOf(root, root.id)
    expect(await change(fetch, root.id, { role: 'admin' })).toBe('last_owner')
    expect(await change(fetch, root.id, { disabled: true })).toBe('last_owner')
    expect(await send(fetch, 'DELETE', `/${root.id}`)).toBe('last_owner')
    expect(await rowOf(root, root.id)).toEqual(before)
    expect(await change(fetch, invited, { role: 'guest' })).toBe('ok')
})

test('a role that a user loses stops the next request of the same session', async () => {
    const server = await start()
    onTestFinished(() => server.stop())
    const root = await superuserOf(server)
    const admin = await server.signIn({ role: 'admin' })
    const member = await server.signIn({ role: 'member' })
    expect(await change(admin.fetch, member.id, { role: 'guest' })).toBe('ok')
    expect(await change(root.fetch, admin.id, { role: 'member' })).toBe('ok')
    expect(await change(admin.fetch, member.id, { role: 'member' })).toBe('forbidden')
    expect(await rowOf(root, member.id)).toMatchObject({ role: 'guest' })
})

describe('a link that was sent', () => {
    let server: TestServer
    let owner: Awaited<ReturnType<TestServer['signIn']>>

    beforeAll(async () => {
        server = await start()
        owner = await server.signIn({ role: 'owner' })
    })
    afterAll(() => server?.stop())

    async function post(path: string, body: object) {
        const answer = await owner.fetch(`/api/auth${path}`, {
            method: 'POST',
            headers: { ...JSON_TYPE, 'x-forwarded-for': nextAddress() },
            body: JSON.stringify(body),
        })
        return answer.status === 204 ? {} : answer.json()
    }

    /** The code of the refusal of a link, or undefined when it works. */
    const refusalOfInvite = async (token: string) =>
        (await post('/invite/inspect', { token })).error?.code
    const refusalOfReset = async (token: string) =>
        (await post('/password/reset/confirm', { token, password: 'ChosenByMember123!' })).error
            ?.code

    async function invite() {
        const id = newId()
        const email = `${id.toLowerCase()}@example.test`
        const answer = await post('/admin/users', { id, email, role: 'member' })
        return { id, token: answer.invite.token as string }
    }

    const newInviteToken = async (id: string) =>
        (await post(`/admin/users/${id}/invite`, {})).invite.token as string

    test('a role change ends an open invite, and the next link gives the new role', async () => {
        const { id, token } = await invite()
        expect(await refusalOfInvite(token)).toBeUndefined()
        expect(await change(owner.fetch, id, { role: 'guest' })).toBe('ok')
        expect(await refusalOfInvite(token)).toBe('invalid_token')

        const next = await newInviteToken(id)
        const accept = { token: next, name: 'Late Person', password: 'ChosenByMember123!' }
        expect(await post('/invite/accept', accept)).not.toHaveProperty('error')
        expect(await rowOf(owner, id)).toMatchObject({ role: 'guest', state: 'active' })
    })

    test('a disable ends an open invite, and an enable does not bring it back', async () => {
        const { id, token } = await invite()
        expect(await change(owner.fetch, id, { disabled: true })).toBe('ok')
        expect(await refusalOfInvite(token)).toBe('invalid_token')
        expect(await change(owner.fetch, id, { disabled: false })).toBe('ok')
        expect(await refusalOfInvite(token)).toBe('invalid_token')
        expect(await refusalOfInvite(await newInviteToken(id))).toBeUndefined()
    })

    const end = (action: string) => (id: string) =>
        send(owner.fetch, 'POST', `/${id}/${action}`, {})

    test.each([
        ['a role change', (id: string) => change(owner.fetch, id, { role: 'guest' })],
        ['a disable', (id: string) => change(owner.fetch, id, { disabled: true })],
        ['a sign-out everywhere', end('sign-out')],
        ['a reset of two-step verification', end('mfa-reset')],
        ['a newer reset link', end('password-reset')],
    ] as const)('%s ends an open reset link', async (_name, act) => {
        const { id } = await server.signIn({ role: 'member' })
        const { reset } = await post(`/admin/users/${id}/password-reset`, {})
        expect(await act(id)).toBe('ok')
        expect(await refusalOfReset(reset.token)).toBe('invalid_token')
    })

    test('an enable and a new name leave a reset link as it is', async () => {
        const { id } = await server.signIn({ role: 'member' })
        await change(owner.fetch, id, { disabled: true })
        await change(owner.fetch, id, { disabled: false })
        const { reset } = await post(`/admin/users/${id}/password-reset`, {})
        expect(await change(owner.fetch, id, { name: 'Another Name' })).toBe('ok')
        expect(await refusalOfReset(reset.token)).toBeUndefined()
    })
})

test('a disable ends the sessions of the user', async () => {
    const server = await start()
    onTestFinished(() => server.stop())
    const owner = await server.signIn({ role: 'owner' })
    const member = await server.signIn({ role: 'member' })
    expect((await member.fetch('/api/auth/me')).status).toBe(200)
    expect(await change(owner.fetch, member.id, { disabled: true })).toBe('ok')
    await untilPasses(async () => expect((await member.fetch('/api/auth/me')).status).toBe(401))
    expect(await change(owner.fetch, member.id, { disabled: false })).toBe('ok')
    expect((await member.fetch('/api/auth/me')).status).toBe(401)
})
