import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Menu } from '@tinycld/core/client/ui/menu'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import type { CustomKind } from '@tinycld/core/shared/lib/forms/definition'
import { useRef, useState } from 'react'
import { View, type ViewInstance } from 'react-native'

interface KindGroup {
    label: string
    kinds: { kind: CustomKind; label: string }[]
}

const GROUPS: KindGroup[] = [
    {
        label: 'Text',
        kinds: [
            { kind: 'text', label: 'Text' },
            { kind: 'textarea', label: 'Long text' },
            { kind: 'markdown', label: 'Markdown' },
            { kind: 'richtext', label: 'Rich text' },
        ],
    },
    {
        label: 'Choices',
        kinds: [
            { kind: 'select', label: 'Choice list' },
            { kind: 'toggle', label: 'Toggle' },
        ],
    },
    { label: 'People', kinds: [{ kind: 'user', label: 'Person' }] },
    {
        label: 'Other',
        kinds: [
            { kind: 'number', label: 'Number' },
            { kind: 'date', label: 'Date' },
            { kind: 'checklist', label: 'Checklist' },
            { kind: 'file', label: 'File' },
        ],
    },
    {
        label: 'Tables and totals',
        kinds: [
            { kind: 'table', label: 'Table' },
            { kind: 'computed', label: 'Calculated value' },
        ],
    },
]

export interface KindPickerProps {
    onPick: (kind: CustomKind) => void
    /** True for a kind that the host allows; absent offers every kind. */
    allows?: (kind: CustomKind) => boolean
    /** True for one picker of the screen, which the key then opens. */
    hasShortcut: boolean
    testID?: string
}

function KindSection({ group, onPick }: { group: KindGroup; onPick: KindPickerProps['onPick'] }) {
    const items = group.kinds.map(k => (
        <Menu.Item
            key={k.kind}
            label={k.label}
            onSelect={() => onPick(k.kind)}
            testID={`form-kind-${k.kind}`}
        />
    ))
    return <Menu.Section label={group.label}>{items}</Menu.Section>
}

function allowedGroups(allows: KindPickerProps['allows']): KindGroup[] {
    if (!allows) return GROUPS
    return GROUPS.map(g => ({ ...g, kinds: g.kinds.filter(k => allows(k.kind)) })).filter(
        g => g.kinds.length > 0
    )
}

interface TriggerProps {
    hasShortcut: boolean
    onPress: () => void
    testID: string
}

function Trigger({ hasShortcut, onPress, testID }: TriggerProps) {
    const finger = useFingerTarget()
    if (!hasShortcut) {
        return (
            <Button
                variant="outline"
                size="sm"
                className={finger}
                onPress={onPress}
                testID={testID}
            >
                <ButtonText>Add field</ButtonText>
            </Button>
        )
    }
    return (
        <ShortcutButton
            label="Add field"
            shortcut={{ keys: 'a', scope: 'compose' }}
            variant="outline"
            size="sm"
            className={finger}
            onPress={onPress}
            testID={testID}
        />
    )
}

export function KindPicker({
    onPick,
    allows,
    hasShortcut,
    testID = 'form-add-field',
}: KindPickerProps) {
    // Whether the menu is open: local UI state. The key and the button open the same menu.
    const [isOpen, setIsOpen] = useState(false)
    const anchor = useRef<ViewInstance>(null)
    const sections = allowedGroups(allows).map(g => (
        <KindSection key={g.label} group={g} onPick={onPick} />
    ))
    return (
        <View ref={anchor} className="self-start mt-2">
            <Trigger hasShortcut={hasShortcut} onPress={() => setIsOpen(true)} testID={testID} />
            <Menu
                presentation="auto"
                title="Add a field"
                anchor={anchor}
                isOpen={isOpen}
                onOpenChange={setIsOpen}
            >
                {sections}
            </Menu>
        </View>
    )
}
