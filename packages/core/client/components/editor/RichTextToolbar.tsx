import {
    ResponsiveToolbar,
    type ToolbarItem,
} from '@tinycld/core/client/components/ResponsiveToolbar'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { pressedA11y } from '@tinycld/core/client/lib/a11y-state'
import type { EditorCommands, EditorToolbarState } from '@tinycld/core/client/lib/editor/types'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import {
    Bold,
    Italic,
    Link2,
    List,
    ListOrdered,
    type LucideIcon,
    Quote,
    Underline,
} from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Platform, Pressable, View } from 'react-native'

export interface RichTextToolbarProps {
    commands: EditorCommands
    toolbarState: EditorToolbarState
    /** Before the format buttons. */
    leadingItems?: ToolbarItem[]
    /** After the format buttons and a separator. */
    trailingItems?: ToolbarItem[]
    /** At the right edge. */
    rightItems?: ToolbarItem[]
    /** For the view around the toolbar. */
    className?: string
}

const NO_ITEMS: ToolbarItem[] = []

/** The start that the dialog gives. On its own it is no address. */
const EMPTY_LINK = 'https://'

/** One button. In the More menu it is a row with the same label. */
function formatItem(
    icon: LucideIcon,
    label: string,
    isActive: boolean,
    onPress: () => void
): ToolbarItem {
    return {
        type: 'custom',
        key: label,
        element: <FormatButton icon={icon} label={label} isActive={isActive} onPress={onPress} />,
        overflow: { label, icon, onPress },
    }
}

/**
 * The buttons that format the text of `useRichEditor`. Those that do not fit go into the More menu. The Link button, and
 * ⌘K in the editor, open a dialog: a value sets the link, and an empty value removes it.
 */
export function RichTextToolbar({
    commands,
    toolbarState,
    leadingItems = NO_ITEMS,
    trailingItems = NO_ITEMS,
    rightItems,
    className,
}: RichTextToolbarProps) {
    const [isLinkOpen, setIsLinkOpen] = useState(false)
    const openLink = useCallback(() => setIsLinkOpen(true), [])
    const closeLink = () => setIsLinkOpen(false)
    useEffect(() => commands.subscribeLinkShortcut?.(openLink), [commands, openLink])

    const linkAtStart = toolbarState.currentLink ?? EMPTY_LINK
    const applyLink = (value: string) => {
        closeLink()
        // A selection that is only in part a link would get the link all over, or lose it
        if (value === linkAtStart) return
        if (value && value !== EMPTY_LINK) commands.setLink(value)
        else commands.removeLink()
    }

    const items = useMemo<ToolbarItem[]>(() => {
        const is = toolbarState
        const trailing: ToolbarItem[] =
            trailingItems.length > 0 ? [{ type: 'separator' }, ...trailingItems] : []
        return [
            ...leadingItems,
            formatItem(Bold, 'Bold', is.isBoldActive, commands.toggleBold),
            formatItem(Italic, 'Italic', is.isItalicActive, commands.toggleItalic),
            formatItem(Underline, 'Underline', is.isUnderlineActive, commands.toggleUnderline),
            { type: 'separator' },
            formatItem(List, 'Bullet list', is.isBulletListActive, commands.toggleBulletList),
            formatItem(
                ListOrdered,
                'Numbered list',
                is.isOrderedListActive,
                commands.toggleOrderedList
            ),
            { type: 'separator' },
            formatItem(Quote, 'Blockquote', is.isBlockquoteActive, commands.toggleBlockquote),
            formatItem(Link2, 'Link', is.isLinkActive, openLink),
            ...trailing,
        ]
    }, [leadingItems, trailingItems, commands, toolbarState, openLink])

    return (
        <View className={className}>
            <ResponsiveToolbar items={items} rightItems={rightItems} />
            <PromptDialog
                isOpen={isLinkOpen}
                onClose={closeLink}
                onSubmit={applyLink}
                title="Link"
                placeholder={EMPTY_LINK}
                defaultValue={linkAtStart}
                confirmLabel="Apply"
                required={false}
                requiresServer={false}
            />
        </View>
    )
}

// On web the press of a button takes the focus from the editor, and the format would then have no selection
const FOCUS_GUARD =
    Platform.OS === 'web'
        ? { onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() }
        : {}

interface FormatButtonProps {
    icon: LucideIcon
    label: string
    isActive: boolean
    onPress: () => void
}

function FormatButton({ icon: Icon, label, isActive, onPress }: FormatButtonProps) {
    const iconColor = useThemeColor('muted-foreground')
    const activeColor = useThemeColor('primary')
    const touchTarget = useTouchTarget()
    return (
        <Pressable
            className={`items-center justify-center rounded-md p-1.5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring ${touchTarget} ${isActive ? 'bg-primary/10' : ''}`}
            // Not the event: a command takes no argument
            onPress={() => onPress()}
            accessibilityRole="button"
            accessibilityLabel={label}
            {...pressedA11y(isActive)}
            {...FOCUS_GUARD}
        >
            <Icon size={16} color={isActive ? activeColor : iconColor} />
        </Pressable>
    )
}
