import { LabelManagerPanel } from '@tinycld/core/client/internal/components/labels/LabelManagerPanel'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'

export function LabelsScreen() {
    return (
        <CoreSettingsScreen id="account-labels" title="Labels" help="core:labels" isVirtualList>
            <LabelManagerPanel />
        </CoreSettingsScreen>
    )
}
