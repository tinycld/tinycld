import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const app = resolve(import.meta.dirname, '../../..')
const binary = process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase')
const configured = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'))

const accounts = [
    {
        email: 'user@tinycld.org',
        username: 'tester',
        name: 'Test User',
        role: 'owner',
        superuser: false,
        password: 'TestUser1234!',
    },
    {
        email: 'collaborator@tinycld.org',
        username: 'collaborator',
        name: 'Collaborator Tester',
        role: 'member',
        superuser: false,
        password: 'TestUser1234!',
    },
    {
        email: 'admin@tinycld.org',
        username: 'admin',
        name: 'Admin',
        role: 'owner',
        superuser: true,
        password: 'AdminPass1234!',
    },
]

const signInWithPassword = (server: TestServer, name: string, password: string) =>
    server.fetch('/api/auth/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password }),
    })

const utcDay = () => new Date().toISOString().slice(0, 10)

describe.each(['test', 'dev', 'test-x'])('the environment %s', env => {
    let server: TestServer
    let days: string[]

    beforeAll(async () => {
        const before = utcDay()
        server = await startCoreServer(env, { 'seed.clock': configured.ferrobase.seed.clock })
        days = [before, utcDay()]
    })

    afterAll(async () => {
        await server?.stop()
    })

    // The seeds of the packages take their dates from this day. `package.json` sets it: the default of Ferrobase is a day of 2026
    test('the day of the seed is the UTC day of now', () => {
        // The harness starts its servers with another day (G142), so this test asks for the one of `package.json`
        expect(configured.ferrobase.seed).toEqual({ clock: 'today' })
        expect(days).toContain(server.seed?.day)
        expect(server.seed?.utcOffsetMinutes).toBe(0)
    })

    test.each(accounts)('$email has its values and its password', async account => {
        const { password, ...values } = account
        const { id } = await server.signInAs(account.email)
        expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
        const answer = await signInWithPassword(server, account.email, password)
        expect(answer.status).toBe(200)
        expect((await answer.json()).user).toMatchObject({ id, ...values })
    })
})

describe('the environment firstrun', () => {
    let server: TestServer

    beforeAll(async () => {
        server = await startCoreServer('firstrun')
    })

    afterAll(async () => {
        await server?.stop()
    })

    test.each(accounts)('has no $email', async ({ email }) => {
        await expect(server.signInAs(email)).rejects.toThrow(/answered 404/)
    })

    test('has no user but the one that this test makes', async () => {
        const reader = await server.signIn({ role: 'owner' })
        const answer = await reader.fetch('/api/auth/admin/users')
        expect(answer.status).toBe(200)
        const { users } = await answer.json()
        expect(users.map((user: { id: string }) => user.id)).toEqual([reader.id])
    })
})

describe('the command `ferrobase seed`', () => {
    let data: string

    beforeEach(() => {
        data = mkdtempSync(join(tmpdir(), 'tinycld-seed-'))
    })

    afterEach(() => {
        vi.unstubAllEnvs()
        rmSync(data, { recursive: true, force: true })
    })

    const ferrobase = (args: string[], input = '') =>
        spawnSync(binary, [...args, '--app', app, '--data', data], {
            input,
            encoding: 'utf8',
            env: { ...process.env, FERROBASE_HTTP_PUBLIC_URL: 'http://127.0.0.1' },
        })

    const seed = (env: string) => ferrobase(['seed', '--env', env])

    const createPerson = (email: string) => {
        const person = ['--email', email, '--role', 'owner', '--password-stdin']
        const made = ferrobase(['auth', 'create-user', ...person], 'a long password of a person\n')
        expect(made.status, made.stderr).toBe(0)
    }

    // The second run sets the seeded accounts back with updates, which are not of the kind `seed` for the limit of the seats
    test('a second run enables a seeded account while others use each seat', () => {
        vi.stubEnv('FERROBASE_PKG_CORE_MAX_USERS', '3')
        const run = () => {
            const { status, stderr } = seed('test')
            expect(status, stderr).toBe(0)
        }
        const isDisabled = () => {
            const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
            try {
                return database
                    .prepare('SELECT disabled FROM users WHERE email = ?')
                    .get('collaborator@tinycld.org')
            } finally {
                database.close()
            }
        }
        run()
        const disabled = ferrobase(['auth', 'disable', '--user', 'collaborator@tinycld.org'])
        expect(disabled.status, disabled.stderr).toBe(0)
        expect(isDisabled()).toEqual({ disabled: 1 })
        createPerson('person@example.test')
        run()
        expect(isDisabled()).toEqual({ disabled: 0 })
    })

    // Not with a server: its start takes more than ten times as long, and the refusal is the same
    test.each([
        'production',
        'demo',
        'testing',
    ])('refuses the environment %s, and says which names are permitted', env => {
        const refused = seed(env)
        expect(refused.status).toBe(1)
        expect(refused.stderr).toContain(
            `the seed of core has no environment "${env}": use test, dev, firstrun or test-<word>`
        )
    })

    test('refuses a database that has users and no seeded account', () => {
        // This seed makes the tables and no user
        const empty = seed('firstrun')
        expect(empty.status, empty.stderr).toBe(0)
        createPerson('person@example.test')
        const refused = seed('dev')
        expect(refused.status).toBe(1)
        expect(refused.stderr).toContain(
            'the seed of core does not add its test accounts to a database that has users'
        )
    })

    /** The rows of the web forms in the database, from its tables: the command starts no server. */
    function formRows() {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
        try {
            const all = (table: string) => database.prepare(`SELECT * FROM "${table}"`).all()
            return {
                forms: all('core_forms'),
                publications: all('core_form_publications'),
                submissions: all('core_form_submissions'),
                files: all('core_form_submission_files'),
            }
        } finally {
            database.close()
        }
    }

    // Other specs of core must not see these rows
    test.each(['test', 'dev', 'test-x'])('the environment %s has no web form', env => {
        const { status, stderr } = seed(env)
        expect(status, stderr).toBe(0)
        expect(formRows()).toEqual({ forms: [], publications: [], submissions: [], files: [] })
    })

    /** The rows of the branding in the database, as `formRows`. */
    function brandingRows() {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
        try {
            return database.prepare('SELECT id, name FROM "core_org_branding"').all()
        } finally {
            database.close()
        }
    }

    // A name means that somebody set the organization up
    test.each([
        ['test', 'Test Organization'],
        ['dev', 'Test Organization'],
        ['test-x', 'Test Organization'],
        ['test-setup', null],
        ['test-setup-alone', null],
        ['firstrun', null],
    ])('the environment %s has the organization name %s', (env, name) => {
        const { status, stderr } = seed(env)
        expect(status, stderr).toBe(0)
        expect(brandingRows()).toEqual(name === null ? [] : [{ id: ORG_ROW_ID, name }])
    })

    test('the environment test-setup-alone has only the owner', () => {
        const { status, stderr } = seed('test-setup-alone')
        expect(status, stderr).toBe(0)
        const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
        try {
            const users = database.prepare('SELECT email, role, superuser FROM users').all()
            // With no superuser, the server asks for its first owner
            expect(users).toEqual([{ email: 'user@tinycld.org', role: 'owner', superuser: 1 }])
        } finally {
            database.close()
        }
    })

    /** As a user of the app, who can change the name between two runs of the seed. */
    function renameOrganization(name: string) {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'))
        try {
            database.prepare('UPDATE "core_org_branding" SET name = ?').run(name)
        } finally {
            database.close()
        }
    }

    test('a run of another environment keeps the organization and its changed name', () => {
        const run = (env: string) => {
            const { status, stderr } = seed(env)
            expect(status, `${env}: ${stderr}`).toBe(0)
        }
        run('dev')
        renameOrganization('Harbor Dental')
        // Each run twice: the second one must neither delete nor set back the row
        for (const env of ['dev', 'dev', 'test', 'test']) {
            run(env)
            expect(brandingRows(), env).toEqual([{ id: ORG_ROW_ID, name: 'Harbor Dental' }])
        }
    })

    test('a second run of `test-forms` keeps each row and each stored file', () => {
        const run = () => {
            const { status, stderr } = seed('test-forms')
            expect(status, stderr).toBe(0)
            return formRows()
        }
        const first = run()
        expect(first.submissions).toHaveLength(2)
        expect(first.files).toHaveLength(3)
        expect(run()).toEqual(first)
    })

    // The limit that the first run stored refuses a counter that grows over it
    test('a second run of `test-storage` is not refused', () => {
        for (const step of ['first', 'again']) {
            const { status, stderr } = seed('test-storage')
            expect(status, `${step}: ${stderr}`).toBe(0)
        }
    })

    test('a second run of `test-branding` keeps the logo of the organization and its file', () => {
        const run = () => {
            const { status, stderr } = seed('test-branding')
            expect(status, stderr).toBe(0)
            const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
            try {
                return {
                    rows: database.prepare('SELECT * FROM "core_org_branding"').all(),
                    files: database.prepare('SELECT id FROM _files').all(),
                }
            } finally {
                database.close()
            }
        }
        const first = run()
        expect(first.files).toHaveLength(1)
        const logo = first.files[0].id
        expect(first.rows).toMatchObject([{ id: ORG_ROW_ID, name: 'Test Organization', logo }])
        expect(run()).toEqual(first)
    })

    /** As a user of the app, who can ask for a new token of a link between two runs of the seed. */
    function changeLinkToken() {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'))
        try {
            database.prepare('UPDATE "core_form_publications" SET token = ?').run('c'.repeat(32))
        } finally {
            database.close()
        }
    }

    test('a second run of `test-forms` gives the link its token again', () => {
        const run = () => {
            const { status, stderr } = seed('test-forms')
            expect(status, stderr).toBe(0)
        }
        run()
        changeLinkToken()
        run()
        expect(formRows().publications).toMatchObject([
            { token: 'TestFormPublicationToken00000001' },
        ])
    })

    /** The rules, and what goes away with a rule, as `formRows`. */
    function ruleRows() {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
        try {
            const all = (sql: string) => database.prepare(sql).all()
            return {
                rules: all('SELECT id, name, scope, owner FROM "core_rules" ORDER BY id'),
                runs: all('SELECT id, rule FROM "core_rule_runs" ORDER BY id'),
                secrets: all('SELECT id, rule, value FROM "core_rule_secrets" ORDER BY id'),
            }
        } finally {
            database.close()
        }
    }

    /** As an admin of the app, who becomes the owner of an organization rule with a change of what it does. */
    function takeOrganizationRules() {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'))
        const admin = 'SELECT id FROM users WHERE email = ?'
        const take = `UPDATE "core_rules" SET owner = (${admin}) WHERE scope = 'org'`
        try {
            const { changes } = database.prepare(take).run('admin@tinycld.org')
            expect(changes).toBe(2)
        } finally {
            database.close()
        }
    }

    // No write of a seed gives a rule another owner
    test.each([
        ['test-rules', { rules: 2, secrets: 0 }],
        ['test-automation', { rules: 4, secrets: 1 }],
    ])('a second run of `%s` sets back a rule that another person owns now', (env, counts) => {
        const run = () => {
            const { status, stderr } = seed(env)
            expect(status, stderr).toBe(0)
            return ruleRows()
        }
        const first = run()
        expect(first.rules).toHaveLength(counts.rules)
        expect(first.secrets).toHaveLength(counts.secrets)
        expect(first.runs.length).toBeGreaterThan(0)
        takeOrganizationRules()
        expect(ruleRows()).not.toEqual(first)
        expect(run()).toEqual(first)
        // The rows that the second run made again are still rows of the seed
        expect(run()).toEqual(first)
    })

    test('runs again on a database that it filled, also after a person added a user', () => {
        for (const step of ['first', 'again', 'with a person']) {
            if (step === 'with a person') createPerson('person@example.test')
            const { status, stderr } = seed('dev')
            expect(status, `${step}: ${stderr}`).toBe(0)
        }
    })
})
