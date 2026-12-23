// The native file uses `One.Storage`. Not here: a unit test runs in Node, which cannot load `one`.
// A function, because the read of `localStorage` throws in a browser that blocks site data.
export const getKeyValueStorage = () => localStorage
