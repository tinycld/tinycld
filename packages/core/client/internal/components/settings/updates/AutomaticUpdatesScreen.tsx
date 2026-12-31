import type { OperatorSetting } from '@ferrobase/client/operator'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { OperatorGate } from '@tinycld/core/client/internal/components/settings/OperatorGate'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { LastUpdate } from '@tinycld/core/client/internal/components/settings/updates/LastUpdate'
import {
    FixedValue,
    SettingNotes,
} from '@tinycld/core/client/internal/components/settings/updates/SettingRows'
import { UpdateWindowFields } from '@tinycld/core/client/internal/components/settings/updates/UpdateWindowFields'
import { useUpdateForm } from '@tinycld/core/client/internal/components/settings/updates/use-update-form'
import {
    FIXED_TEXT,
    settingStateOf,
} from '@tinycld/core/client/internal/lib/operator/setting-state'
import {
    type UpdateSettings,
    type UpdateValues,
    updateSettingsOf,
} from '@tinycld/core/client/internal/lib/operator/update-window'
import {
    useOperatorRead,
    useRefreshOperator,
} from '@tinycld/core/client/internal/lib/operator/use-operator'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { type Control, Toggle } from '@tinycld/core/client/ui/form'
import { useFocusEffect } from 'one'
import { Text, View } from 'react-native'

const WHAT_UPDATES =
    'This updates only the apps that somebody installed on this server from npm. It does not update the server itself, the apps that come with the server, or apps from a directory.'

const SWITCH_LABEL = 'Update apps automatically'

/** When the server updates the apps from npm by itself, and what the last update did. */
export function AutomaticUpdatesScreen() {
    return (
        <CoreSettingsScreen
            id="system-updates"
            title="Automatic updates"
            help="core:automatic-updates"
        >
            <OperatorGate groups={['packages', 'settings:upgrades']}>
                <Updates />
            </OperatorGate>
        </CoreSettingsScreen>
    )
}

function useUpdateSettings() {
    const { data, isError, refetch } = useOperatorRead('settings', async operator => {
        const { keys } = await operator.settings()
        return keys
    })
    const refresh = useRefreshOperator()
    // On native the screen stays below the next one, and another device can change a value or an update can run
    useFocusEffect(() => {
        void refresh()
    }, [refresh])
    return {
        settings: data === undefined ? undefined : updateSettingsOf(data),
        isError,
        retry: () => void refetch(),
    }
}

function Updates() {
    const { settings, isError, retry } = useUpdateSettings()
    if (settings === undefined) {
        return (
            <LoadingOrFailure
                testID="updates-failure"
                what="page"
                isError={isError}
                onRetry={retry}
            />
        )
    }
    return (
        <>
            <UpdateForm settings={settings} />
            <LastUpdate />
        </>
    )
}

function isAllFixed(settings: UpdateSettings) {
    const present = Object.values(settings).filter(entry => entry !== undefined)
    return present.every(entry => settingStateOf(entry) === 'fixed')
}

function UpdateForm({ settings }: { settings: UpdateSettings }) {
    const { control, proofDialog, refusal, canSave, isSaving, save } = useUpdateForm(settings)
    const isNoteAtTop = isAllFixed(settings)
    const canWrite = Object.values(settings).some(entry => entry?.writable)
    return (
        <View className="gap-2">
            <TopNote isVisible={isNoteAtTop} />
            <SettingsGroup title="Apps from npm">
                <View className="p-4">
                    <Text className="mb-3 text-sm text-muted-foreground">{WHAT_UPDATES}</Text>
                    <AutoRow entry={settings.auto} control={control} isNoteAtTop={isNoteAtTop} />
                    <UpdateWindowFields
                        settings={settings}
                        control={control}
                        isNoteAtTop={isNoteAtTop}
                        onSubmit={save}
                    />
                    <Refusal message={refusal} />
                    <SaveButton
                        isVisible={canWrite}
                        isDisabled={!canSave}
                        isSaving={isSaving}
                        onPress={save}
                    />
                </View>
            </SettingsGroup>
            {proofDialog}
        </View>
    )
}

function TopNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-foreground">{FIXED_TEXT}</Text>
}

interface AutoRowProps {
    entry: OperatorSetting | undefined
    control: Control<UpdateValues>
    isNoteAtTop: boolean
}

function AutoRow({ entry, control, isNoteAtTop }: AutoRowProps) {
    if (entry === undefined) return null
    return (
        <View>
            <AutoValue entry={entry} control={control} />
            <SettingNotes entry={entry} isNoteAtTop={isNoteAtTop} />
        </View>
    )
}

function AutoValue({ entry, control }: { entry: OperatorSetting; control: Control<UpdateValues> }) {
    if (!entry.writable) {
        const value = entry.value === 'on' ? 'On' : 'Off'
        return <FixedValue label={SWITCH_LABEL} value={value} testID="updates-auto-value" />
    }
    return <Toggle control={control} name="auto" label={SWITCH_LABEL} testID="updates-auto" />
}

interface SaveButtonProps {
    isVisible: boolean
    isDisabled: boolean
    isSaving: boolean
    onPress: () => void
}

function SaveButton({ isVisible, isDisabled, isSaving, onPress }: SaveButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton
            testID="updates-save"
            isDisabled={isDisabled}
            onPress={onPress}
            className="self-start"
        >
            <ButtonText>{isSaving ? 'Saving…' : 'Save'}</ButtonText>
        </ServerActionButton>
    )
}
