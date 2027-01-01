import type { OperatorSetting } from '@ferrobase/client/operator'
import type { Page, Request } from '@playwright/test'

export const SETTINGS_ROUTE = '/api/ferrobase/v1/operator/settings'

/** A dry run of a setting checks the value and writes nothing. */
export const isDryRun = (request: Request): boolean =>
    request.postData()?.includes('"dryRun":true') === true

/**
 * Gives the page each setting as `change` makes it from the one of the server, for a state that
 * a test cannot make: only a restart makes it, or only another person.
 */
export const changeSettings = (page: Page, change: (setting: OperatorSetting) => OperatorSetting) =>
    page.route(`**${SETTINGS_ROUTE}`, async route => {
        const response = await route.fetch()
        const json: { keys: OperatorSetting[] } = await response.json()
        await route.fulfill({ response, json: { ...json, keys: json.keys.map(change) } })
    })

/** The keys of the settings of the server that the page writes, in their order. */
export function watchSettingWrites(page: Page): string[] {
    const keys: string[] = []
    page.on('request', request => {
        const { pathname } = new URL(request.url())
        if (request.method() !== 'PUT' || !pathname.startsWith(`${SETTINGS_ROUTE}/`)) return
        if (isDryRun(request)) return
        keys.push(pathname.slice(SETTINGS_ROUTE.length + 1))
    })
    return keys
}
