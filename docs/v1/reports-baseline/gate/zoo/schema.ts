// The ledger of the fixture of the Go engine, with a company, so that a rule has a field of the row to read. The script
// of the gate changes the two marked lines for the runs with another rule and without the covering index.
import {
    and,
    bool,
    collection,
    defineSchema,
    enumOf,
    eq,
    exists,
    int,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const access = collection({
    fields: {
        user: relation('users', { required: true, onDelete: 'cascade' }),
        company: text({ required: true }),
        can_read: bool({ required: true }),
        // For the rule that names two fields of the row
        branch: text({ required: true }),
    },
    indexes: [{ fields: ['user', 'company'] }],
    rules: {},
})

interface Row {
    company: Parameters<typeof eq>[0]
    branch: Parameters<typeof eq>[0]
}

/** One field of the row: the server makes a list of companies from it, and each index stays in use. */
const byGrant = (row: Row) =>
    exists(access, grant =>
        and(eq(grant.user, user.id), eq(grant.company, row.company), eq(grant.can_read, true))
    )

/** Two fields of the row: a correlated subquery, which is a barrier. */
const byBarrier = (row: Row) =>
    exists(access, grant =>
        and(
            eq(grant.user, user.id),
            eq(grant.company, row.company),
            eq(grant.branch, row.branch),
            eq(grant.can_read, true)
        )
    )

export const ruleForms = { byGrant, byBarrier }

const mayRead = byGrant // RULE

const owned = { company: text(), branch: text() }

const ledger_accounts = collection({
    fields: {
        ...owned,
        number: text(),
        full_name: text(),
        type: enumOf(['asset', 'liability', 'equity', 'income', 'expense']),
        detail_type: text(),
        inactive: bool(),
    },
    rules: { read: mayRead },
})

const ledger_entries = collection({
    fields: { ...owned, number: text(), memo: text() },
    rules: { read: mayRead },
})

const ledger_lines = collection({
    fields: {
        ...owned,
        entry: relation('ledger_entries', { onDelete: 'cascade' }),
        account: relation('ledger_accounts', { onDelete: 'restrict' }),
        date: text(),
        debit: int(),
        credit: int(),
        currency: text(),
        position: int(),
        posted: bool(),
    },
    indexes: [
        { fields: ['account', 'date'] },
        { fields: ['entry', 'position'] },
        { fields: ['company', 'account', 'date', 'currency', 'posted', 'debit', 'credit'] }, // COVERING
    ],
    rules: { read: mayRead },
})

// The tables of the recorded Balance Sheet statement, with the fields that it reads. A relation is a text here: the rows
// come from the database of the Go engine, where an empty link is an empty text.
const mayReadBook = (row: { book: Row['company']; branch: Row['branch'] }) =>
    mayRead({ company: row.book, branch: row.branch })

/**
 * The main form has the covering indexes of the Go database, whose first field is the account. Only `id` has another
 * place: the server permits it as the last field only. The other form has an index of the field that the rule names, and
 * no covering index.
 */
const isCovered = true // FORM

const inBook = { book: text(), branch: text() }

const book_accounts = collection({
    fields: {
        ...inBook,
        number: text(),
        name: text(),
        full_name: text(),
        type: text(),
        detail_type: text(),
    },
    indexes: isCovered ? [] : [{ fields: ['book'] }],
    rules: { read: mayReadBook },
})

const balanceFields = {
    ...inBook,
    account: text(),
    period: text(),
    month_start: text(),
    currency: text(),
    debit_total: int(),
    credit_total: int(),
}

const balances = () =>
    collection({
        fields: balanceFields,
        indexes: isCovered
            ? [{ fields: ['account', 'period', 'book'], unique: true }]
            : [{ fields: ['account', 'period', 'book'], unique: true }, { fields: ['book'] }],
        rules: { read: mayReadBook },
    })

const lineFields = {
    ...inBook,
    account: text(),
    card_payment: bool(),
    credit: int(),
    currency: text(),
    customer: text(),
    date: text(),
    debit: int(),
    doc_type: text(),
    entry: text(),
    memo: text(),
    position: int(),
    posted: bool(),
    vendor: text(),
}

const book_journal_lines = collection({
    fields: lineFields,
    indexes: isCovered
        ? [
              {
                  fields: [
                      'account',
                      'date',
                      'posted',
                      'vendor',
                      'currency',
                      'debit',
                      'credit',
                      'card_payment',
                      'doc_type',
                      'book',
                      'id',
                  ],
              },
          ]
        : [{ fields: ['account', 'date'] }, { fields: ['book'] }],
    rules: { read: mayReadBook },
})

const book_cash_basis_lines = collection({
    fields: { ...lineFields, payment_entry: text() },
    indexes: isCovered
        ? [
              {
                  fields: [
                      'account',
                      'date',
                      'posted',
                      'vendor',
                      'currency',
                      'debit',
                      'credit',
                      'card_payment',
                      'payment_entry',
                      'doc_type',
                      'book',
                      'id',
                  ],
              },
          ]
        : [{ fields: ['account', 'date'] }, { fields: ['book'] }],
    rules: { read: mayReadBook },
})

export default defineSchema({
    access,
    ledger_accounts,
    ledger_entries,
    ledger_lines,
    book_accounts,
    book_account_balances: balances(),
    book_cash_basis_balances: balances(),
    book_journal_lines,
    book_cash_basis_lines,
})
