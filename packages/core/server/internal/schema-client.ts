/**
 * For a rule test of core. `clients = testClients(server)` in `beforeAll`, `await clients.signIn('member')`
 * for a user of each role, and `clients.close()` in `afterAll`. Then `insert(member, 'core/settings', row)`
 * and `rows(member, 'users')` take the address of a collection. A refusal matches `denied` (a rule),
 * `unseen` (the user cannot read the row) or `taken` (a unique index or an id).
 */
import type { Connection, Row } from '@ferrobase/client'
import { connectAs, type TestServer } from '@tinycld/core/server/internal/test-server'

export type Role = 'owner' | 'admin' | 'member' | 'guest'

export interface Client {
    id: string
    connection: Connection
}

/** A client of `signIn`. A test that connects a user of its own needs no `fetch`. */
export interface SignedInClient extends Client {
    /** A request with the session of the user, for a route of the server such as `/api/files`. */
    fetch: TestServer['fetch']
}

export function testClients(server: TestServer) {
    const connections: Connection[] = []
    const emails = new Map<string, string>()
    const connected = async (user: Awaited<ReturnType<TestServer['signIn']>>) => {
        const connection = await connectAs(server, user)
        connections.push(connection)
        return { id: user.id, connection, fetch: user.fetch }
    }
    return {
        async signIn(role: Role): Promise<SignedInClient> {
            const user = await server.signIn({ role })
            const me = await (await user.fetch('/api/auth/me')).json()
            emails.set(user.id, me.user.email)
            return connected(user)
        },
        /**
         * The same user with a new session, after a test moved the clock of the server past the end of the access token.
         * The token of `signIn` is not renewed.
         */
        async signInAgain({ id, connection }: Client): Promise<SignedInClient> {
            const email = emails.get(id)
            if (email === undefined) throw new Error(`these clients did not sign in ${id}`)
            connection.close()
            return connected(await server.signInAs(email))
        },
        close() {
            for (const connection of connections) connection.close()
        },
    }
}

// The client refuses an object in a field that it does not know as json. The server checks the types.
const anyField = (values: Row) => ({ jsonFields: new Set(Object.keys(values)) })

/** `row` has its `id`: make it with `newId()`. */
export async function insert<T extends Row>({ connection }: Client, address: string, row: T) {
    await connection.write([{ op: 'insert', collection: address, row }], anyField(row))
    return row
}

export const update = ({ connection }: Client, address: string, id: string, set: Row) =>
    connection.write([{ op: 'update', collection: address, id, set }], anyField(set))

export const remove = ({ connection }: Client, address: string, id: string) =>
    connection.write([{ op: 'delete', collection: address, id }])

/** The rows that the server gives to this user. */
export function rows({ connection }: Client, address: string): Promise<Row[]> {
    return new Promise((resolve, reject) => {
        const end = connection.subscribe(
            address,
            { where: null },
            {
                onSnapshot(found) {
                    resolve(found)
                    queueMicrotask(() => end())
                },
                onDelta() {},
                onInsert() {},
                onUpdate() {},
                onDelete() {},
                onError: reject,
            }
        )
    })
}

export const denied = { code: 'rule_denied' }
export const unseen = { code: 'not_found' }
export const taken = { code: 'conflict' }
