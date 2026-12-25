/**
 * The address of a row's `open` target (`<package>/<path>`): the build decides where a package is, so `mountOf` gives it.
 * Null for a package with no page in this app: the row then opens nothing.
 */
export function recordHrefOf(
    path: string,
    mountOf: (packageName: string) => string | null | undefined
): string | null {
    const bare = path.replace(/^\//, '')
    const name = bare.split(/[/?#]/, 1)[0] ?? ''
    const mount = name === '' ? null : mountOf(name)
    return mount ? `${mount}${bare.slice(name.length)}` : null
}
