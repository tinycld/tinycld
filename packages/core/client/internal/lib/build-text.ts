import { build } from 'ferrobase:packages'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'

/** The version of an installed package with the start of its commit, such as `1.2.0 (0a1b2c3)`. */
export function versionText(name: string): string {
    const entry = build.packages[name]
    if (entry === undefined) return 'unknown'
    // A build with no git repository has no commit of a package. Core is in the repository of the app, whose commit the
    // builder can give then.
    const commit = entry.commit ?? (name === 'core' ? build.app.commit : null)
    return commit === null ? entry.version : `${entry.version} (${commit.slice(0, 7)})`
}

/** Null when the build got no `SOURCE_DATE_EPOCH`: a build reads no clock. */
export const builtText = (): string | null =>
    build.app.builtAt === null ? null : formatDate(build.app.builtAt)
