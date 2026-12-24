import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import { type Href, router } from 'one'

const onSelect = (row: SearchRow) =>
    router.push(`${packageHref('searchalphastub')}/${row.id}` as Href)

export const useSearchActions = () => ({ onSelect })
