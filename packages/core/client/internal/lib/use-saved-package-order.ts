import { useUserPreference } from '@tinycld/core/client/lib/use-user-preference'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const namesSchema = z.array(z.string())

// One list for all renders, so that a reader can use it as a dependency
const NO_NAMES: readonly string[] = []

/**
 * The order of the apps that the signed-in user saved: names of packages, also of ones that are not installed. It is
 * empty when there is none. It works only below `DataProvider`, as `useUserPreference` does.
 */
export function useSavedPackageOrder() {
    const [saved, setNames, { isReady, isError, retry }] = useUserPreference<readonly string[]>(
        'core',
        'pkg_order',
        NO_NAMES
    )
    // The column takes each JSON value
    const names = namesSchema.safeParse(saved).success ? saved : NO_NAMES
    return { names, setNames, isReady, isError, retry }
}
