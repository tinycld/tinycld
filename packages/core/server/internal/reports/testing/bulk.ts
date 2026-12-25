// The rows of the fixtures of the old engine that are too many for one write each. The ids, days and amounts are those of
// the Go writers, because the recorded results in `corpus/` name them.

/** What the writer uses of a `DatabaseSync` of Node. The code of the server does not import Node. */
interface Database {
    exec: (text: string) => void
    prepare: (text: string) => { run: (row: Record<string, string | number>) => unknown }
}

interface AccountRow {
    id: string
    number: string
    full_name: string
    type: string
    detail_type: string
    inactive: number
}

interface EntryRow {
    id: string
    number: string
    memo: string
}

interface LineRow {
    id: string
    entry: string
    account: string
    /** `YYYY-MM-DD` */
    date: string
    debit: number
    credit: number
    currency: string
    position: number
    posted: number
}

interface FeedingRow {
    id: string
    animal: string
    cost: number
    currency: string
    grams: number
    fed: number
    note: string
    due: string
}

/** The rows of each table. An iterable can be used one time: a large ledger is never in memory as a whole. */
export interface BulkRows {
    accounts?: Iterable<AccountRow>
    entries?: Iterable<EntryRow>
    lines?: Iterable<LineRow>
    feedings?: Iterable<FeedingRow>
}

const idOf = (prefix: string, i: number) => `${prefix}${String(i).padStart(11, '0')}`

const twoDigits = (value: number) => String(value).padStart(2, '0')

/** The day of an entry: four months of each year from 2024 to 2026. */
const dayOf = (entry: number) =>
    `${2024 + (entry % 3)}-${twoDigits(1 + ((entry * 5) % 12))}-${twoDigits(1 + ((entry * 11) % 28))}`

const amountOf = (entry: number) => 100 + ((entry * 37) % 5000)

/** The two accounts of an entry, which are never the same one. */
function accountsOf(entry: number, accounts: number): [number, number] {
    const first = entry % accounts
    const second = (entry * 7 + 3) % accounts
    return [first, first === second ? (first + 1) % accounts : second]
}

const isPosted = (entry: number) => (entry % 13 === 5 ? 0 : 1)

const nameOf = (account: number) => `Account ${String(account).padStart(3, '0')}`

const DETAIL_TYPES = [
    ['asset', 'bank'],
    ['asset', 'receivable'],
    ['asset', 'other_current'],
    ['asset', 'fixed'],
    ['asset', 'other_asset'],
    ['liability', 'payable'],
    ['liability', 'card'],
    ['liability', 'other_current_liability'],
    ['liability', 'long_term'],
    ['equity', 'equity'],
    ['income', 'income'],
    ['income', 'other_income'],
    ['expense', 'expense'],
    ['expense', 'cogs'],
] as const

function* benchAccounts(count: number): Generator<AccountRow> {
    for (let i = 0; i < count; i++) {
        const [type, detail_type] = DETAIL_TYPES[i % DETAIL_TYPES.length] ?? DETAIL_TYPES[0]
        const number = String(1000 + i * 10)
        const full_name = nameOf(i)
        yield { id: idOf('bacc', i), number, full_name, type, detail_type, inactive: 0 }
    }
    yield {
        id: idOf('bacc', count),
        number: '3900',
        full_name: 'Retained earnings',
        type: 'equity',
        detail_type: 'retained_earnings',
        inactive: 0,
    }
}

function* entries(prefix: string, letter: string, count: number): Generator<EntryRow> {
    for (let i = 0; i < count; i++) {
        yield { id: idOf(prefix, i), number: `${letter}${i}`, memo: '' }
    }
}

function* benchLines(count: number, accounts: number): Generator<LineRow> {
    for (let i = 0; i < count; i++) {
        const entry = Math.floor(i / 2)
        const [debited, credited] = accountsOf(entry, accounts)
        const isDebit = i % 2 === 0
        yield {
            id: idOf('blin', i),
            entry: idOf('bent', entry),
            account: idOf('bacc', isDebit ? debited : credited),
            date: dayOf(entry),
            debit: isDebit ? amountOf(entry) : 0,
            credit: isDebit ? 0 : amountOf(entry),
            currency: 'USD',
            position: isDebit ? 1 : 2,
            posted: isPosted(entry),
        }
    }
}

/** `withBenchLedger` of Go: `lines` is even, two for each entry. The rows for a test of speed. */
export function benchLedger({
    lines,
    accounts = 30 + Math.floor(lines / 200),
}: {
    lines: number
    accounts?: number
}): BulkRows {
    return {
        accounts: benchAccounts(accounts),
        entries: entries('bent', 'E', lines / 2),
        lines: benchLines(lines, accounts),
    }
}

const LEDGER_TYPES = ['asset', 'liability', 'equity', 'income', 'expense']

function* ledgerAccounts(count: number): Generator<AccountRow> {
    for (let i = 0; i < count; i++) {
        yield {
            id: idOf('acct', i),
            number: i % 9 === 0 ? '' : String(6000 + i),
            full_name: nameOf(i),
            type: LEDGER_TYPES[i % LEDGER_TYPES.length] ?? '',
            detail_type: i === 2 ? 'retained_earnings' : '',
            inactive: i % 7 === 3 ? 1 : 0,
        }
    }
}

function currencyOf(entry: number, isMixed: boolean) {
    if (isMixed && entry % 5 === 2) return 'EUR'
    return isMixed && entry % 11 === 7 ? '' : 'USD'
}

/** The account, the debit and the credit of each line of an entry. Each fourth entry has a third line. */
function sidesOf(entry: number, accounts: number): [number, number, number][] {
    const [debited, credited] = accountsOf(entry, accounts)
    const amount = amountOf(entry)
    if (entry % 4 !== 1) {
        return [
            [debited, amount, 0],
            [credited, 0, amount],
        ]
    }
    return [
        [debited, amount, 0],
        [credited, 0, amount - 50],
        [(entry * 3 + 1) % accounts, 0, 50],
    ]
}

function* mixedLines(accounts: number, isMixed: boolean): Generator<LineRow> {
    let line = 0
    for (let entry = 0; entry < 2 * accounts; entry++) {
        for (const [i, [account, debit, credit]] of sidesOf(entry, accounts).entries()) {
            yield {
                id: idOf('line', line++),
                entry: idOf('entr', entry),
                account: idOf('acct', account),
                date: dayOf(entry),
                debit,
                credit,
                currency: currencyOf(entry, isMixed),
                position: i + 1,
                posted: isPosted(entry),
            }
        }
    }
}

/** `withLedgerLines` of Go: two entries for each account. With `mixed`, some are in EUR and some have no currency. */
export function ledgerLines({
    accounts,
    mixed = false,
}: {
    accounts: number
    mixed?: boolean
}): BulkRows {
    return {
        accounts: ledgerAccounts(accounts),
        entries: entries('entr', 'S', 2 * accounts),
        lines: mixedLines(accounts, mixed),
    }
}

/** Leo, in `corpus/ledger/fixture.json` */
const LEO = 'wtffz7dgsywxewi'

function* leoFeedings(count: number): Generator<FeedingRow> {
    for (let i = 1; i <= count; i++) {
        yield {
            id: idOf('bulk', i),
            animal: LEO,
            cost: 1,
            currency: 'USD',
            grams: 1,
            fed: Date.UTC(2026, 3, 1),
            note: `n${String(i).padStart(5, '0')}`,
            due: '2026-04-01',
        }
    }
}

/** `bulkFeedings` of Go: small feedings of one animal. */
export const feedings = (count: number): BulkRows => ({ feedings: leoFeedings(count) })

const INSERT = {
    accounts: `INSERT INTO zoo_ledger_accounts (id, number, full_name, type, detail_type, inactive)
        VALUES (:id, :number, :full_name, :type, :detail_type, :inactive)`,
    entries: 'INSERT INTO zoo_ledger_entries (id, number, memo) VALUES (:id, :number, :memo)',
    lines: `INSERT INTO zoo_ledger_lines
        (id, entry, account, date, debit, credit, currency, position, posted)
        VALUES (:id, :entry, :account, :date, :debit, :credit, :currency, :position, :posted)`,
    feedings: `INSERT INTO zoo_feedings (id, animal, cost, currency, grams, fed, note, due)
        VALUES (:id, :animal, :cost, :currency, :grams, :fed, :note, :due)`,
}

/**
 * Writes the rows in one transaction, straight into the tables. A database of a server must be closed for it, and it gets
 * no change records.
 */
export function writeBulk(db: Database, rows: BulkRows): void {
    db.exec('BEGIN IMMEDIATE')
    try {
        // The order is that of the relations
        for (const table of ['accounts', 'entries', 'lines', 'feedings'] as const) {
            const given = rows[table]
            if (given === undefined) continue
            const insert = db.prepare(INSERT[table])
            for (const row of given) insert.run({ ...row })
        }
        db.exec('COMMIT')
    } catch (error) {
        db.exec('ROLLBACK')
        throw error
    }
}
