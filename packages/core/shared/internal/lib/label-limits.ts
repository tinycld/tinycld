// The longest texts of a label and of its use on a record, in the units of `String.length`. A text field of the schema has
// no maximum, and the app of each user loads the shared labels. For the server, and for the form with `isAtMost`: `max` of
// zod counts in another way.

/** Also for the name of an option of the classifier: a save there makes a label with the same name. */
export const LABEL_NAME_MAX = 60
/** The audit log copies it. The app writes a color such as `#4a86e8`. */
export const LABEL_COLOR_MAX = 32
/** The address of a collection, such as `widgets/parts`. The name of a package has at most 32 characters. */
export const ASSIGNMENT_COLLECTION_MAX = 130
/** The length of each id of a record. */
export const ASSIGNMENT_RECORD_MAX = 26
/**
 * The labels of one user on one record. The delete of a record deletes all of them in one write, so without a limit one
 * user could make a record that nobody can delete.
 */
export const ASSIGNMENTS_PER_RECORD_MAX = 100
