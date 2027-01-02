/** A record as the person who looks reads it. A field that this person may not read has no key. */
export type PickerRecord = Readonly<{ id: string } & Record<string, unknown>>

/** Where a person picks a record: as a param of an action, or as the value of a condition. */
export type PickerUse = 'action' | 'condition'

/** Why a person cannot choose a record, by its id. A record with no reason can be chosen. */
export type PickerReasons = Readonly<Record<string, string>>

/** How the rule builder lists and names the records of one collection. */
export interface RecordPicker {
    /** The field that orders the list. Give it an index for a collection that grows. */
    orderBy: string
    /** The name that a person reads. */
    name: (record: PickerRecord) => string
    /**
     * Makes the typed text search on the server, which finds each record: the text field of the name, which the `search`
     * index of the collection in your `schema.ts` has. The server finds whole words, and the start of the last one.
     * Without it, the list searches the names of the first 1,000 records only.
     */
    search?: string
    /** A field that has the id of another record of the same collection, such as the folder of a folder. */
    within?: string
    /**
     * A second line in the list, for records with the same name. `within` is the record that the field `within` names,
     * when this person can read it. An empty text is no line. It is not called while that record can still load.
     */
    detail?: (record: PickerRecord, within: PickerRecord | undefined) => string
    /**
     * False leaves a record out of the list, such as one in a trash. A rule that has such a record still shows its
     * name. `relationMatch` of the definition needs no line here: the list and the server use it.
     */
    offers?: (record: PickerRecord) => boolean
    /**
     * A hook for the records on the screen, at most 50 `ids`. A record with a reason stays in the list, cannot be
     * chosen, and shows the reason. Give `null` while the answer loads: the records then stay as the answer before had
     * them, and a new one can be chosen. When the load fails, give an empty object. It is a help for the eye and no
     * right: the server must refuse such a record at the save.
     */
    useReasons?: (ids: readonly string[], use: PickerUse) => PickerReasons | null
}

/**
 * The pickers of a package, by the address of its collection (`widgets/orders`): the default export of a small module,
 * which the manifest gives to the slot `core.recordPickers`. A package gives pickers of its own collections only.
 */
export type RecordPickers = Readonly<Record<string, RecordPicker>>
