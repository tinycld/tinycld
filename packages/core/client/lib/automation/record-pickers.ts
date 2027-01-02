/** A record as the person who looks reads it. A field that this person may not read has no key. */
export type PickerRecord = Readonly<{ id: string } & Record<string, unknown>>

/** How the rule builder lists and names the records of one collection. */
export interface RecordPicker {
    /** The field that orders the list. Give it an index for a collection that grows. */
    orderBy: string
    /** The name that a person reads and searches. */
    name: (record: PickerRecord) => string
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
