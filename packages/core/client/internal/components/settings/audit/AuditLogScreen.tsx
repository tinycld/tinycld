import { AuditChanges } from '@tinycld/core/client/internal/components/settings/audit/AuditChanges'
import { AuthEvents } from '@tinycld/core/client/internal/components/settings/audit/AuthEvents'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { selectedA11y } from '@tinycld/core/client/lib/a11y-state'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

export function AuditLogScreen() {
    return (
        <CoreSettingsScreen id="audit-log" title="Audit log" help="core:audit-log" isVirtualList>
            <AuditTabs />
        </CoreSettingsScreen>
    )
}

const TABS = [
    { value: 'changes', label: 'Changes' },
    { value: 'sign-ins', label: 'Sign-in events' },
] as const

type Tab = (typeof TABS)[number]['value']

function AuditTabs() {
    const [tab, setTab] = useState<Tab>('changes')
    const content = tab === 'changes' ? <AuditChanges /> : <AuthEvents />
    return (
        <View className="flex-1">
            <TabList selected={tab} onSelect={setTab} />
            {content}
        </View>
    )
}

function TabList({ selected, onSelect }: { selected: Tab; onSelect: (tab: Tab) => void }) {
    const touchTarget = useTouchTarget()
    const tabs = TABS.map(({ value, label }) => {
        const isSelected = value === selected
        const box = isSelected ? 'border-primary bg-primary' : 'border-border'
        return (
            <Pressable
                key={value}
                accessibilityRole="tab"
                {...selectedA11y(isSelected)}
                onPress={() => onSelect(value)}
                className={`items-center justify-center rounded-md border px-3 py-1.5 ${box} ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
                testID={`audit-tab-${value}`}
            >
                <Text
                    className={`text-sm ${isSelected ? 'text-primary-foreground' : 'text-foreground'}`}
                >
                    {label}
                </Text>
            </Pressable>
        )
    })
    return (
        <View className="w-full max-w-[672px] self-center px-4 py-3">
            <View accessibilityRole="tablist" className="flex-row gap-1.5">
                {tabs}
            </View>
        </View>
    )
}
