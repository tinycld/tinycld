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
 * The list to save after the user put the visible packages in `order`. A saved name that is not in `order`, such as one
 * of a removed package, keeps its position in the list. The others take the remaining positions in the new order.
 */
export function mergeOrder(saved: readonly string[], order: readonly string[]): string[] {
    const isVisible = new Set(order)
    const remaining = [...order]
    const merged = [...new Set(saved)].flatMap(name =>
        isVisible.has(name) ? remaining.splice(0, 1) : [name]
    )
    return [...merged, ...remaining]
}
