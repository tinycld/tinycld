import type { PreviewRegistryEntry } from '@tinycld/core/client/file-viewer/types'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'

/** The viewers of core by their pattern. The one for `*` takes each file that no other one takes. */
export interface DefaultPreviews {
    readonly [pattern: string]: PreviewRegistryEntry
    readonly '*': PreviewRegistryEntry
}

/**
 * The viewer of a type. In each list, the full type wins over the group, and the group over `*`. The list of the packages
 * comes first as a whole: `text/*` of a package wins over `text/plain` of core.
 */
export function pickPreview(
    mimeType: string,
    given: ReadonlyMap<string, PreviewRegistryEntry>,
    defaults: DefaultPreviews
): PreviewRegistryEntry {
    const type = plainMimeType(mimeType)
    const patterns = [type, `${type.split('/')[0]}/*`, '*']
    const ofPackage = patterns.find(pattern => given.has(pattern))
    const found = ofPackage === undefined ? undefined : given.get(ofPackage)
    if (found) return found
    return defaults[patterns.find(pattern => Object.hasOwn(defaults, pattern)) ?? '*']
}
