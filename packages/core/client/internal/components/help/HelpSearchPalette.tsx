import { noMatch, SEARCHING } from '@tinycld/core/client/internal/components/help/help-texts'
import { useHelpPalette } from '@tinycld/core/client/internal/components/help/use-help-palette'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useHelpSearchShortcut } from '@tinycld/core/client/internal/lib/help/use-help-search-shortcut'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/drawer/use-close-on-navigate'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { Search, X } from 'lucide-react-native'
import { useId } from 'react'
import {
    type LayoutChangeEvent,
    Platform,
    Pressable,
    ScrollView,
    Text,
    type TextInputProps,
    View,
} from 'react-native'

type Palette = ReturnType<typeof useHelpPalette>

/** The search of the help, with its shortcut. The frame of the app mounts it one time. */
export function HelpSearchPalette() {
    useHelpSearchShortcut()
    const isOpen = useHelpSearchStore(state => state.isOpen)
    const close = useHelpSearchStore(state => state.close)
    useCloseOnNavigate(isOpen, close)
    return (
        <Dialog
            isOpen={isOpen}
            onClose={close}
            title="Search help"
            header={null}
            size="xl"
            presentation="dialog"
            placement="top"
            testID="help-search"
        >
            <PaletteContent />
        </Dialog>
    )
}

function PaletteContent() {
    const palette = useHelpPalette()
    const listId = useId()
    return (
        <>
            <Field palette={palette} listId={listId} />
            <Results palette={palette} listId={listId} />
            <KeyHints />
        </>
    )
}

const optionId = (listId: string, topic: HelpTopic) => `${listId}-${topic.id}`

interface PartProps {
    palette: Palette
    listId: string
}

function Field({ palette, listId }: PartProps) {
    const iconColor = useThemeColor('muted-foreground')
    const placeholderColor = useThemeColor('field-placeholder')
    const padding = useCoarsePointer() ? 'p-3.5' : 'p-2'
    const { topics, selected } = palette
    const current = topics[selected]
    // The focus stays in the field, so a screen reader learns the selected row from these. React Native has no types for them.
    const webProps =
        Platform.OS === 'web'
            ? ({
                  role: 'combobox',
                  'aria-autocomplete': 'list',
                  'aria-expanded': topics.length > 0,
                  'aria-controls': listId,
                  'aria-activedescendant': current && optionId(listId, current),
              } as TextInputProps)
            : null
    return (
        <View className="flex-row items-center gap-3 border-b border-border py-1.5 pl-4 pr-1.5">
            <Search size={18} color={iconColor} />
            <PlainInput
                {...webProps}
                autoFocus
                value={palette.query}
                onChangeText={palette.setQuery}
                onKeyPress={palette.onKeyPress}
                onSubmitEditing={palette.pickSelected}
                // The first is for native, the second for React Native Web
                submitBehavior="submit"
                blurOnSubmit={false}
                accessibilityLabel="Search help"
                placeholder="Search help topics…"
                placeholderTextColor={placeholderColor}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                className="min-w-0 flex-1 text-base text-foreground"
            />
            <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={palette.close}
                className={`rounded-md ${padding} hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
            >
                <X size={16} color={iconColor} />
            </Pressable>
        </View>
    )
}

// React Native has no type for this role
const LIST_ROLE = Platform.OS === 'web' ? ({ role: 'listbox' } as object) : null

function Results({ palette, listId }: PartProps) {
    const { topics, query, isLoading, selected, list } = palette
    const rows = topics.map((topic, index) => (
        <ResultRow
            key={topic.id}
            id={optionId(listId, topic)}
            topic={topic}
            query={query}
            isSelected={index === selected}
            onPress={() => palette.pick(topic)}
            onPointerMove={() => palette.setSelectedIndex(index)}
            onLayout={list.onRowLayout}
        />
    ))
    return (
        <>
            <NoResult
                isVisible={topics.length === 0}
                text={isLoading ? SEARCHING : noMatch(query)}
            />
            <ScrollView
                {...LIST_ROLE}
                id={listId}
                aria-label="Topics"
                ref={list.scrollView}
                onScroll={list.onScroll}
                scrollEventThrottle={16}
                onLayout={list.onListLayout}
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets
                className="shrink grow-0"
            >
                {rows}
            </ScrollView>
        </>
    )
}

function NoResult({ isVisible, text }: { isVisible: boolean; text: string }) {
    if (!isVisible) return null
    return (
        <View aria-live="polite" className="px-4">
            <ListMessage text={text} />
        </View>
    )
}

interface ResultRowProps {
    id: string
    topic: HelpTopic
    query: string
    isSelected: boolean
    onPress: () => void
    /** Not `onHoverIn`: a pointer that rests gets that event too, when a row appears or scrolls below it. */
    onPointerMove: () => void
    onLayout: (event: LayoutChangeEvent) => void
}

function ResultRow({ id, topic, query, isSelected, ...events }: ResultRowProps) {
    // On web the keys move the selection and not the focus, so Tab goes past the rows
    const roleProps =
        Platform.OS === 'web'
            ? ({ role: 'option', 'aria-selected': isSelected, tabIndex: -1 } as const)
            : ({ accessibilityRole: 'button' } as const)
    return (
        <Pressable
            {...roleProps}
            {...events}
            id={id}
            className={`px-4 py-3 web:outline-none ${isSelected ? 'bg-foreground/10' : ''}`}
        >
            <RowTitle title={topic.title} query={query.trim()} />
            <Text numberOfLines={1} className="mt-0.5 text-sm text-muted-foreground">
                {topic.summary}
            </Text>
        </Pressable>
    )
}

/** The found part of the title is italic. A topic that its text alone has found shows a plain title. */
function RowTitle({ title, query }: { title: string; query: string }) {
    const start = query === '' ? -1 : title.toLowerCase().indexOf(query.toLowerCase())
    const end = start + query.length
    const [before, found, after] =
        start < 0
            ? [title, '', '']
            : [title.slice(0, start), title.slice(start, end), title.slice(end)]
    return (
        <Text numberOfLines={1} className="text-base font-medium text-foreground">
            {before}
            <Text className="italic">{found}</Text>
            {after}
        </Text>
    )
}

/** Only with a mouse: a phone has no such keys. */
function KeyHints() {
    if (useCoarsePointer()) return null
    return (
        <View aria-hidden className="flex-row gap-4 border-t border-border px-4 py-2">
            <Text className="text-xs text-muted-foreground">↑↓ Navigate</Text>
            <Text className="text-xs text-muted-foreground">↵ Open</Text>
            <Text className="text-xs text-muted-foreground">Esc Close</Text>
        </View>
    )
}
