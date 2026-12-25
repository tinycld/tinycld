import { usePackage } from '@ferrobase/client/react'
import { RulesPanel } from '@tinycld/core/client/components/rules/RulesPanel'
import { RunHistory } from '@tinycld/core/client/internal/components/rules/RunHistory'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import type { RuleScope } from '@tinycld/core/client/internal/lib/automation/draft'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { selectedA11y } from '@tinycld/core/client/lib/a11y-state'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import schema from '@tinycld/core/schema'
import { useNavigation } from 'one'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

export function RulesScreen() {
    return (
        <CoreSettingsScreen id="account-rules" title="Rules" help="core:rules">
            <RulesForRole />
        </CoreSettingsScreen>
    )
}

function RulesForRole() {
    const { isReady, isGuest } = useCurrentRole()
    if (!isReady) return null
    // The rules of the server give a guest no rule, so a guest would see an empty list and a button that always fails
    if (isGuest) return <ListMessage text="A guest cannot use rules." />
    return <Rules />
}

const RULES_HREF = appHref('settings/rules')

/** The rule of the address `?rule=<id>`: the notification of a rule that failed opens it. */
function useLinkedRule() {
    const { pathname, params } = useUrl<{ rule?: string }>()
    // On native, this page stays mounted below the next one, whose address can have a param with the same name
    const linked = pathname === RULES_HREF ? params.rule : undefined
    // The dialog still shows the rule while it slides out
    const [shown, setShown] = useState(linked)
    if (linked && linked !== shown) setShown(linked)
    const rules = usePackage('core').collection(schema.rules)
    const { record } = useRecord(rules, shown)
    return { isOpen: Boolean(linked), id: shown, scope: record?.scope }
}

function Rules() {
    const { isAdmin } = useCurrentRole()
    const navigation = useNavigation()
    const linked = useLinkedRule()
    const [scope, setScope] = useState<RuleScope>('personal')
    // One time for each link: the linked rule can go away or change, and the list below an open dialog must stay
    const [followed, setFollowed] = useState<string>()
    if (linked.isOpen && linked.scope !== undefined && linked.id !== followed) {
        setFollowed(linked.id)
        setScope(linked.scope)
    }
    // Not a replace of the page: on native, One then makes this page the only one, and the system back closes the app.
    // And not `setParams`: One writes a param that is undefined as `?rule=undefined`. The page has no other param.
    const closeLinked = () => navigation.replaceParams({})
    return (
        <View className="gap-4">
            <ScopeTabs scope={scope} onChange={setScope} />
            <ScopeHint isVisible={scope === 'org'} canEdit={isAdmin} />
            <RulesPanel scope={scope} canEdit={scope === 'personal' || isAdmin} />
            <LinkedHistory id={linked.id} isOpen={linked.isOpen} onClose={closeLinked} />
        </View>
    )
}

interface LinkedHistoryProps {
    id: string | undefined
    isOpen: boolean
    onClose: () => void
}

function LinkedHistory({ id, isOpen, onClose }: LinkedHistoryProps) {
    if (!id) return null
    return <RunHistory isOpen={isOpen} ruleId={id} onClose={onClose} />
}

function ScopeHint({ isVisible, canEdit }: { isVisible: boolean; canEdit: boolean }) {
    if (!isVisible) return null
    const text = canEdit
        ? 'These rules work for everyone, with the access of the admin who last changed what they do.'
        : 'These rules work for everyone. An owner or an admin can change them.'
    return <Text className="text-sm text-muted-foreground">{text}</Text>
}

const TABS = [
    { value: 'personal', label: 'My rules' },
    { value: 'org', label: 'Organization' },
] as const satisfies { value: RuleScope; label: string }[]

function ScopeTabs({ scope, onChange }: { scope: RuleScope; onChange: (next: RuleScope) => void }) {
    const touchTarget = useTouchTarget()
    const tabs = TABS.map(({ value, label }) => {
        const isSelected = value === scope
        const box = isSelected ? 'border-primary bg-primary' : 'border-border'
        return (
            <Pressable
                key={value}
                accessibilityRole="tab"
                {...selectedA11y(isSelected)}
                onPress={() => onChange(value)}
                className={`items-center justify-center rounded-md border px-3 py-1.5 ${box} ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
                testID={`rules-tab-${value}`}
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
        <View accessibilityRole="tablist" className="flex-row gap-1.5">
            {tabs}
        </View>
    )
}
