// The definition of a saved report in its row. The build job reads and writes it only here, so that it can move to a
// collection of its own.

/** The definition of a row, as it is stored: nothing has checked it. */
export const specOf = (row: { spec?: unknown }): unknown => row.spec

/** The fields of a row that hold the definition `spec`. */
export const specFields = (spec: unknown) => ({ spec })
