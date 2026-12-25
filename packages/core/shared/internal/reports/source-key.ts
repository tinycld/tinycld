/** The package of a source. A source key is `<package>.<name>`, and the server refuses another one. */
export function packageOfSource(key: string): string {
    return key.split('.', 1)[0] ?? key
}
