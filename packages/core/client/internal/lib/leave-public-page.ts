import { goBack } from '@tinycld/core/client/internal/lib/page-moves'

/** Goes back from a public page. On native the root stack has the page before, with its state. */
export const leavePublicPage = () => goBack()
