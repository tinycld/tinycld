import { useNameForm } from '@tinycld/core/client/internal/components/settings/profile/use-name-form'
import type { Profile } from '@tinycld/core/client/internal/components/settings/profile/use-profile'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { TextInput } from '@tinycld/core/client/ui/form'
import { View } from 'react-native'

export function NameSection({ profile }: { profile: Profile }) {
    const { control, onFocus, onBlur, saveOnEnter } = useNameForm(profile)
    return (
        <SettingsGroup title="Name">
            <View className="px-4 pt-4 pb-1">
                <TextInput
                    control={control}
                    name="name"
                    testID="profile-name"
                    accessibilityLabel="Name"
                    hint="Other people see this name. It saves when you leave the field."
                    autoComplete="name"
                    textContentType="name"
                    returnKeyType="done"
                    onFocus={onFocus}
                    onBlur={onBlur}
                    onSubmitEditing={saveOnEnter}
                />
            </View>
        </SettingsGroup>
    )
}
