// The server code of core: each area has a directory here, and this file imports it.
// The first one: the hooks run in the order of the imports, and the first read of a `json` field parses it. So a value
// that is too large is refused before another hook of the row reads it.
import './internal/shell/stored-size'
import './internal/automation'
import './internal/automation/rules-guard'
import './internal/branding'
import './internal/classifier'
import './internal/forms'
import './internal/notify'
import './internal/offboard'
import './internal/org'
import './internal/quota'
import './internal/reports'
import './internal/setup'
import './internal/shell/public-config'
import './internal/terms'
import './internal/webhooks'
import './rpc'

// The build puts code that `import()` loads in its own file. It refuses a file that shares code with an entry with no export.
export const hasLazyFiles = true
