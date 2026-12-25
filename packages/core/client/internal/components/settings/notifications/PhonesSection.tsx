import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    notePhoneRows,
    removePhone,
    useThisPhoneId,
} from '@tinycld/core/client/internal/lib/notify/this-phone'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { useFocusEffect } from 'one'
import { useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

const PHONES_KEY = 'settings.phones'
const REMOVE_PHONE = 'settings.phones.remove'

/** The phones that get the pushes of the user. No live row has them. */
function usePhones() {
    const accountStep = useAccountStep()
    const queryClient = useQueryClient()
    // The list changes when this phone registers, so its id is a part of the key
    const thisPhone = useThisPhoneId()
    const query = useQuery({
        queryKey: [PHONES_KEY, thisPhone],
        queryFn: async () => {
            const devices = await accountStep(auth => auth.push.devices())
            const working = devices.filter(({ disabledAt }) => disabledAt === null)
            const ids = working.map(({ id }) => id)
            notePhoneRows(thisPhone, ids)
            const phones = devices.map(({ id, platform, lastSeenAt, disabledAt }) => ({
                id,
                name: platform === 'ios' ? 'iPhone or iPad' : 'Android phone',
                isThisPhone: id === thisPhone,
                isOff: disabledAt !== null,
                lastSeenAt,
            }))
            // This phone, then the one of the last use
            return phones.sort(
                (a, b) =>
                    Number(b.isThisPhone) - Number(a.isThisPhone) || b.lastSeenAt - a.lastSeenAt
            )
        },
        retry: (failures, error) => !isSessionEnd(error) && failures < 1,
    })
    const refresh = () => queryClient.invalidateQueries({ queryKey: [PHONES_KEY] })
    // On native the screen stays below the next one, and another device can change the list
    useFocusEffect(() => {
        void queryClient.invalidateQueries({ queryKey: [PHONES_KEY] })
    }, [queryClient])
    return { ...query, refresh }
}

type Phone = NonNullable<ReturnType<typeof usePhones>['data']>[number]

function textOf({ isThisPhone, isOff, lastSeenAt }: Phone): string {
    if (isThisPhone) return 'This phone'
    const seen = `Last seen ${formatTimeAgo(lastSeenAt)}`
    return isOff ? `Gets no notifications now. ${seen}` : seen
}

/** The phones of the user, on web too: a lost phone is not there to remove itself. */
export function PhonesSection() {
    const { data: phones, isError, refetch, refresh } = usePhones()
    const list = useRef<ViewInstance>(null)
    const onRemoved = async () => {
        await refresh()
        // The button that had the focus is gone with its row
        if (list.current) moveFocus(list.current)
    }
    const rows = (phones ?? []).map((phone, index) => (
        <PhoneRow key={phone.id} phone={phone} isFirst={index === 0} onRemoved={onRemoved} />
    ))
    return (
        <SettingsGroup title="Your phones">
            <View
                ref={list}
                // Native drops a plain view, and the cursor of a screen reader needs one
                collapsable={false}
                tabIndex={-1}
                accessibilityLabel="Your phones"
                className="web:outline-none"
            >
                {rows}
            </View>
            <NoPhones isVisible={phones?.length === 0} />
            <LoadFailure
                testID="phones-failure"
                what="value"
                isVisible={isError}
                onRetry={() => void refetch()}
            />
        </SettingsGroup>
    )
}

function NoPhones({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="px-4 py-3 text-sm text-muted-foreground">
            No phone gets your notifications. Sign in to the app on your phone and turn them on
            there.
        </Text>
    )
}

interface PhoneRowProps {
    phone: Phone
    isFirst: boolean
    onRemoved: () => Promise<void>
}

function PhoneRow({ phone, isFirst, onRemoved }: PhoneRowProps) {
    const touchTarget = useTouchTarget()
    const accountStep = useAccountStep()
    // In the row, so that two phones can go at the same time
    const remove = useMutation({
        mutationKey: [REMOVE_PHONE],
        mutationFn: () => accountStep(auth => removePhone(auth, phone.id)),
        onSuccess: onRemoved,
        onError: showRefusal(REMOVE_PHONE, {}),
    })
    const label = remove.isPending ? 'Removing…' : 'Remove'
    const text = textOf(phone)
    return (
        <View
            testID="phone-row"
            className={`min-h-16 flex-row items-center gap-3 px-4 py-2 ${isFirst ? '' : 'border-t border-border'}`}
        >
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base text-foreground">{phone.name}</Text>
                <Text className="text-sm text-muted-foreground">{text}</Text>
            </View>
            <ServerActionButton
                variant="outline"
                size="sm"
                className={touchTarget}
                // Two phones can have the same name
                accessibilityLabel={`${label} ${phone.name}, ${text}`}
                onPress={() => {
                    // The button stays enabled, because a browser takes the focus from a disabled one
                    if (!remove.isPending) remove.mutate()
                }}
            >
                <ButtonText>{label}</ButtonText>
            </ServerActionButton>
        </View>
    )
}
