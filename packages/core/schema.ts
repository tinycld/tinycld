import { defineSchema } from '@ferrobase/client/schema'
// A relative path: Ferrobase refuses an import by a package name in a schema
import { automation } from './schema/automation'
import { forms } from './schema/forms'
import { org } from './schema/org'
import { shell } from './schema/shell'

export default defineSchema({ ...shell, ...org, ...forms, ...automation })
