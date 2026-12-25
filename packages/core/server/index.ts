// The server code of core: each area has a directory here, and this file imports it.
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
// The last one: the hooks run in the order of the imports, and `setup` changes the value of a setting
import './internal/shell/stored-size'

// The build puts code that `import()` loads in its own file. It refuses a file that shares code with an entry with no export.
export const hasLazyFiles = true
