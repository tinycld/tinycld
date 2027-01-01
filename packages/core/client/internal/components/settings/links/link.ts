// The type of a row. It is not in `core-settings-links.ts`, which imports the lists: that would be a cycle.
import type { OperatorGroupName } from '@ferrobase/client/operator'
import type { LucideIcon } from 'lucide-react-native'

/** A screen of core on the settings page. */
export interface CoreSettingsLink {
    /** The id that `CoreSettingsScreen` of the screen has. Its prefix gives the audience. */
    id: string
    /** The address below `/a/settings/`, such as `profile`. */
    path: string
    label: string
    icon: LucideIcon
    group: 'Account' | 'This device' | 'Organization' | 'System' | 'About'
    /** For a screen that is not there on each platform or server. It is no hook. */
    isVisible?: () => boolean
    /** False hides an `account-…` screen from a guest, and while the role is not known. The screen still refuses one. */
    isForGuests?: boolean
    /**
     * A screen of an operator function: the row is there only for a user who holds each of these groups. The screen still
     * refuses others, and so does the server.
     */
    operatorGroups?: readonly OperatorGroupName[]
}
