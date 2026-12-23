/**
 * The name that the server has, as far as this screen knows. The answer to a save and the row of the user come on two
 * ways, in any order. So the row of an earlier save can come after the answer to a later one, and it must not take the
 * field back.
 */
export interface SavedName {
    readonly name: string
    /** The names of the rows that came in and have no answer to a save of this screen yet. */
    readonly rows: readonly string[]
    /** The names before the last save, until the row of that save comes. */
    readonly older: readonly string[]
}

export const savedNameOf = (name: string): SavedName => ({ name, rows: [], older: [] })

/** The live row has another name. */
export function nameCameIn(state: SavedName, name: string): SavedName {
    if (state.older.includes(name)) return state
    if (state.older.length > 0 && name === state.name) return savedNameOf(name)
    return { name, rows: [...state.rows, name], older: [] }
}

/** The server took a save of this screen. */
export function saveEnded(state: SavedName, name: string): SavedName {
    const row = state.rows.lastIndexOf(name)
    // The rows come in the order of the server, so the last one is as new as this answer, or newer
    if (row >= 0) return { ...state, rows: state.rows.slice(row + 1) }
    const older = [...state.older, ...state.rows, state.name].filter(before => before !== name)
    return { name, rows: [], older }
}
