import { FlashList, type FlashListRef } from '@shopify/flash-list'
import {
    type AuditChoices,
    AuditFilters,
} from '@tinycld/core/client/internal/components/settings/audit/AuditFilters'
import { AuditRow } from '@tinycld/core/client/internal/components/settings/audit/AuditRow'
import { MoreButton } from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    ListColumn,
    ListMessage,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import { searchTextOf } from '@tinycld/core/client/internal/lib/audit/audit-text'
import { useAuditFacets } from '@tinycld/core/client/internal/lib/audit/use-audit-facets'
import {
    type AuditEntry,
    type AuditLog,
    useAuditLog,
} from '@tinycld/core/client/internal/lib/audit/use-audit-log'
import { AUDIT_PAGE_SIZE } from '@tinycld/core/client/lib/audit-log-page'
import { useDebouncedValue } from '@tinycld/core/client/lib/use-debounced-value'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type ReactElement, useRef, useState } from 'react'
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
            header={<AuditFilters {...filters} {...facets} />}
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
    onRetry: () => void
    onShowBefore: (time: number) => void
}

function Entries({ log, header, isFiltered, onRetry, onShowBefore }: EntriesProps) {
    const { entries } = log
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
    }
    const last = entries.length - 1
    return (
        <View className="flex-1">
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
                contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 80 }}
                // Else the list scrolls when a message comes into the header, and hides it
                maintainVisibleContentPosition={{ disabled: true }}
                // On a device, the first tap after a search would only close the keyboard
                keyboardShouldPersistTaps="handled"
            />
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
                text="The changes did not load."
                isError={log.isError}
                onRetry={onRetry}
            />
        )
    }
    return <ListMessage text={isFiltered ? 'No changes match.' : 'No changes yet.'} />
}

interface ListEndProps {
    log: AuditLog
    onShowBefore: (time: number) => void
}

function ListEnd({ log, onShowBefore }: ListEndProps) {
    const oldest = log.entries.at(-1)
    if (oldest === undefined) return null
    if (log.isFull) {
        return (
            <ListColumn>
                <ListMessage text={`The list shows ${log.entries.length} changes at most.`} />
                <MoreButton
                    isVisible
                    label="Show older changes"
                    // One more, because another entry can have the same time
                    onPress={() => onShowBefore(oldest.created + 1)}
                    testID="audit-show-older"
                />
            </ListColumn>
        )
    }
    return (
        <MoreButton
            isVisible={log.hasMore}
            isLoading={log.isLoadingMore}
            label={`Load ${AUDIT_PAGE_SIZE} more`}
            onPress={log.loadMore}
            testID="audit-load-more"
        />
    )
}

/** Above the list and not in it, so that no row moves when it comes. */
function NewChanges({ isVisible, onShow }: { isVisible: boolean; onShow: () => void }) {
    if (!isVisible) return null
    return (
        <View
            accessibilityLiveRegion="polite"
            pointerEvents="box-none"
            className="absolute inset-x-0 bottom-4 items-center"
        >
            <Button className="min-h-11 shadow-lg" onPress={onShow} testID="audit-show-new">
                <ButtonText>Show new changes</ButtonText>
            </Button>
        </View>
    )
}
