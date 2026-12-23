import { getCoreConfigOptional } from '@tinycld/core/client/lib/core-config'
import { useOrgInfo } from '@tinycld/core/client/lib/use-org-info'
import { Head } from 'one'
import { Platform } from 'react-native'

interface DocumentTitleProps {
    /**
     * Leaf segment — typically the most specific thing on screen
     * (document name, settings section). Null / undefined
     * / blank drops the segment entirely; the tab then shows just the
     * brand + optional org + optional pkg.
     */
    title?: string | null
    /**
     * Middle segment — typically the package or area name ("Settings",
     * "Help"). Omit on screens that already say what they
     * are (e.g. the org root).
     */
    pkg?: string
    /**
     * When false, suppresses the org segment even if a current org is
     * available. Use on pre-auth screens (Connect, Setup), or on the
     * org root where `title` itself IS the org name.
     */
    includeOrg?: boolean
    /**
     * Truncates the leaf with an ellipsis past this many characters.
     * Only the leaf is truncated — pkg and org are assumed short.
     * Defaults to 40; pass Infinity to disable.
     */
    maxDetailChars?: number
    /**
     * When false, the tab shows exactly `title` (not trimmed or truncated) with
     * no brand, org or pkg: a page a customer reads, titled by the sender.
     * Defaults to true.
     */
    includeBrand?: boolean
}

/**
 * Sets the browser tab title on web. Renders nothing on native, which has
 * no tab.
 *
 * Final tab string is "<brand>[: <org>][ — <pkg>][ — <title>]", with
 * empty segments dropped. When no segments are present at all the tab
 * collapses to "<brand>". With `includeBrand={false}` the tab is exactly
 * `title`.
 *
 * The brand comes from CoreConfig.brandName, so a fork changes it in one
 * place.
 */
export function DocumentTitle(props: DocumentTitleProps) {
    if (Platform.OS !== 'web') return null
    return <DocumentTitleWeb {...props} />
}

function DocumentTitleWeb({
    title,
    pkg,
    includeOrg = true,
    maxDetailChars = 40,
    includeBrand = true,
}: DocumentTitleProps) {
    const brand = getCoreConfigOptional()?.brandName ?? 'TinyCld'
    const { org } = useOrgInfo()
    const text = includeBrand
        ? brandedTitle({ brand, orgName: includeOrg ? org?.name : '', pkg, title, maxDetailChars })
        : (title ?? '')
    return (
        <Head>
            <title>{text}</title>
        </Head>
    )
}

function brandedTitle({
    brand,
    orgName: rawOrgName,
    pkg,
    title,
    maxDetailChars,
}: {
    brand: string
    orgName?: string
    pkg?: string
    title?: string | null
    maxDetailChars: number
}) {
    const segments: string[] = []
    const orgName = rawOrgName?.trim() ?? ''
    // Suppress the org segment when it just repeats the brand — a standalone
    // deployment whose setup-wizard app name is the default would otherwise
    // title every tab "TinyCld: tinycld — …".
    if (orgName && orgName.toLowerCase() !== brand.toLowerCase()) {
        segments.push(orgName)
    }
    if (pkg?.trim()) segments.push(pkg.trim())
    const leaf = typeof title === 'string' ? title.trim() : ''
    if (leaf) {
        const truncated =
            leaf.length > maxDetailChars ? `${leaf.slice(0, maxDetailChars - 1)}…` : leaf
        segments.push(truncated)
    }

    return segments.length > 0 ? `${brand}: ${segments.join(' — ')}` : brand
}
