// A schema with one collection for each form of a read rule. The test of `slowRuleOf` imports it, and it is also the
// `schema.ts` of a package of a test app, so it imports only the schema builder.

import type { Filter } from '@ferrobase/client/filter'
import {
    and,
    collection,
    defineSchema,
    eq,
    exists,
    int,
    not,
    or,
    type RowProxy,
    real,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const grants = collection({
    fields: {
        user: relation('users', { required: true, onDelete: 'cascade' }),
        company: text({ required: true }),
        branch: text({ required: true }),
        year: int({ required: true }),
        rate: real({ required: true }),
    },
    indexes: [{ fields: ['user', 'company'] }],
    rules: {},
})

const teams = collection({
    fields: { company: text({ required: true }), branch: text({ required: true }) },
    rules: {},
})

const team_members = collection({
    fields: {
        team: relation('teams', { required: true, onDelete: 'cascade' }),
        user: relation('users', { required: true, onDelete: 'cascade' }),
        branch: text({ required: true }),
    },
    rules: {},
})

const fields = {
    owner: relation('users', { onDelete: 'cascade' }),
    company: text(),
    branch: text(),
    year: int(),
    rate: real(),
}

type Row = RowProxy<typeof fields>

const withRule = (read: (row: Row) => Filter) =>
    collection({ fields, indexes: [{ fields: ['year'] }], rules: { read } })

const inCompany = (row: Row) =>
    exists(grants, grant => and(eq(grant.user, user.id), eq(grant.company, row.company)))
const inBranch = (row: Row) =>
    exists(grants, grant => and(eq(grant.user, user.id), eq(grant.branch, row.branch)))
const inBoth = (row: Row) =>
    exists(grants, grant =>
        and(eq(grant.user, user.id), eq(grant.company, row.company), eq(grant.branch, row.branch))
    )

const atRate = (row: Row) =>
    exists(grants, grant => and(eq(grant.user, user.id), eq(grant.rate, row.rate)))

export default defineSchema({
    grants,
    teams,
    team_members,
    fast_no_rule: collection({ fields, rules: {} }),
    fast_owner: withRule(row => eq(row.owner, user.id)),
    fast_one_field: withRule(inCompany),
    fast_owner_or_one_field: withRule(row => or(eq(row.owner, user.id), inCompany(row))),
    fast_two_exists: withRule(row => and(inCompany(row), inBranch(row))),
    fast_not: withRule(row => not(inCompany(row))),
    fast_int: withRule(row =>
        exists(grants, grant => and(eq(grant.user, user.id), eq(grant.year, row.year)))
    ),
    fast_through: withRule(row =>
        exists(teams, team => eq(team.company, row.company), {
            through: [
                team_members,
                (member, team) => and(eq(member.team, team.id), eq(member.user, user.id)),
            ],
        })
    ),
    fast_two_fields: withRule(inBoth),
    fast_owner_or_two_fields: withRule(row => or(eq(row.owner, user.id), inBoth(row))),
    fast_not_two_fields: withRule(row => not(inBoth(row))),
    fast_text_and_int: withRule(row =>
        exists(grants, grant =>
            and(eq(grant.user, user.id), eq(grant.company, row.company), eq(grant.year, row.year))
        )
    ),
    slow_real: withRule(atRate),
    slow_owner_or_real: withRule(row => or(eq(row.owner, user.id), atRate(row))),
    slow_not: withRule(row => not(atRate(row))),
    slow_after_a_grant: withRule(row => and(inCompany(row), atRate(row))),
    slow_for_members: withRule(row => or(eq(user.role, 'admin'), atRate(row))),
    slow_for_admins: withRule(row => and(eq(user.role, 'admin'), atRate(row))),
    slow_text_and_real: withRule(row =>
        exists(grants, grant =>
            and(eq(grant.user, user.id), eq(grant.company, row.company), eq(grant.rate, row.rate))
        )
    ),
    slow_int_against_real: withRule(row =>
        exists(grants, grant => and(eq(grant.user, user.id), eq(grant.rate, row.year)))
    ),
    fast_through_two_fields: withRule(row =>
        exists(teams, team => and(eq(team.company, row.company), eq(team.branch, row.branch)), {
            through: [
                team_members,
                (member, team) => and(eq(member.team, team.id), eq(member.user, user.id)),
            ],
        })
    ),
    slow_field_in_the_step: withRule(row =>
        exists(teams, team => eq(team.company, 'c0'), {
            through: [
                team_members,
                (member, team) =>
                    and(
                        eq(member.team, team.id),
                        eq(member.user, user.id),
                        eq(member.branch, row.branch)
                    ),
            ],
        })
    ),
})
