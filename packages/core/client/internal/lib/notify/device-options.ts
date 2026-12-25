/** What the server must know of this phone. Android has only one push service, and it has no sandbox. */
export function deviceOptionsOf(os: string, isDevelopment: boolean) {
    if (os !== 'ios') return { platform: 'android', environment: 'production' } as const
    // The binary has the other half: `apsEnvironment` in `vite.config.ts`
    return { platform: 'ios', environment: isDevelopment ? 'sandbox' : 'production' } as const
}
