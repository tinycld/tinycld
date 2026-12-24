// The native file uses `One.Storage`. Not here: a unit test runs in Node, which cannot load `one`.
// A function, because the read of `localStorage` throws in a browser that blocks site data.
export const getKeyValueStorage = () => localStorage

/** The keys of all parts of the app. */
export function storedKeys(): string[] {
    const store = localStorage
    return Array.from({ length: store.length }, (_, at) => store.key(at) ?? '')
}
