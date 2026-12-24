import { goBack } from '@tinycld/core/client/internal/lib/page-moves'

/**
 * Goes back from a public page. On native a private page below it opens at the landing page: its own state goes away
 * with the frame. The root stack corrects that ("Next pin raise" in `FERROBASE-GAPS.md`).
 */
export const leavePublicPage = () => goBack()
