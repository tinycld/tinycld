// Many rules past the server. A call or a transaction of the server has a limit of real time, so a setup that uses them
// depends on the speed of the machine.

import { newId } from '@ferrobase/client'
import { type TestServer, withDatabase } from '@tinycld/core/server/internal/test-server'

/** One copy of the rule for each owner. Each copy gets `secrets` secrets. Gives the ids of the copies. */
export function copyRule(
    server: TestServer,
    id: string,
    owners: readonly string[],
    secrets = 0
): string[] {
    const ids = owners.map(() => newId())
    withDatabase(server, database => {
        database.exec(
            'CREATE TEMP TABLE one AS SELECT * FROM core_rules WHERE false; BEGIN IMMEDIATE'
        )
        database.prepare('INSERT INTO one SELECT * FROM core_rules WHERE id = ?').run(id)
        const change = database.prepare('UPDATE one SET id = ?, owner = ?')
        const add = database.prepare('INSERT INTO core_rules SELECT * FROM one')
        const addSecret = database.prepare(
            'INSERT INTO core_rule_secrets (id, rule, action_uid, value) VALUES (?, ?, ?, ?)'
        )
        for (const [index, owner] of owners.entries()) {
            const copy = ids[index] ?? ''
            change.run(copy, owner)
            add.run()
            for (let secret = 0; secret < secrets; secret++) {
                addSecret.run(newId(), copy, `copy${secret}`, 's3cret')
            }
        }
        database.exec('COMMIT')
    })
    return ids
}

/** The number of rules of the person, and of their secrets, for each scope and state. */
export function numbersOfRules(server: TestServer, owner: string) {
    const found = withDatabase(server, database =>
        database
            .prepare(
                `SELECT r.scope, r.enabled, count(DISTINCT r.id) AS rules, count(s.id) AS secrets
                FROM core_rules r LEFT JOIN core_rule_secrets s ON s.rule = r.id
                WHERE r.owner = ? GROUP BY 1, 2 ORDER BY 1, 2`
            )
            .all(owner)
    )
    return Object.fromEntries(
        found.map(({ scope, enabled, rules, secrets }) => [
            `${scope} ${enabled ? 'on' : 'off'}`,
            [Number(rules), Number(secrets)],
        ])
    )
}
