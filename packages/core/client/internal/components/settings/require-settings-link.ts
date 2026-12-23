/**
 * The row of the screen `id`. A screen types its id a second time, and a different one can give it another audience, so
 * a screen with no row fails.
 */
export function requireSettingsLink<Link extends { id: string }>(
    links: readonly Link[],
    id: string
): Link {
    const link = links.find(row => row.id === id)
    if (link === undefined) {
        throw new Error(
            `No row of the settings page has the id "${id}". Add the row to a list in client/internal/components/settings/links/.`
        )
    }
    return link
}
