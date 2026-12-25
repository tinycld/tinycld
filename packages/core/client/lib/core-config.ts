/** The levels of `@tinycld/core/client/lib/logger`, the least severe first. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * What a build of the app decides for itself: its name, its first server, a build for the review of a store. Core works
 * with no config. A value that an operator sets for a server is not here: it is a setting of a package, and the app gets
 * it from `/api/core/public-config` (`lib/public-config`).
 */
export interface CoreConfig {
    /** The name of the product in titles and texts. */
    brandName: string
    /** The server that the native app offers before the user chose one. */
    defaultServer?: string
    /** Calls of the log at this level or above become events of the error reports. The default is `warn`. */
    logLevel?: LogLevel
    /**
     * The push service of Apple that knows the tokens of this binary. With no value it is `sandbox` in a development
     * build and `production` in a release. Only a release that `TINYCLD_APS_ENVIRONMENT=development` built needs it.
     */
    apsEnvironment?: 'sandbox' | 'production'
    /** The build for the review of an app store. */
    reviewMode?: boolean
    /** The account that the sign-in form of a review build fills in. */
    demoEmail?: string
    demoPassword?: string
}

let current: CoreConfig | null = null

/** For the root layout of the app, one time, before the first render: nothing renders again when the config comes later. */
export function configureCore(config: CoreConfig): void {
    if (current) {
        throw new Error('configureCore called twice — only the app root should call this')
    }
    current = config
}

/** The config. It throws when no app gave one: use `getCoreConfigOptional` where core has a default. */
export function getCoreConfig(): CoreConfig {
    if (!current) {
        throw new Error('configureCore must be called before reading config')
    }
    return current
}

/** The config, or null when no app gave one. */
export function getCoreConfigOptional(): CoreConfig | null {
    return current
}

/** Only for tests: the next `configureCore` works again. */
export function __resetCoreConfigForTests(): void {
    current = null
}
