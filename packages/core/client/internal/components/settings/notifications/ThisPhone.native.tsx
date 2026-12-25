import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { device } from '@tinycld/core/client/internal/lib/notify/device'
import {
    ASK,
    type PhoneStep,
    phoneStepOf,
} from '@tinycld/core/client/internal/lib/notify/phone-step'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { log } from '@tinycld/core/client/lib/logger'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Linking, Text, View } from 'react-native'

const turnOn = () => {
    device.turnOn().catch(({ name, code }) => log.error('core.notify.turn-on', { name, code }))
}
const openSettings = () => {
    Linking.openSettings().catch(error => log.error('core.notify.open-settings', error))
}

const ACTIONS = { turnOn, openSettings }

function useStep(): PhoneStep | null {
    const permission = device.usePermission(({ state }) => state)
    const registration = device.useThisPhone(phone => phone.registration)
    return phoneStepOf(permission, registration)
}

/** If this phone shows the notifications, and what the user can do about it. */
export function ThisPhone() {
    const step = useStep()
    if (step === null) return null
    return (
        <SettingsGroup title="This phone">
            <StepRow step={step} />
        </SettingsGroup>
    )
}

/** In the list of the bell, until the user decided. The settings have the other states. */
export function ThisPhonePrompt() {
    const step = useStep()
    if (step !== ASK) return null
    return (
        <View className="mb-2 rounded-xl border border-border bg-surface">
            <StepRow step={step} />
        </View>
    )
}

function StepRow({ step: { text, button } }: { step: PhoneStep }) {
    return (
        <View className="min-h-11 flex-row items-center gap-3 px-4 py-3">
            <Text className="min-w-0 flex-1 text-sm text-foreground">{text}</Text>
            <StepButton button={button} />
        </View>
    )
}

function StepButton({ button }: { button: PhoneStep['button'] }) {
    const touchTarget = useTouchTarget()
    if (button === undefined) return null
    return (
        <Button
            variant="outline"
            size="sm"
            className={touchTarget}
            onPress={ACTIONS[button.action]}
        >
            <ButtonText>{button.label}</ButtonText>
        </Button>
    )
}
