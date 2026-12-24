import { z } from 'zod'

/** What the search function of a package gets. */
export interface SearchRequest {
    /** Terms that must match. A search index ignores a term that it cannot hold, such as one with only signs. */
    include: string[]
    /** Terms that must not match. */
    exclude: string[]
    /** The largest number of rows in the answer. */
    limit: number
}

/** One match, as a package gives it. */
export interface SourceRow {
    /** The id of the record, unique in the package. */
    id: string
    /** The name that a user knows: the name of a file, the subject of a message. */
    title: string
    /** What tells the record from others, such as 'Grace Hopper · Inbox'. */
    subtitle?: string
    /** A detail at the end of the line, such as the name of a folder. */
    meta?: string
    /** The date that orders the rows, in ms, or null. */
    at: number | null
    /** Values that only the package itself uses, for example to open the record. */
    fields?: Record<string, string | number | boolean>
}

/** `more` says that there are more matches than rows. No number tells how many. */
export interface SearchAnswer {
    rows: SourceRow[]
    more: boolean
}

/** Removes each key that it does not know, so an answer cannot name another package. */
export const searchAnswerSchema: z.ZodType<SearchAnswer> = z.object({
    rows: z.array(
        z.object({
            id: z.string().min(1),
            title: z.string(),
            subtitle: z.string().optional(),
            meta: z.string().optional(),
            at: z.number().nullable(),
            fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        })
    ),
    more: z.boolean(),
})

/** One line of the search. */
export interface SearchRow extends SourceRow {
    /** The name of the package that gave the row. The search sets it, not the package. */
    package: string
}

/** What a package gives to the search in the client. */
export interface SearchAdapterModule {
    /**
     * Gives the function that opens a row.
     *
     * The search calls the hook of each package while it is open, also of a package with no rows. So the hook only takes
     * the router or a store: it never reads, subscribes or writes.
     */
    useSearchActions: () => { onSelect: (row: SearchRow) => void }
}

/** The default export of the entry in the slot `core.search`. Keep the module small, and load the actions from it. */
export interface SearchContribution {
    /** The name of the package in the search. Without it, the label of the navigation. */
    label?: string
    /** Loads the actions, when the search opens. */
    load: () => Promise<SearchAdapterModule>
}
