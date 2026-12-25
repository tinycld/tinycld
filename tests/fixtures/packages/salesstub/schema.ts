// The collections that the sources of the specs of the reports read. A sale and a return are their owner's alone, so a
// report over sales shows each reader only the own rows.
import {
    and,
    collection,
    date,
    defineSchema,
    enumOf,
    eq,
    int,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const teams = collection({
    fields: {
        name: text({ required: true }),
        // Null is a team with no region
        region: enumOf(['north', 'south', 'east']),
    },
    rules: { read: () => and(), create: () => and(), update: () => and(), delete: () => and() },
})

const owner = relation('users', { required: true, onDelete: 'cascade' })
const team = relation('teams', { onDelete: 'setNull' })

const sales = collection({
    fields: {
        owner,
        team,
        customer: text(),
        amount: int(),
        cost: int(),
        quantity: int(),
        currency: text(),
        // `YYYY-MM-DD`
        day: text(),
        // The same day in a second column, for the field `booked` of the source
        booked_on: text(),
        status: enumOf(['open', 'paid']),
        // A hook gives it at the create
        created: date({ required: true, default: 0 }),
    },
    indexes: [{ fields: ['owner'] }, { fields: ['team'] }],
    rules: {
        read: row => eq(row.owner, user.id),
        create: row => eq(row.owner, user.id),
        update: row => eq(row.owner, user.id),
        delete: row => eq(row.owner, user.id),
    },
})

const returns = collection({
    fields: {
        owner,
        team,
        customer: text(),
        amount: int(),
        currency: text(),
        day: text(),
    },
    indexes: [{ fields: ['owner'] }, { fields: ['team'] }],
    rules: {
        read: row => eq(row.owner, user.id),
        create: row => eq(row.owner, user.id),
        update: row => eq(row.owner, user.id),
        delete: row => eq(row.owner, user.id),
    },
})

// The seed has the one row. No client writes it
const floors = collection({
    fields: { name: text(), floor: int(), currency: text() },
    rules: { read: () => and() },
})

export default defineSchema({ teams, sales, returns, floors })
