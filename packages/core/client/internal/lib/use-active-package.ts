import { activePackageFromPathname } from '@tinycld/core/client/lib/org-routes'
import { useUrl } from '@tinycld/core/client/lib/use-url'

/** The name of the package whose page is on the screen, or null on a page of the app itself. */
export const useActivePackage = (): string | null => activePackageFromPathname(useUrl().pathname)
