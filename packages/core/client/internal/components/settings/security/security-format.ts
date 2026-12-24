type Names = readonly (readonly [RegExp, string])[]

const nameIn = (names: Names, text: string) => names.find(([sign]) => sign.test(text))?.[1]

// What the network libraries of the two platforms send for the installed app
const APPS: Names = [
    [/\bCFNetwork\//, 'App on iOS'],
    [/^okhttp\//, 'App on Android'],
]

// The order matters: almost each browser also names Chrome or Safari
const BROWSERS: Names = [
    [/\bEdg(A|iOS)?\//, 'Edge'],
    [/\bOPR\//, 'Opera'],
    [/\bSamsungBrowser\//, 'Samsung Internet'],
    [/\b(Firefox|FxiOS)\//, 'Firefox'],
    [/(Chrome|CriOS)\//, 'Chrome'],
    [/\bVersion\/.*Safari\//, 'Safari'],
]

// Android also names Linux, and an iPhone also names Mac OS X
const SYSTEMS: Names = [
    [/\biPhone\b/, 'iPhone'],
    [/\biPad\b/, 'iPad'],
    [/\bAndroid\b/, 'Android'],
    [/\bCrOS\b/, 'ChromeOS'],
    [/\bWindows\b/, 'Windows'],
    [/\bMac OS X\b/, 'macOS'],
    [/\bLinux\b/, 'Linux'],
]

/** A name for the device of a session, such as "Chrome on macOS", from the header `User-Agent` of its sign-in. */
export function deviceName(userAgent: string): string {
    const app = nameIn(APPS, userAgent)
    if (app !== undefined) return app
    const browser = nameIn(BROWSERS, userAgent)
    const system = nameIn(SYSTEMS, userAgent)
    if (system === undefined) return browser ?? 'Unknown device'
    return `${browser ?? 'Browser'} on ${system}`
}

const SCOPES: readonly (readonly [string, string])[] = [
    ['mail', 'Mail'],
    ['dav', 'Calendar, contacts and files'],
]

/** What an app password opens. `scopes` is the field of its row: the scopes with one space between. */
export function scopeLabels(scopes: string): string {
    const given = scopes.split(' ').filter(scope => scope !== '')
    const known = SCOPES.filter(([scope]) => given.includes(scope)).map(([, label]) => label)
    const others = given.filter(scope => SCOPES.every(([name]) => name !== scope))
    return [...known, ...others].join(' · ')
}
