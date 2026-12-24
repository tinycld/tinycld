import { isPageOnItsWay } from '@tinycld/core/client/internal/lib/page-moves'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useReadCommittedUrl } from '@tinycld/core/client/lib/use-url'
import type { Href } from 'one'

/**
 * For a press that saves and then opens a page. Call the function at the press, and the one that it gives at the end of the
 * save: that one does nothing when the user is not on the page `from`, or is on the way to another page. For some seconds
 * after a download in the same tab it also does nothing (see `DOCUMENT_LOAD_MS`): the save is good, and the user goes on by
 * hand.
 */
export function useOpenAfterSave() {
    const readUrl = useReadCommittedUrl()
    const readPath = () => readUrl()?.pathname
    return (href: Href, from: string | undefined = readPath()) =>
        () => {
            const here = readPath()
            const isStillThere = here === undefined || here === from
            if (isStillThere && !isPageOnItsWay()) openPage(href)
        }
}
