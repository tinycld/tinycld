import type { SearchContribution } from '@tinycld/core/shared/lib/search/types'

const search: SearchContribution = { load: () => import('./search-actions') }
export default search
