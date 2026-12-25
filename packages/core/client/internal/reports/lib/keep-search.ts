/** The segment of core's route `reports/[id]`: the router gives it with the search params. */
const ROUTE_PARAM = 'id'

/** `path` with the search params of an address. A key that `path` has already stays as it is. */
export function keepSearch(path: string, params: Record<string, string | string[] | undefined>) {
    const [route = '', search = ''] = path.split('?', 2)
    const query = new URLSearchParams(search)
    const own = new Set(query.keys())
    for (const [key, value] of Object.entries(params)) {
        if (key === ROUTE_PARAM || own.has(key) || value === undefined) continue
        for (const one of [value].flat()) query.append(key, one)
    }
    const text = query.toString()
    return text ? `${route}?${text}` : route
}
