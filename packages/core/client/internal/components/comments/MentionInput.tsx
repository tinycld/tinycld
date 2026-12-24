import {
    PeopleList,
    personOptionId,
} from '@tinycld/core/client/internal/components/comments/PeopleList'
import type { MentionSuggestion } from '@tinycld/core/client/internal/lib/comments/mention-edit'
import { useMentionSearch } from '@tinycld/core/client/internal/lib/comments/use-mention-search'
import {
    onMentionKey,
    useMentionText,
} from '@tinycld/core/client/internal/lib/comments/use-mention-text'
import { useRowScroll } from '@tinycld/core/client/internal/lib/use-row-scroll'
import { invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useOverlayLayer } from '@tinycld/core/client/ui/overlay'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { useId, useRef, useState } from 'react'
import { Platform, type TextInputProps, View, type ViewInstance } from 'react-native'

export interface MentionInputProps {
    /** The body, with the tokens. The field shows the names. */
    value: string
    onChange: (body: string) => void
    /** ⌘Enter, or Enter with `submitOnEnter`. */
    onSubmit: () => void
    label: string
    placeholder?: string
    autoFocus?: boolean
    /** Enter sends, and Shift+Enter makes a new line. */
    submitOnEnter?: boolean
    /** The text is on its way to the server, and nobody can change it. */
    isLocked?: boolean
    /** The id of the text with the error. */
    errorId?: string
    onBlur?: () => void
}

type MentionText = ReturnType<typeof useMentionText>
type Search = ReturnType<typeof useMentionSearch>

/** A text with people in it: `@` and the first letters of a name open a list. */
export function MentionInput(props: MentionInputProps) {
    const text = useMentionText(props)
    // On a public page there is nobody to find
    return useDb() === null ? (
        <Field {...props} text={text} search={NO_SEARCH} />
    ) : (
        <SearchingField {...props} text={text} />
    )
}

const NO_SEARCH: Search = { candidates: [], message: null }

function SearchingField(props: MentionInputProps & { text: MentionText }) {
    const search = useMentionSearch(props.text.trigger?.query ?? '')
    return <Field {...props} search={search} />
}

/** The selected row. Another search starts at the first one again. */
function useSelectedRow(query: string | undefined, count: number) {
    const scroll = useRowScroll()
    const [choice, setChoice] = useState<{ query: string | undefined; index: number }>()
    const index = choice?.query === query ? (choice?.index ?? 0) : 0
    return {
        scroll,
        selected: Math.max(0, Math.min(index, count - 1)),
        point: (next: number) => setChoice({ query, index: next }),
        move(next: number) {
            setChoice({ query, index: next })
            scroll.showRow(next)
        },
    }
}

type FieldProps = MentionInputProps & { text: MentionText; search: Search }

function Field({ text, search, submitOnEnter = false, onSubmit, ...props }: FieldProps) {
    const { trigger, pick, closeList } = text
    const { message } = search
    const isOpen = trigger !== null && message !== null && !props.isLocked
    const candidates = isOpen ? search.candidates : []
    const { selected, point, move, scroll } = useSelectedRow(trigger?.query, candidates.length)
    const field = useRef<ViewInstance>(null)
    const list = useRef<ViewInstance>(null)
    useOverlayLayer({
        isOpen,
        nodes: () => [field.current, list.current].map(node => node as unknown as Node | null),
        onDismiss: closeList,
    })
    const pickPerson = (person: MentionSuggestion) => {
        if (trigger) pick(trigger, person)
    }
    const listId = useId()
    const current = candidates[selected]
    return (
        <View className="gap-1.5">
            <View ref={field}>
                <TextField
                    {...props}
                    text={text}
                    comboboxProps={comboboxProps(listId, current)}
                    onKeyPress={event =>
                        onMentionKey(event, {
                            candidates,
                            selected,
                            onSelect: move,
                            onPick: pickPerson,
                            onSubmit,
                            submitOnEnter,
                        })
                    }
                />
            </View>
            <OpenList isVisible={isOpen}>
                <PeopleList
                    ref={list}
                    listId={listId}
                    candidates={candidates}
                    message={message}
                    selected={selected}
                    onSelect={point}
                    onPick={pickPerson}
                    scroll={scroll}
                />
            </OpenList>
        </View>
    )
}

const OpenList = ({ isVisible, children }: { isVisible: boolean; children: React.ReactNode }) =>
    isVisible ? children : null

/**
 * The focus stays in the field, so a screen reader learns the selected person from these. Only while there is a list: a
 * field with more than one line is else a plain text field. React Native has no types for them.
 */
function comboboxProps(listId: string, current: MentionSuggestion | undefined) {
    if (Platform.OS !== 'web' || current === undefined) return null
    return {
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': true,
        'aria-controls': listId,
        'aria-activedescendant': personOptionId(listId, current),
    } as TextInputProps
}

interface TextFieldProps
    extends Pick<
        MentionInputProps,
        | 'label'
        | 'placeholder'
        | 'autoFocus'
        | 'isLocked'
        | 'errorId'
        | 'onBlur'
        | 'value'
        | 'onChange'
    > {
    text: MentionText
    comboboxProps: TextInputProps | null
    onKeyPress: TextInputProps['onKeyPress']
}

function TextField({
    text: { text, inputProps },
    comboboxProps: listProps,
    label,
    placeholder,
    autoFocus,
    isLocked = false,
    errorId,
    onBlur,
    onKeyPress,
}: TextFieldProps) {
    const placeholderColor = useThemeColor('field-placeholder')
    const isInvalid = errorId !== undefined
    const leave = () => {
        inputProps.onBlur()
        onBlur?.()
    }
    return (
        <PlainInput
            {...inputProps}
            {...listProps}
            {...invalidA11y(isInvalid, errorId)}
            multiline
            value={text}
            onBlur={leave}
            onKeyPress={onKeyPress}
            autoFocus={autoFocus}
            editable={!isLocked}
            accessibilityLabel={label}
            placeholder={placeholder}
            placeholderTextColor={placeholderColor}
            textAlignVertical="top"
            className={`max-h-40 rounded-lg border bg-background px-3 py-2.5 text-base web:focus:ring-2 web:focus:ring-ring ${isLocked ? 'text-muted-foreground' : 'text-foreground'} ${isInvalid ? 'border-danger' : 'border-border'}`}
            style={{ minHeight: 72 }}
        />
    )
}
