// The native file uses `One.Storage`. Not here: a unit test runs in Node, which cannot load `one`.
export const keyValueStorage = localStorage
