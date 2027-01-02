// The saved reports and their shares. A share gives one user, or each member of a group, the definition of a report as
// viewer or editor. Each reader still runs it with their own rights.
import {
    and,
    bool,
    type CollectionDefinition,
    collection,
    date,
    enumOf,
    eq,
    exists,
    int,
    isNull,
    json,
    ne,
    not,
    or,
    type RowProxy,
    type RuleExpr,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'
import { org } from './org'
import { isOwnerOrAdmin, notGuest } from './roles'
import { throughGroup } from './through-group'

const reportFields = {
    // Not `cascade`: the delete of a user keeps its row, and only the offboard code removes a report. `restrict` also
    // stops a purge of the row from removing one with no word.
    owner: relation('users', { required: true, onDelete: 'restrict', offboard: 'reassign' }),
    title: text({ required: true }),
    description: text(),
    spec: json({ required: true }),
    source: text(),
    published: bool({ default: false }),
    published_by: relation('users', { onDelete: 'setNull' }),
    broken: json(),
    // Null for a report of a user: a unique index takes each null
    shipped_key: text({ unique: true }),
    shipped_revision: int(),
    // The package whose guests read this report, or null. The server sets it at each save (`guest-package.ts`)
    guest_package: text(),
    // The server sets it at each save of a person, whatever the client sends. The default lets a client leave it out
    updated: date({ required: true, default: 0 }),
}

const shareFields = {
    report: relation('reports', { required: true, onDelete: 'cascade' }),
    user: relation('users', { onDelete: 'cascade' }),
    group_id: relation('user_groups', { onDelete: 'cascade' }),
    role: enumOf(['viewer', 'editor'], { required: true }),
}

// `required` refuses only null, not an empty text
const hasTitle = (row: Pick<RowProxy<typeof reportFields>, 'title'>) => ne(row.title, '')

type ReportId = RowProxy<typeof reportFields>['id'] | RowProxy<typeof shareFields>['report']

/** The user has an editor share of the report, or is in a group with one. */
const hasEditorShare = (reportId: ReportId): RuleExpr =>
    or(
        exists(report_shares, share =>
            and(eq(share.report, reportId), eq(share.user, user.id), eq(share.role, 'editor'))
        ),
        throughGroup(report_shares, share =>
            and(eq(share.report, reportId), eq(share.role, 'editor'))
        )
    )

/**
 * A guest with a level `full` or `readonly` in the package, as `packageAccessOf` gives it: no row is no access. With a
 * null `pkg` no row matches. One `exists` for each level, because its condition takes only `eq`.
 */
function isGuestOfPackage(pkg: RowProxy<typeof reportFields>['guest_package']): RuleExpr {
    const hasLevel = (access: 'full' | 'readonly') =>
        exists(org.org_pkg_access, level =>
            and(eq(level.user, user.id), eq(level.pkg, pkg), eq(level.access, access))
        )
    return and(eq(user.role, 'guest'), or(hasLevel('full'), hasLevel('readonly')))
}

// The rules of the two collections name each other, so TypeScript needs one type. No field has a read rule: without the
// `never`, the type says that each field can be absent, and an aggregate can name none
const reports: CollectionDefinition<typeof reportFields, never, never, never> = collection({
    fields: reportFields,
    indexes: [{ fields: ['owner'] }, { fields: ['source'] }, { fields: ['published'] }],
    fieldRules: {
        // An editor passes the update rule, and must not take the report
        owner: { write: row => eq(row.owner, user.id) },
        published: { write: () => isOwnerOrAdmin() },
        // `or()` of nothing is false: only server code writes these
        source: { write: () => or() },
        published_by: { write: () => or() },
        broken: { write: () => or() },
        shipped_key: { write: () => or() },
        shipped_revision: { write: () => or() },
        guest_package: { write: () => or() },
    },
    rules: {
        read: row =>
            or(
                eq(row.owner, user.id),
                exists(report_shares, share =>
                    and(eq(share.report, row.id), eq(share.user, user.id))
                ),
                throughGroup(report_shares, share => eq(share.report, row.id)),
                and(eq(row.published, true), notGuest()),
                // The one rule for a guest: the list, the run, the param options and the export read through it
                and(eq(row.published, true), isGuestOfPackage(row.guest_package))
            ),
        create: row => and(eq(row.owner, user.id), hasTitle(row)),
        // Also an owner or an admin of the organization, on a published report. An update rule must pass on the stored row
        // and on the new one, and an unpublish makes the new row a draft. `published_by` is set exactly on a published
        // report (`saved.ts`), and the new row of a client still has it, so it says that the stored row is published
        update: row =>
            and(
                or(
                    eq(row.owner, user.id),
                    hasEditorShare(row.id),
                    and(not(isNull(row.published_by)), isOwnerOrAdmin())
                ),
                hasTitle(row)
            ),
        // A hook keeps a shipped report that can run (`saved.ts`): a rule cannot read the json field `broken`
        delete: row => or(eq(row.owner, user.id), and(eq(row.published, true), isOwnerOrAdmin())),
    },
})

// The owner of the report, or an editor share. On an update of a share, `exists` leaves out that share itself: an editor
// cannot change the one share that makes them an editor, and can delete it.
const managesShares = (row: Pick<RowProxy<typeof shareFields>, 'report'>): RuleExpr =>
    or(
        exists(reports, report => and(eq(report.id, row.report), eq(report.owner, user.id))),
        hasEditorShare(row.report)
    )

const hasOneTarget = (row: Pick<RowProxy<typeof shareFields>, 'user' | 'group_id'>) =>
    or(
        and(isNull(row.user), not(isNull(row.group_id))),
        and(isNull(row.group_id), not(isNull(row.user)))
    )

// The owner has each right already
const isForOwner = (row: Pick<RowProxy<typeof shareFields>, 'report' | 'user'>) =>
    exists(reports, report => and(eq(report.id, row.report), eq(report.owner, row.user)))

const report_shares: CollectionDefinition<typeof shareFields, never, never, never> = collection({
    fields: shareFields,
    indexes: [
        { fields: ['report', 'user'], unique: true },
        { fields: ['report', 'group_id'], unique: true },
        { fields: ['user'] },
        { fields: ['group_id'] },
    ],
    rules: {
        read: row => or(eq(row.user, user.id), throughGroup(row.group_id), managesShares(row)),
        create: row => and(managesShares(row), hasOneTarget(row), not(isForOwner(row))),
        update: row => and(managesShares(row), hasOneTarget(row)),
        delete: managesShares,
    },
})

export const savedReports = { reports, report_shares }
