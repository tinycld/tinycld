import type { CollectionHandle } from '@ferrobase/client/schema'

/** A record as the person who looks reads it. A field that this person may not read has no key. */
export type PickerRecord = Readonly<{ id: string } & Record<string, unknown>>

/** How the rule builder lists and names the records of one collection. */
export interface RecordPicker {
    /** The field that orders the list. Give it an index for a collection that grows. */
    orderBy: string
    /** The name that a person reads. */
    name: (record: PickerRecord) => string
    /**
     * Makes the typed text search on the server, which finds each record. `collection` is the one of your `schema.ts`,
     * with a `search` index that has `field`, the text field of the name. The server finds whole words, and the start of
     * the last one. Without it, the list searches the names of the first 1,000 records only.
     */
    search?: { collection: CollectionHandle; field: string }
    /** A field that has the id of another record of the same collection, such as the folder of a folder. */
    within?: string
    /**
     * A second line in the list, for records with the same name. `within` is the record that the field `within` names,
     * when this person can read it. An empty text is no line.
     */
    detail?: (record: PickerRecord, within: PickerRecord | undefined) => string
    /**
     * False leaves a record out of the list, such as one in a trash. A rule that has such a record still shows its
     * name. `relationMatch` of the definition needs no line here: the list and the server use it.
     */
    offers?: (record: PickerRecord) => boolean
}

/**
 * The pickers of a package, by the address of its collection (`widgets/orders`): the default export of a small module,
 * which the manifest gives to the slot `core.recordPickers`. A package gives pickers of its own collections only.
 */
export type RecordPickers = Readonly<Record<string, RecordPicker>>
