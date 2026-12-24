import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'

const onSelect = () => openPage(packageHref('termsstub') as Href)

export const useSearchActions = () => ({ onSelect })
