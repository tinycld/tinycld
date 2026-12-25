import { defineSchema } from '@ferrobase/client/schema'
// A relative path: Ferrobase refuses an import by a package name in a schema
import { automation } from './schema/automation'
import { branding } from './schema/branding'
import { forms } from './schema/forms'
import { notify } from './schema/notify'
import { org } from './schema/org'
import { packageState } from './schema/package-state'
import { savedReports } from './schema/reports'
import { shell } from './schema/shell'
import { storage } from './schema/storage'

export default defineSchema({
    ...shell,
    ...org,
    ...forms,
    ...branding,
    ...packageState,
    ...automation,
    ...notify,
    ...storage,
    ...savedReports,
})
