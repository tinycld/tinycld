// Whether Expo Router wraps this build's routes in React.lazy.
//
// The router reads `process.env.EXPO_ROUTER_IMPORT_MODE`, but that value is
// not available to app code: Expo CLI removes the async-routes transform
// option for every file outside the expo-router package (instantiateMetro.js),
// so the same expression compiles to 'sync' here whatever the routes are. The
// setting itself is in the app config (`extra.router.asyncRoutes`), so this
// applies the rules the bundler applies to it: getAsyncRoutesFromExpoConfig in
// @expo/metro-config, then getAsyncRoutes in babel-preset-expo.

type AsyncRoutesSetting = boolean | string | Record<string, boolean | string | undefined>

export function areRoutesLazy(setting: unknown, platform: string, isDev: boolean): boolean {
    // A production native bundle is never split.
    if (platform !== 'web' && !isDev) return false
    const forPlatform = settingFor(setting as AsyncRoutesSetting | undefined, platform)
    return forPlatform === true || forPlatform === (isDev ? 'development' : 'production')
}

function settingFor(
    setting: AsyncRoutesSetting | undefined,
    platform: string
): boolean | string | undefined {
    if (typeof setting === 'boolean' || typeof setting === 'string') return setting
    if (typeof setting === 'object' && setting !== null) return setting[platform] ?? setting.default
    return undefined
}
