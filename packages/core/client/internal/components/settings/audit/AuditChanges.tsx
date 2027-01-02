import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { AboveKeyboard } from '@tinycld/core/client/internal/components/AboveKeyboard'
import {
    type AuditChoices,
    AuditFilters,
} from '@tinycld/core/client/internal/components/settings/audit/AuditFilters'
import { AuditRow } from '@tinycld/core/client/internal/components/settings/audit/AuditRow'
import { AuditTime } from '@tinycld/core/client/internal/components/settings/audit/AuditTime'
import { MoreButton } from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import {
    LoadFailure,
    LoadingOrFailure,
} from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    ListColumn,
    ListMessage,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import { searchTextOf } from '@tinycld/core/client/internal/lib/audit/audit-text'
import { useAuditFacets } from '@tinycld/core/client/internal/lib/audit/use-audit-facets'
import {
    type AuditCursor,
    type AuditEntry,
    type AuditLog,
    useAuditLog,
} from '@tinycld/core/client/internal/lib/audit/use-audit-log'
import { AUDIT_PAGE_SIZE } from '@tinycld/core/client/lib/audit-log-page'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useDebouncedValue } from '@tinycld/core/client/lib/use-debounced-value'
import { useNextPageWait } from '@tinycld/core/client/lib/use-next-page-wait'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type ComponentRef, type ReactElement, useRef, useState } from 'react'
import { View } from 'react-native'

const NO_CHOICES: AuditChoices = { verb: null, type: null, before: null }
const SEARCH_WAIT_MS = 250

/** The changes that persons and the server made, the newest first. */
export function AuditChanges() {
    const [typed, setTyped] = useState('')
    const [choices, setChoices] = useState(NO_CHOICES)
    const [tries, setTries] = useState(0)
    return (
        <FilteredLog
            // A live search that failed starts again only in a new component
            key={tries}
            typed={typed}
            onType={setTyped}
            choices={choices}
            onChoose={setChoices}
            onRetry={() => setTries(tries + 1)}
        />
    )
}

interface FilteredLogProps {
    typed: string
    onType: (typed: string) => void
    choices: AuditChoices
    onChoose: (next: AuditChoices) => void
    onRetry: () => void
}

function FilteredLog({ onRetry, ...filters }: FilteredLogProps) {
    const { typed, choices, onChoose } = filters
    const search = searchTextOf(useDebouncedValue(typed, SEARCH_WAIT_MS))
    const log = useAuditLog({ ...choices, search })
    const facets = useAuditFacets({
        verbs: valuesOf([choices.verb, ...log.entries.map(({ verb }) => verb)]),
        types: valuesOf([choices.type, ...log.entries.map(entry => entry.resource_type)]),
    })
    const retry = () => {
        log.reload()
        onRetry()
    }
    return (
        <Entries
            log={log}
            labelOfType={facets.labelOfType}
            header={
                <View>
                    <AuditTime />
                    <AuditFilters {...filters} {...facets} />
                </View>
            }
            isFiltered={search !== null || Object.values(choices).some(value => value !== null)}
            onRetry={retry}
            onShowBefore={before => onChoose({ ...choices, before })}
        />
    )
}

const valuesOf = (values: (string | null)[]) => values.filter(value => value !== null)

interface EntriesProps {
    log: AuditLog
    /** What is above the rows. It scrolls with them. */
    header: ReactElement
    isFiltered: boolean
    labelOfType: (type: string) => string
    onRetry: () => void
    onShowBefore: (cursor: AuditCursor) => void
}

function Entries({ log, header, isFiltered, labelOfType, ...on }: EntriesProps) {
    const { onRetry, onShowBefore } = on
    const { entries } = log
    const box = useRef<ComponentRef<typeof View>>(null)
    const list = useRef<FlashListRef<AuditEntry>>(null)
    // Here and not in the row: the list gives the row of one entry to another one while it scrolls
    const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set())
    const toggle = (id: string) => {
        const next = new Set(openIds)
        if (!next.delete(id)) next.add(id)
        setOpenIds(next)
    }
    const showNew = () => {
        log.showNew()
        list.current?.scrollToOffset({ offset: 0 })
        // The button goes away, and a browser would then start again at the top of the page
        if (box.current) moveFocus(box.current)
    }
    const last = entries.length - 1
    return (
        <View
            ref={box}
            // Android makes no view for a plain box, and the cursor needs one
            collapsable={false}
            role="group"
            aria-label="Changes"
            tabIndex={-1}
            className="flex-1 web:outline-none"
        >
            <AboveKeyboard>
                <FlashList<AuditEntry>
                    ref={list}
                    testID="audit-list"
                    data={entries}
                    extraData={openIds}
                    keyExtractor={({ id }) => id}
                    renderItem={({ item, index }) => (
                        <ListColumn>
                            <AuditRow
                                entry={item}
                                typeName={labelOfType(item.resource_type)}
                                isOpen={openIds.has(item.id)}
                                isFirst={index === 0}
                                isLast={index === last}
                                onToggle={() => toggle(item.id)}
                            />
                        </ListColumn>
                    )}
                    ListHeaderComponent={<ListColumn>{header}</ListColumn>}
                    ListEmptyComponent={
                        <NoEntries log={log} isFiltered={isFiltered} onRetry={onRetry} />
                    }
                    ListFooterComponent={<ListEnd log={log} onShowBefore={onShowBefore} />}
                    // The place below is for the notice of new changes, which must not cover the last row
                    contentContainerStyle={{
                        paddingHorizontal: 16,
                        paddingTop: 4,
                        paddingBottom: 80,
                    }}
                    // Else the list scrolls when a message comes into the header, and hides it
                    maintainVisibleContentPosition={{ disabled: true }}
                    // On a device, the first tap after a search would only close the keyboard
                    keyboardShouldPersistTaps="handled"
                />
            </AboveKeyboard>
            <NewChanges isVisible={log.hasNew} onShow={showNew} />
        </View>
    )
}

type NoEntriesProps = Pick<EntriesProps, 'log' | 'isFiltered' | 'onRetry'>

function NoEntries({ log, isFiltered, onRetry }: NoEntriesProps) {
    if (log.isError || !log.isReady) {
        return (
            <LoadingOrFailure
                testID="audit-failure"
                text={
                    log.isTooWide
                        ? 'Too many changes have this word. Use a longer word or an earlier day.'
                        : 'The changes did not load.'
                }
                isError={log.isError}
                onRetry={onRetry}
            />
        )
    }
    return <ListMessage text={isFiltered ? 'No changes match.' : 'No changes yet.'} />
}

interface ListEndProps {
    log: AuditLog
    onShowBefore: (cursor: AuditCursor) => void
}

function ListEnd({ log, onShowBefore }: ListEndProps) {
    const waitText = useNextPageWait(log.isLoadingMore)
    const oldest = log.entries.at(-1)
    if (oldest === undefined) return null
    if (log.isNextFailed) {
        return (
            <LoadFailure
                testID="audit-more-failure"
                // Also the end of what the server reads, where no new try helps
                text="More changes did not load. If this happens again, select an earlier day."
                isVisible
                onRetry={log.loadMore}
            />
        )
    }
    if (log.isFull) {
        return (
            <ListColumn>
                <ListMessage text={`The list shows ${log.entries.length} changes at most.`} />
                <MoreButton
                    isVisible
                    label="Show older changes"
                    onPress={() => onShowBefore({ created: oldest.created, id: oldest.id })}
                    testID="audit-show-older"
                />
            </ListColumn>
        )
    }
    // The button stays while the page waits: a browser takes the focus with a button that goes
    const waiting = waitText === null ? null : <ListMessage text={waitText} />
    return (
        <ListColumn>
            {waiting}
            <MoreButton
                isVisible={log.hasMore}
                isLoading={log.isLoadingMore}
                label={`Load ${AUDIT_PAGE_SIZE} more`}
                onPress={log.loadMore}
                testID="audit-load-more"
            />
        </ListColumn>
    )
}

interface NewChangesProps {
    isVisible: boolean
    onShow: () => void
}

/**
 * Above the list and not in it, so that no row moves when it comes. The region is there before the button, because a
 * screen reader can miss one that comes with its text.
 */
function NewChanges(props: NewChangesProps) {
    return (
        <View
            testID="audit-news"
            accessibilityLiveRegion="polite"
            pointerEvents="box-none"
            className="absolute inset-x-0 bottom-4 items-center"
        >
            <ShowNew {...props} />
        </View>
    )
}

function ShowNew({ isVisible, onShow }: NewChangesProps) {
    if (!isVisible) return null
    return (
        <Button className="min-h-11 shadow-lg" onPress={onShow} testID="audit-show-new">
            <ButtonText>Show new changes</ButtonText>
        </Button>
    )
}
