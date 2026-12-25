// The functions of core that a client calls. `ferrobase types` writes their types from this file. Each area defines its
// own, and exports them here.
export { automationCatalog } from './internal/automation'
export { automationRetry, automationRun } from './internal/automation/calls'
export { classifierStatus, classifierVerify } from './internal/classifier/functions'
export { ensureDefaultFormCall } from './internal/forms/default-form-rpc'
export { formSubmissions } from './internal/forms/web/submissions-page'
export { notifySelf } from './internal/notify/functions'
export { auditFacets } from './internal/org/audit-facets'
export { deleteGroup } from './internal/org/delete-group'
export { persons } from './internal/org/persons'
export { seatLimit, storageHeadroom } from './internal/quota/functions'
export { storageUseByUser } from './internal/quota/use-by-user'
export { removalDrafts } from './internal/reports/removal-drafts'
