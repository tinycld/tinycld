// The types of what a package gives for its reports. `server/reports/registry` makes them public.

import type { ReadDb, User } from 'ferrobase:server'
import type {
    SourceField,
    SourceLink,
} from '@tinycld/core/shared/internal/reports/definition/sources'

/** The person whom a report is for. Each read is with the rights of this person. */
export interface ReportReader {
    readonly user: User
    /** It gives null for a record that this person may not see. */
    readonly db: ReadDb
    /** The query of the address of the page with the report. */
    readonly query: Readonly<Record<string, string>>
}

export interface ReportField extends SourceField {
    /** The field of the collection, when its name is not `key`. A source with `parts` names it in each part. */
    column?: string
}

/** One collection of a source that joins the rows of more than one. */
export interface SourcePart {
    /** The address, such as `zoo/feedings`. */
    collection: string
    /**
     * The field of this collection for each key: a field of the source, the `field` of a `toOne` link, or the `backField`
     * of a link of another source. A key that is not here is null in the rows of this part.
     */
    columns?: Readonly<Record<string, string>>
    /** One value for all rows of this part, by the key of the field, such as the kind of a document. */
    values?: Readonly<Record<string, string | number | boolean>>
}

/** Only the rows with this value in the field `field` of the source. */
export interface SourceCondition {
    field: string
    equals: string | number | boolean
}

/** Records that a report can start from, or get to by a link. */
export interface ReportSource {
    /** `<package>.<name>`. Saved reports hold it, so it never changes. */
    key: string
    label: string
    /** The one collection, or two or more `parts`, whose rows are together the rows of the source. */
    reads: { readonly collection: string } | { readonly parts: readonly SourcePart[] }
    /** Each source also has the field `id`, which is not here. */
    fields: readonly ReportField[]
    links: readonly SourceLink[]
    /** The present key for each old key of a field or a link, so a saved report still works after a change of the name. */
    aliases?: Readonly<Record<string, string>>
    /** The collections that `admit`, `heading`, `currency` and `fiscalStartMonth` read. A change in one runs an open report again. */
    watch?: readonly string[]
    /** The source is too large to read again at each change. An open report runs again only when the person asks. */
    notLive?: boolean
    /** Why a slow read rule does no harm here, such as "it has less than 100 rows". Without it, `pnpm run check` fails. */
    slowRule?: string
    /**
     * The columns of this source that have a read rule of their own, by their name in the collection. A condition on one of them
     * uses no index. The server cannot read the schema, so without this list a report with such a condition fails.
     * An interim for G152 of FERROBASE-GAPS.md.
     */
    maskedColumns?: readonly string[]
    /** Throws a `ReaderRefused` for a reader whom the package cannot serve. It runs before the report reads a row. */
    admit?(reader: ReportReader): Promise<void>
    /** The name above the title of a report that starts from this source. Without it, the name of the organization. */
    heading?(reader: ReportReader): Promise<string>
    /** The currency of the amounts that name no currency field, and of the totals of a report with no rows. */
    currency?(reader: ReportReader): Promise<string>
    /** 1 to 12. Without it, 1. */
    fiscalStartMonth?(reader: ReportReader): Promise<number>
    /**
     * The rows that a page with this query is about. Each read of this source has these conditions, also by a link, in a
     * lookup and for the options of a param. No condition, or one whose value is undefined, empty or `NaN`, gives no row: a
     * query without its part never shows the rows of all pages. `Number('')` is 0, so test for an empty text first:
     * `year ? [{ field: 'year', equals: Number(year) }] : []`.
     */
    scope?(query: Readonly<Record<string, string>>): readonly SourceCondition[]
}

/** A report that comes with a package. */
export interface ShippedReport {
    /** `<package>.<name>`. It never changes. */
    key: string
    title: string
    description?: string
    /** The definition, as a saved report holds it. */
    spec: unknown
    /** From 1. Raise it with each change of the title, the description or the definition. */
    revision: number
    /** Core does not publish the report. It has no function with which the package shares it. */
    unpublished?: boolean
    /** The report runs again at each change, also when its source has `notLive`. */
    live?: boolean
}
