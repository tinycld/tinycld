// A record with a long text starts its rules. The plan of the run keeps only the start of the text, and an action gets the
// full text from the row, when the row still has it and the owner of the rule may read it.

import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { MAX_STEP_TEXT } from '@tinycld/core/server/internal/automation/field-values'
import { PLANS_COST, RULES_OF_PERSON } from '@tinycld/core/server/internal/automation/limits'
import { MAX_ROW_READ } from '@tinycld/core/server/internal/automation/memory-cost'
import { DISPATCH_JOB } from '@tinycld/core/server/internal/automation/on-changes'
import { type ActionResult, STEP_JOB } from '@tinycld/core/server/internal/automation/runs'
import { copyRule } from '@tinycld/core/server/internal/automation/test-rule-rows'
import { CALL_MEMORY } from '@tinycld/core/server/internal/call-memory'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import {
    addPage,
    changeCore,
    makeScratchApp,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
    withDatabase,
} from '@tinycld/core/server/internal/test-server'
import { sizeOfRule } from '@tinycld/core/shared/internal/lib/automation/rule-size'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

const SCHEMA = `
import { and, bool, collection, defineSchema, eq, json, or, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    notes: collection({
        fields: { title: text(), body: text(), secret: text(), own: text(), extra: json(), owner: relation('users'), reader: relation('users'), is_open: bool() },
        rules: { read: row => or(eq(row.owner, user.id), eq(row.reader, user.id)) },
        fieldRules: {
            secret: { read: row => eq(row.is_open, true) },
            own: { read: row => eq(row.owner, user.id) },
        },
    }),
    entries: collection({ fields: { title: text(), answer: text() } }),
    copies: collection({
        fields: { a: text(), b: text(), c: text() },
        rules: { read: () => and(), create: () => and() },
    }),
})
`

// A text of some MiB does not fit in an answer, so the probe keeps only what the tests compare
const SERVER = `
import { db, hooks, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

const shapeOf = text => typeof text !== 'string' ? text : { length: text.length, start: text.slice(0, 3), end: text.slice(-9) }

const changes = {
    delete: id => db.delete('widgets/notes', id),
    longer: async id => db.update('widgets/notes', id, { body: (await db.get('widgets/notes', id)).body + '.' }),
    'other start': async id => {
        const { body } = await db.get('widgets/notes', id)
        await db.update('widgets/notes', id, { body: 'y' + body.slice(1) })
    },
    'other owner': async id => db.update('widgets/notes', id, { owner: (await db.find('users', { limit: 1 }))[0].id }),
    close: id => db.update('widgets/notes', id, { is_open: false }),
    nothing: () => {},
}

const ofCopy = ['a', 'b', 'c'].map(key => ({ key, label: key, type: 'text' }))

provideAutomation(
    'widgets',
    {
        triggers: [
            { id: 'note-added', label: 'Added', collection: 'widgets/notes', on: 'create', fields: ['title', 'body', 'secret'] },
            // With no function for the end of a run, so 100 runs do not make 100 more jobs
            { id: 'note-listed', label: 'Listed', collection: 'widgets/notes', on: 'create', fields: ['title', 'body', 'secret'] },
            // For two persons, and only one of them reads \`own\`
            { id: 'note-read', label: 'Read', collection: 'widgets/notes', on: 'create', fields: ['title', 'body', 'own'] },
            // Its function needs a JSON value
            { id: 'note-shared', label: 'Shared', collection: 'widgets/notes', on: 'create', fields: ['title'] },
            // As a form: the answers are no fields of the row, and the function of the trigger gives them
            { id: 'entry-sent', label: 'Sent', collection: 'widgets/entries', on: 'create', fields: ['title'] },
        ],
        actions: [
            { id: 'change', label: 'Change', kind: 'native', params: [{ key: 'how', type: 'text' }] },
            { id: 'keep', label: 'Keep', kind: 'native', params: [{ key: 'text', type: 'text' }] },
            { id: 'mark', label: 'Mark', kind: 'native', params: [{ key: 'text', type: 'text', markdown: true }] },
            { id: 'copy', label: 'Copy', kind: 'native', params: ofCopy },
            {
                id: 'make',
                label: 'Make',
                kind: 'record-op',
                collection: 'widgets/copies',
                op: { type: 'create', set: { a: { param: 'a' }, b: { param: 'b' }, c: { param: 'c' } } },
                params: ofCopy,
            },
        ],
    },
    {
        server: { db, hooks, rpc },
        schema: {
            'widgets/notes': {
                fields: {
                    title: { type: 'text' },
                    body: { type: 'text' },
                    secret: { type: 'text', hasReadRule: true },
                    own: { type: 'text', hasReadRule: true },
                    extra: { type: 'json' },
                    owner: { type: 'relation', target: 'users' },
                    reader: { type: 'relation', target: 'users' },
                    is_open: { type: 'boolean' },
                },
            },
            'widgets/entries': { fields: { title: { type: 'text' }, answer: { type: 'text' } } },
            'widgets/copies': { fields: { a: { type: 'text' }, b: { type: 'text' }, c: { type: 'text' } } },
        },
        triggers: {
            'entry-sent': {
                fields: ({ record }) => [{ key: 'answer', label: 'Answer', type: 'text', value: record.answer }],
            },
            'note-read': {
                ownerFields: ['owner', 'reader'],
                owners: record => [record.owner, record.reader],
            },
            'note-shared': {
                ownerFields: ['owner', 'extra'],
                owners: record => [record.owner, ...(record.extra?.list ?? [])],
            },
            'note-added': {
                onRun: ({ rule, record, cutFields }) =>
                    kv.set('ended:' + rule.id, { cutFields, body: shapeOf(record?.body) }),
            },
        },
        actions: {
            change: { run: async ({ params, record }) => void (await changes[params.how](record.id)) },
            copy: { run: async ({ params, write }) => void (await write(tx => tx.create('widgets/copies', params))) },
            mark: { run: async ({ rule, params }) => void (await kv.set('kept:' + rule.id, shapeOf(params.text))) },
            keep: {
                async run({ rule, params, record, cutFields, row }) {
                    const cells = Object.fromEntries((await row()).map(({ label, value }) => [label, shapeOf(value)]))
                    const ofRecord = { body: shapeOf(record.body), secret: shapeOf(record.secret) }
                    await kv.set('kept:' + rule.id, { text: shapeOf(params.text), record: ofRecord, cutFields, row: cells })
                },
            },
        },
    }
)

rpc.define('widgets.probe', async ({ op, key, id, owner, char, count, field, tail = '', title = 'a note', body, secret, own = null, reader = null, ofJson = 0 }, ctx) => {
    if (op === 'get') return kv.get(key)
    if (op === 'two') {
        const textOf = ({ char, count }) => char.repeat(count)
        return void (await ctx.admin.db.create('widgets/notes', { id, owner, title, is_open: true, body: textOf(body), secret: textOf(secret) }, { record: false }))
    }
    if (op === 'three') return void (await ctx.admin.db.transaction(async tx => {
        for (const size of [0, ofJson, 0]) {
            const extra = size === 0 ? null : { list: ['z'.repeat(size)] }
            await tx.create('widgets/notes', { owner, title, is_open: true, extra }, { record: false })
        }
    }))
    // With no record back: a large one does not fit in the call, and the write then throws \`written_not_sent\`
    if (op === 'send') return void (await ctx.admin.db.create('widgets/entries', { answer: char.repeat(count) }, { record: false }))
    const extra = ofJson === 0 ? null : { list: ['z'.repeat(ofJson)] }
    await ctx.admin.db.create('widgets/notes', { id, owner, reader, own, title, is_open: true, extra, [field]: char.repeat(count) + tail + ' the end.' }, { record: false })
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>

/** A record whose text starts with this takes time to lower-case, on the clock of the conditions. */
const TIMED = 'Step '
/** Under the time of one rule, and over the time of a person when three rules each make the text. */
const FOLD_TIME = 300

/**
 * The tests here ask what fits in the memory. A busy machine must not end their conditions, so the clock of the
 * conditions of the copy does not move with the time. It moves only when a text of `TIMED` is lower-cased: that is most
 * of the work of a condition on a long text, so a test can count it.
 */
function countConditionTime(app: ScratchApp) {
    changeCore(app, '../../shared/internal/lib/automation/evaluate.ts', [
        [
            'const PIECE = 16 * 1024\n',
            'export const folds = { made: 0 }\nconst PIECE = 16 * 1024\n',
        ],
        [
            'const lower = fold(value)\n',
            `const lower = fold(value)\n        if (textOf(value).startsWith('${TIMED}')) folds.made += 1\n`,
        ],
    ])
    const clock = `const now = () => folds.made * ${FOLD_TIME}\n`
    changeCore(app, 'automation/condition-time.ts', [
        ['import { TooSlowError }', 'import { folds, TooSlowError }'],
        ['export type ConditionTime', `${clock}export type ConditionTime`],
        ['const start = Date.now()\n', 'const start = now()\n'],
        ['spent.ms + Date.now() - start >= limit', 'spent.ms + now() - start >= limit'],
        ['spent.ms += Date.now() - start\n', 'spent.ms += now() - start\n'],
    ])
}

beforeAll(async () => {
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_CALL_MEMORY_MB', String(CALL_MEMORY))
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '0')
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    countConditionTime(app)
    // The probe is the code of a package with full authority in a call
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
}, 120_000)

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    vi.unstubAllEnvs()
})

// A test that failed can leave a job that waits, and then each later test would fail with it
afterEach(({ task }) => settleJobs(server, { expected: () => task.result?.state === 'fail' }))

const probe = (client: SignedInClient, args: Row) =>
    client.connection.call('widgets.probe', args) as Promise<Row | null>

const endsWith = (field: string, value: string) => ({
    match: 'all',
    groups: [{ match: 'all', conditions: [{ field, op: 'contains', value }] }],
})

const keep = (field: string) => ({
    uid: 'b',
    ref: 'widgets:keep',
    params: { text: `{{${field}}}` },
})
const change = (how: string) => ({ uid: 'a', ref: 'widgets:change', params: { how } })

async function addRule(client: SignedInClient, values: Row) {
    const id = newId()
    await insert(client, 'core/rules', {
        id,
        name: 'rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: 'widgets:note-added',
        conditions: { match: 'all', groups: [] },
        ...values,
    })
    return id
}

async function addNote(
    client: SignedInClient,
    text: {
        char: string
        count: number
        tail?: string
        title?: string
        ofJson?: number
        own?: string
        reader?: string
    },
    field = 'body'
) {
    await probe(client, { op: 'add', id: newId(), owner: client.id, field, ...text })
    await settleJobs(server)
}

type Run = Row & { matched: boolean; error: string | null; results: ActionResult[] }

async function runOf(client: SignedInClient, rule: string) {
    const runs = (await rows(client, 'core/rule_runs')) as Run[]
    const [run, ...more] = runs.filter(run => run.rule === rule)
    expect(more).toEqual([])
    return run
}

const keptOf = (client: SignedInClient, rule: string) =>
    probe(client, { op: 'get', key: `kept:${rule}` })

const MIB = 1024 * 1024
/** The most characters that an action gets. */
const MOST = MAX_STEP_TEXT / 2
const KEPT_BYTES = 64 * 1024

test.each([
    { what: 'Latin', char: 'x', bytes: 1 },
    { what: 'not Latin', char: '漢', bytes: 3 },
])('the largest text for an action, $what, starts its rule, and the action gets all of it', async given => {
    const { char, bytes } = given
    const member = await clients.signIn('member')
    const actions = [change('nothing'), keep('body')]
    const rule = await addRule(member, { conditions: endsWith('body', 'the end'), actions })
    const other = await addRule(member, { conditions: endsWith('body', 'not there'), actions })
    const count = MOST - ' the end.'.length
    await addNote(member, { char, count })

    expect(await runOf(member, rule)).toMatchObject({
        matched: true,
        error: null,
        results: [{ status: 'ok' }, { status: 'ok' }],
    })
    expect(await runOf(member, other)).toMatchObject({ matched: false, error: null, results: [] })
    const full = { length: count + 9, start: char.repeat(3), end: ' the end.' }
    const kept = Math.floor(KEPT_BYTES / bytes)
    expect(await keptOf(member, rule)).toEqual({
        text: full,
        cutFields: ['body'],
        record: {
            body: { length: kept + 1, start: char.repeat(3), end: `${char.repeat(8)}…` },
            secret: null,
        },
        row: { Title: expect.anything(), Body: full, Secret: null },
    })
    // The trigger gets the row as it is now
    expect(await probe(member, { op: 'get', key: `ended:${rule}` })).toEqual({
        cutFields: [],
        body: full,
    })
})

/**
 * The longest texts that a rule can use, less some characters for the title and the end of the text. The mixed one has
 * its other character in the title: with it in the body, the call of the probe has no memory to write the row.
 */
const longest = [
    { what: 'Latin', char: 'x', count: Math.floor(MAX_ROW_READ / 3) - 100 },
    { what: 'mixed', char: 'x', count: Math.floor(MAX_ROW_READ / 7) - 100, title: '漢' },
    { what: 'not Latin', char: '漢', count: Math.floor(MAX_ROW_READ / 9) - 100 },
]

test.each(longest)('one text that is longer, $what, gives each rule a clear error', async given => {
    const [boss, member] = [await clients.signIn('owner'), await clients.signIn('member')]
    const actions = [change('nothing')]
    const ofMember = await addRule(member, { actions })
    const ofOrg = await addRule(boss, { scope: 'org', actions })
    const ofBoss = await addRule(boss, { actions })
    await addNote(member, { ...given, count: given.count + 200 })
    const error =
        'This item is too large, so no rule can use it. No action was done. This does not count as a failure of the rule.'
    for (const [client, rule] of [
        [member, ofMember],
        [boss, ofOrg],
    ] as const) {
        expect(await runOf(client, rule)).toMatchObject({ matched: false, error, results: [] })
        const stored = (await rows(client, 'core/rules')).find(({ id }) => id === rule)
        expect(stored).toMatchObject({ enabled: true, failed_runs: 0 })
        // The trigger hears of it, with the start of the text
        const { char } = given
        const start = {
            length: expect.any(Number),
            start: char.repeat(3),
            end: `${char.repeat(8)}…`,
        }
        const ended = await probe(client, { op: 'get', key: `ended:${rule}` })
        expect(ended).toEqual({ cutFields: ['body'], body: start })
    }
    // The event is not of this person
    expect(await runOf(boss, ofBoss)).toBeUndefined()
    await boss.connection.write([{ op: 'delete', collection: 'core/rules', id: ofOrg }])
})

// One read gives 4 MiB of a row, so without the limit the job that starts the rules would fail in each attempt
test.each([
    { what: 'a long text and a JSON value below the bound', count: 3_400_000, ofJson: 600_000 },
    { what: 'a long text and a JSON value', count: 3_400_000, ofJson: 1_000_000, isOver: true },
    { what: 'a large JSON value alone', count: 10, ofJson: 4_400_000, isOver: true },
])('a row with $what is read or gives a clear error', async ({ count, ofJson, isOver }) => {
    const [boss, member] = [await clients.signIn('owner'), await clients.signIn('member')]
    const actions = [change('nothing')]
    const ofMember = await addRule(member, { actions })
    const ofOrg = await addRule(boss, { scope: 'org', actions })
    await addNote(member, { char: 'x', count, ofJson })
    const expected = isOver
        ? { matched: false, error: expect.stringMatching(/^This item is too large/) }
        : { matched: true, error: null, results: [{ status: 'ok' }] }
    expect(await runOf(member, ofMember)).toMatchObject(expected)
    expect(await runOf(boss, ofOrg)).toMatchObject(expected)
    await boss.connection.write([{ op: 'delete', collection: 'core/rules', id: ofOrg }])
})

test('a JSON value that the trigger needs is too large, and the other rows of the write start the rule', async () => {
    const member = await clients.signIn('member')
    const trigger_ref = 'widgets:note-shared'
    const rule = await addRule(member, { trigger_ref, actions: [change('nothing')] })
    await probe(member, { op: 'three', owner: member.id, ofJson: 4_400_000 })
    await settleJobs(server)
    const runs = (await rows(member, 'core/rule_runs')) as Run[]
    const errors = runs.filter(run => run.rule === rule).map(({ error }) => error)
    expect(errors).toHaveLength(3)
    expect(errors.filter(error => error === null)).toHaveLength(2)
    expect(errors.find(error => error !== null)).toMatch(/^This item is too large/)
})

// The conditions still see the end of the text
test.each(
    longest
)('a text over the bound, $what, starts its rule, and each action gets the start', async given => {
    const { char } = given
    const member = await clients.signIn('member')
    const message = { title: 'Long', body: '{{body}}' }
    const rule = await addRule(member, {
        conditions: endsWith('body', 'the end'),
        actions: [keep('body'), { uid: 'c', ref: 'core:notify', params: message }],
    })
    await addNote(member, given)
    expect(await runOf(member, rule)).toMatchObject({
        matched: true,
        error: null,
        results: [{ status: 'ok' }, { status: 'ok' }],
    })
    const kept = Math.floor(KEPT_BYTES / (char === 'x' ? 1 : 3))
    const start = { length: kept + 1, start: char.repeat(3), end: `${char.repeat(8)}…` }
    expect(await keptOf(member, rule)).toMatchObject({
        text: start,
        cutFields: ['body'],
        record: { body: start },
        row: { Body: start },
    })
})

// One character that is not Latin gives two bytes to each other character of the param
test('a long Latin text beside a title that is not Latin does not fill the memory', async () => {
    const member = await clients.signIn('member')
    const params = { title: 'Long', body: `{{body}}${'{{title}}'.repeat(50)}` }
    const rule = await addRule(member, { actions: [{ uid: 'a', ref: 'core:notify', params }] })
    const count = Math.floor(MAX_ROW_READ / 7) - 2_000
    await addNote(member, { char: 'x', count, title: '漢'.repeat(500) })
    expect(await runOf(member, rule)).toMatchObject({ error: null, results: [{ status: 'ok' }] })
})

/** With a capital in it, the copy in lower case is a second text in the memory. */
const withCapitals = [
    { what: 'Latin with capitals', char: 'Ab c', count: Math.floor(MAX_ROW_READ / 12) - 100 },
    { what: 'Cyrillic with capitals', char: 'Жд', count: Math.floor(MAX_ROW_READ / 16) - 100 },
]

test.each(
    withCapitals
)('the rules of two persons and of the organization fit beside the longest text, $what', async given => {
    const [boss, owner, reader] = [
        await clients.signIn('owner'),
        await clients.signIn('member'),
        await clients.signIn('member'),
    ]
    const conditions = endsWith('body', 'THE END')
    const actions = [change('nothing'), { ...keep('body'), params: { text: '漢'.repeat(65_000) } }]
    const values = { trigger_ref: 'widgets:note-read', conditions, actions }
    const ofOrg = await addRule(boss, { ...values, scope: 'org', actions: [change('nothing')] })
    // The job keeps almost all the plans that it may when it reads the row for the second person
    const most = Math.floor(PLANS_COST / sizeOfRule({ name: 'rule', conditions, actions }))
    const first = await addRule(owner, values)
    const ofOwner = [first, ...copyRule(server, first, Array(most - 3).fill(owner.id))]
    const ofReader = [await addRule(reader, values), await addRule(reader, values)]
    // A failed attempt of the job is an error here
    await addNote(owner, { ...given, reader: reader.id })
    expect(await runOf(boss, ofOrg)).toMatchObject({ matched: true, error: null })
    for (const [person, rules] of [
        [owner, ofOwner],
        [reader, ofReader],
    ] as const) {
        for (const rule of rules) {
            expect(await runOf(person, rule)).toMatchObject({ matched: true, error: null })
        }
    }
    await boss.connection.write([{ op: 'delete', collection: 'core/rules', id: ofOrg }])
})

test('the rules of a person get no field that only the person before may read', async () => {
    const [owner, reader] = [await clients.signIn('member'), await clients.signIn('member')]
    const values = {
        trigger_ref: 'widgets:note-read',
        conditions: endsWith('own', 'only mine'),
        actions: [change('nothing')],
    }
    const addTwo = async (person: SignedInClient) => [
        await addRule(person, values),
        await addRule(person, values),
    ]
    const [ofOwner, ofReader] = [await addTwo(owner), await addTwo(reader)]
    await addNote(owner, { char: 'x', count: 10, own: 'Only Mine', reader: reader.id })
    for (const rule of ofOwner) {
        const run = await runOf(owner, rule)
        expect(run).toMatchObject({ matched: true, error: null })
        expect(JSON.stringify(run)).toContain('Only Mine')
    }
    for (const rule of ofReader) {
        const run = await runOf(reader, rule)
        expect(run).toMatchObject({ matched: false, error: null })
        expect(JSON.stringify(run)).not.toContain('Only Mine')
    }
})

/**
 * Runs `write` with the actions of its runs held back: they are a step of a job for each run, which takes most of the time
 * and proves nothing of the plans. Gives the errors of the tries of the job of the event. A job that runs again can pass,
 * so its end does not show them.
 */
async function triesWithNoActions(write: () => Promise<void>) {
    const inDatabase = (sql: string) => withDatabase(server, database => database.exec(sql))
    inDatabase(`
        CREATE TABLE failed_tries (error TEXT);
        CREATE TRIGGER see_failed_tries AFTER UPDATE ON _jobs
            WHEN NEW.name = '${DISPATCH_JOB}' AND NEW.error IS NOT NULL
            BEGIN INSERT INTO failed_tries VALUES (NEW.error); END;
        CREATE TRIGGER hold_steps AFTER INSERT ON _jobs WHEN NEW.name = '${STEP_JOB}'
            BEGIN UPDATE _jobs SET run_at = run_at + 86400000 WHERE id = NEW.id; END`)
    let errors: unknown[] = []
    try {
        await write()
    } finally {
        errors = withDatabase(server, database =>
            database.prepare('SELECT error FROM failed_tries').all()
        )
        inDatabase(`
            DROP TRIGGER hold_steps;
            DROP TRIGGER see_failed_tries;
            DROP TABLE failed_tries;
            DELETE FROM _jobs WHERE name = '${STEP_JOB}'`)
    }
    return errors
}

// The job keeps the plans until its transaction, up to `PLANS_COST`. One job takes at most `MAX_RUNS` of them
test.each([
    ...longest,
    ...withCapitals,
])('the plans of the longest rules fit beside the longest text, $what', async given => {
    const member = await clients.signIn('member')
    const actions = [change('nothing'), { ...keep('body'), params: { text: '漢'.repeat(65_000) } }]
    const conditions = endsWith('body', 'the end')
    const values = { trigger_ref: 'widgets:note-listed', conditions, actions }
    const id = await addRule(member, values)
    const ids = [id, ...copyRule(server, id, Array(RULES_OF_PERSON.count - 1).fill(member.id))]
    const size = sizeOfRule({ name: 'rule', conditions, actions })
    expect(ids.length * size).toBeGreaterThan(PLANS_COST)
    expect(await triesWithNoActions(() => addNote(member, given))).toEqual([])
    const runs = (await rows(member, 'core/rule_runs')) as Run[]
    expect(runs.map(({ rule }) => rule).sort()).toEqual(ids.sort())
    for (const run of runs) expect(run).toMatchObject({ matched: true, error: null })
})

/** An action, and a record with a long text that the action uses and one that it does not use. */
const mixes = [
    {
        what: 'a notification, and an unused text',
        action: { ref: 'core:notify', params: { title: 'Long', body: '{{body}}' } },
        body: { char: '漢', count: 0.6 * MOST },
        secret: { char: '字', count: 0.39 * MOST },
    },
    ...['widgets:copy', 'widgets:make'].flatMap(ref => {
        // One param that is not Latin gives two bytes to each character of the JSON of all of them
        const action = { ref, params: { a: '{{body}}', b: '漢', c: '漢' } }
        const none = { char: 'y', count: 0 }
        return [
            {
                what: `${ref} with Latin text, and another param that is not Latin`,
                action,
                body: { char: 'x', count: 0.99 * MOST },
                secret: none,
            },
            {
                what: `${ref} with text that is not Latin`,
                action,
                body: { char: '漢', count: 0.99 * MOST },
                secret: none,
            },
            {
                what: `${ref} with an unused text too`,
                action,
                body: { char: '漢', count: 0.6 * MOST },
                secret: { char: 'y', count: 0.39 * MOST },
            },
            {
                what: `${ref} with a text of quotes`,
                action,
                body: { char: '"', count: 0.49 * MOST },
                secret: none,
            },
        ]
    }),
]
describe.each(['personal', 'org'])('a step does not fill the memory, %s', scope => {
    test.each(mixes)('$what', async ({ action, body, secret }) => {
        const boss = await clients.signIn('owner')
        const rule = await addRule(boss, { scope, actions: [{ uid: 'a', ...action }] })
        await probe(boss, { op: 'two', id: newId(), owner: boss.id, body, secret })
        await settleJobs(server)
        const run = await runOf(boss, rule)
        const stored = (await rows(boss, 'core/rules')).find(({ id }) => id === rule)
        await boss.connection.write([{ op: 'delete', collection: 'core/rules', id: rule }])
        expect(run).toMatchObject({ error: null, results: [{ status: 'ok' }] })
        expect(stored).toMatchObject({ failed_runs: 0 })
    })
})

describe('a rule of another person', () => {
    // More than the 327,000 characters of a plan
    const LARGE = 330_000
    const TOO_LARGE =
        'The values of this record and the actions of this rule are too large together. No action was done.'

    async function sendTwenty(actions: Row[], count: number) {
        const [boss, member] = [await clients.signIn('owner'), await clients.signIn('member')]
        const values = { scope: 'org', trigger_ref: 'widgets:entry-sent', actions }
        const rule = await addRule(boss, values)
        for (let event = 0; event < 20; event += 1) {
            await probe(member, { op: 'send', char: 'x', count })
        }
        await settleJobs(server)
        const runs = ((await rows(boss, 'core/rule_runs')) as Run[]).filter(
            run => run.rule === rule
        )
        expect(runs.map(({ error }) => error)).toEqual(Array(20).fill(TOO_LARGE))
        const stored = (await rows(boss, 'core/rules')).find(({ id }) => id === rule)
        await boss.connection.write([{ op: 'delete', collection: 'core/rules', id: rule }])
        return stored
    }

    test('stays on after 20 events with answers that are too large', async () => {
        const stored = await sendTwenty([keep('fields.answer')], LARGE)
        expect(stored).toMatchObject({ enabled: true, failed_runs: 0 })
    })

    async function actOnAnswer(ref: string, text: string, answer: { char: string; count: number }) {
        const [boss, member] = [await clients.signIn('owner'), await clients.signIn('member')]
        const params = { title: 'An answer', body: text }
        const actions = [{ uid: 'a', ref, params: ref === 'core:notify' ? params : { text } }]
        const rule = await addRule(boss, {
            scope: 'org',
            trigger_ref: 'widgets:entry-sent',
            actions,
        })
        await probe(member, { op: 'send', ...answer })
        await settleJobs(server)
        const run = await runOf(boss, rule)
        const kept = await keptOf(boss, rule)
        const stored = (await rows(boss, 'core/rules')).find(({ id }) => id === rule)
        await boss.connection.write([{ op: 'delete', collection: 'core/rules', id: rule }])
        expect(run).toMatchObject({ error: null, results: [{ ref, status: 'ok' }] })
        expect(stored).toMatchObject({ enabled: true, failed_runs: 0 })
        return kept
    }

    // Each character gets an escape in a param that holds markdown
    test.each([
        // The escape of a backslash takes two characters in JSON
        ['all of it', 1, { length: 640_000, start: '\\*\\', end: '*\\*\\*\\*\\*' }],
        ['a short one', 2, { length: 1998, start: '\\*\\', end: '\\*\\*\\*\\*…' }],
    ])('does its action with %s for %i copies of an answer of punctuation marks', async (_what, copies, kept) => {
        const answer = { char: '*', count: 320_000 }
        const text = '{{fields.answer}}'.repeat(copies)
        expect(await actOnAnswer('widgets:mark', text, answer)).toEqual(kept)
    })

    test.each([40, 100])('does its action with %i copies of a long answer', async copies => {
        const text = '{{fields.answer}}'.repeat(copies)
        const answer = { char: 'x', count: 65_536 }
        await actOnAnswer('core:notify', text, answer)
        expect(await actOnAnswer('widgets:mark', text, answer)).toMatchObject({
            length: copies * 500,
            end: 'xxxxxxxx…',
        })
    })
})

test('each of 100 rules starts for a text of 2 MiB', async () => {
    const member = await clients.signIn('member')
    const actions = [change('nothing')]
    const id = await addRule(member, { trigger_ref: 'widgets:note-listed', actions })
    const ids = [id, ...copyRule(server, id, Array(99).fill(member.id))]
    await addNote(member, { char: '漢', count: Math.floor((2 * MIB) / 3) })
    const runs = (await rows(member, 'core/rule_runs')) as Run[]
    expect(runs.map(({ rule }) => rule).sort()).toEqual(ids.sort())
    for (const run of runs) expect(run).toMatchObject({ error: null, results: [{ status: 'ok' }] })
})

// With a lower-case text for each rule, the rules of the person would use their time, and the last ones would not run
test('the rules of a person lower-case a long text one time, and all run in their time', async () => {
    const member = await clients.signIn('member')
    const values = {
        trigger_ref: 'widgets:note-listed',
        conditions: endsWith('body', 'the end'),
        actions: [change('nothing')],
    }
    const id = await addRule(member, values)
    const ids = [id, ...copyRule(server, id, Array(7).fill(member.id))]
    await addNote(member, { char: TIMED, count: 60_000 })
    const runs = (await rows(member, 'core/rule_runs')) as Run[]
    expect(runs.map(({ rule }) => rule).sort()).toEqual(ids.sort())
    for (const run of runs) expect(run).toMatchObject({ matched: true, error: null })
})

const START = { length: KEPT_BYTES + 1, start: 'xxx', end: 'xxxxxxxx…' }

test.each([
    ['is gone', 'delete', 'body', { cutFields: ['body'], body: START }],
    ['is longer now', 'longer', 'body', { cutFields: [], body: expect.anything() }],
    ['has another start now', 'other start', 'body', { cutFields: [], body: expect.anything() }],
    ['is not readable now', 'other owner', 'body', { cutFields: [], body: expect.anything() }],
    ['has a field that is not readable now', 'close', 'secret', expect.anything()],
])('an action gets only the start when the record %s', async (_what, how, field, ended) => {
    const member = await clients.signIn('member')
    const rule = await addRule(member, { actions: [change(how), keep(field)] })
    await addNote(member, { char: 'x', count: 300_000 }, field)
    expect(await runOf(member, rule)).toMatchObject({
        error: null,
        results: [{ status: 'ok' }, { status: 'ok' }],
    })
    expect(await keptOf(member, rule)).toMatchObject({
        text: START,
        cutFields: [field],
        record: { [field]: START },
        row: { [field === 'body' ? 'Body' : 'Secret']: START },
    })
    expect(await probe(member, { op: 'get', key: `ended:${rule}` })).toEqual(ended)
})

test('a rule of the organization gets the full text of a field that its owner cannot read', async () => {
    const [boss, member] = [await clients.signIn('owner'), await clients.signIn('member')]
    const rule = await addRule(boss, {
        scope: 'org',
        actions: [change('close'), keep('secret')],
    })
    await addNote(member, { char: 'x', count: 300_000 }, 'secret')
    expect(await keptOf(boss, rule)).toMatchObject({
        text: { length: 300_009, start: 'xxx', end: ' the end.' },
        cutFields: ['secret'],
    })
})
