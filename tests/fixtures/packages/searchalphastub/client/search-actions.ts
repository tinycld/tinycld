import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import type { Href } from 'one'

const onSelect = (row: SearchRow) => openPage(`${packageHref('searchalphastub')}/${row.id}` as Href)

export const useSearchActions = () => ({ onSelect })
