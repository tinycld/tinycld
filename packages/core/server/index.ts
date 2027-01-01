// The server code of core: each area has a directory here, and this file imports it.
import './internal/addressbook'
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
import './internal/shell/preference-count'
import './internal/shell/public-config'
import './internal/sharing/download-limits'
import './internal/terms'
import './internal/upgrades'
import './internal/webhooks'
import './rpc'

// The build puts code that `import()` loads in its own file. It refuses a file that shares code with an entry with no export.
export const hasLazyFiles = true
