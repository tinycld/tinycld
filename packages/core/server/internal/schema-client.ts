/**
 * For a rule test of core. `clients = testClients(server)` in `beforeAll`, `await clients.signIn('member')`
 * for a user of each role, and `clients.close()` in `afterAll`. Then `insert(member, 'settings', row)` and
 * `rows(member, 'settings')` take the name of a collection of core. A refusal matches `denied` (a rule),
 * `unseen` (the user cannot read the row) or `taken` (a unique index or an id).
 */
import type { Connection, Row } from '@ferrobase/client'
import { connectAs, type TestServer } from '@tinycld/core/server/internal/test-server'

export type Role = 'owner' | 'admin' | 'member' | 'guest'

export interface Client {
    id: string
    connection: Connection
}

export function testClients(server: TestServer) {
    const connections: Connection[] = []
    return {
        async signIn(role: Role): Promise<Client> {
            const user = await server.signIn({ role })
            const connection = await connectAs(server, user)
            connections.push(connection)
            return { id: user.id, connection }
        },
        close() {
            for (const connection of connections) connection.close()
        },
    }
}

// The client refuses an object in a field that it does not know as json. The server checks the types.
const anyField = (values: Row) => ({ jsonFields: new Set(Object.keys(values)) })

/** `row` has its `id`: make it with `newId()`. */
export async function insert<T extends Row>({ connection }: Client, name: string, row: T) {
    await connection.write([{ op: 'insert', collection: `core/${name}`, row }], anyField(row))
    return row
}

export const update = ({ connection }: Client, name: string, id: string, set: Row) =>
    connection.write([{ op: 'update', collection: `core/${name}`, id, set }], anyField(set))

export const remove = ({ connection }: Client, name: string, id: string) =>
    connection.write([{ op: 'delete', collection: `core/${name}`, id }])

export const rows = (client: Client, name: string) => rowsAt(client, `core/${name}`)

/** The rows that the server gives to this user. `address` is `users`, or `<package>/<collection>`. */
export function rowsAt({ connection }: Client, address: string): Promise<Row[]> {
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
