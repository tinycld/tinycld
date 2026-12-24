/** The packages in the order that a user saved. Those with no saved place come last, in the order of `packages`. */
export function orderPackages<T extends { readonly package: string }>(
    packages: readonly T[],
    saved: readonly string[]
): T[] {
    // A name can be there with no package: a removed one keeps its place for the day it comes back
    const first = [...new Set(saved)].flatMap(name =>
        packages.filter(entry => entry.package === name)
    )
    return [...first, ...packages.filter(entry => !first.includes(entry))]
}

/**
 * The list to save after the user put the visible packages in `order`. `installed` has all packages, also the hidden ones,
 * in the order of `orderPackages`. A name that is not in `order` keeps its position in the list: one of a removed package,
 * or of a hidden app, saved or not. The others take the remaining positions in the new order.
 */
export function mergeOrder(
    saved: readonly string[],
    installed: readonly string[],
    order: readonly string[]
): string[] {
    const isVisible = new Set(order)
    const remaining = [...order]
    return [...new Set([...saved, ...installed])].flatMap(name =>
        isVisible.has(name) ? remaining.splice(0, 1) : [name]
    )
}
