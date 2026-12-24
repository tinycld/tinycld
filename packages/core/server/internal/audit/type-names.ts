// `auditCollection` fills it at the load of the server code, so it is the same in each runtime. Read it when a call comes:
// the packages load after core.
const names = new Map<string, string>()

export function addTypeName(address: string, name: string): void {
    names.set(address, name)
}

/** The words that the package gave for its collection, or null. */
export const typeNameOf = (address: string): string | null => names.get(address) ?? null
