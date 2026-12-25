import type { EventPage, EventRow } from '@ferrobase/client/auth/events'
import { FlashList } from '@shopify/flash-list'
import { useInfiniteQuery } from '@tanstack/react-query'
import {
    MoreButton,
    rowBox,
    timeText,
    usePerson,
} from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import {
    LoadFailure,
    LoadingOrFailure,
} from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    ListColumn,
    ListMessage,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import { deviceName } from '@tinycld/core/client/internal/components/settings/security/security-format'
import { eventFacts, eventName } from '@tinycld/core/client/internal/lib/audit/auth-event-text'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { useFocusEffect } from 'one'
import { useCallback } from 'react'
import { Text, View } from 'react-native'

const EVENTS_ON_PAGE = 50

/** The log of the server is not live, so the list loads again when the screen gets the focus, and with a button. */
function useAuthEvents() {
    const userId = useDb()?.userId
    const accountStep = useAccountStep()
    const query = useInfiniteQuery({
        queryKey: ['core', 'auth-events', userId],
        queryFn: ({ pageParam }) =>
            accountStep(auth =>
                auth.admin.events({
                    limit: EVENTS_ON_PAGE,
                    ...(pageParam !== null && { before: pageParam }),
                })
            ),
        initialPageParam: null as EventPage['next'],
        getNextPageParam: ({ next }) => next,
    })
    const { refetch } = query
    // A read that runs goes on: the first focus comes together with the first read
    const refresh = useCallback(() => void refetch({ cancelRefetch: false }), [refetch])
    useFocusEffect(refresh)
    return { ...query, refresh, events: query.data?.pages.flatMap(page => page.events) ?? [] }
}

/** Who signed in, and the changes of accounts. */
export function AuthEvents() {
    const list = useAuthEvents()
    const { events } = list
    const last = events.length - 1
    return (
        <View className="flex-1">
            <FlashList<EventRow>
                testID="auth-events"
                data={events}
                keyExtractor={({ id }) => String(id)}
                renderItem={({ item, index }) => (
                    <ListColumn>
                        <AuthEventRow event={item} isFirst={index === 0} isLast={index === last} />
                    </ListColumn>
                )}
                ListHeaderComponent={<Header list={list} />}
                ListEmptyComponent={<NoEvents list={list} />}
                ListFooterComponent={
                    <MoreButton
                        isVisible={list.hasNextPage}
                        isLoading={list.isFetchingNextPage}
                        label={`Load ${EVENTS_ON_PAGE} more`}
                        onPress={() => void list.fetchNextPage()}
                        testID="auth-events-more"
                    />
                }
                contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16 }}
                // Else the list scrolls when a message comes into the header, and hides it
                maintainVisibleContentPosition={{ disabled: true }}
            />
        </View>
    )
}

type AuthEventList = ReturnType<typeof useAuthEvents>

function Header({ list }: { list: AuthEventList }) {
    const { isSuperuser } = useCurrentRole()
    const touchTarget = useTouchTarget()
    const scope = isSuperuser
        ? 'You manage the server, so you see the events of each account.'
        : 'You see your own events, and those of the persons whose account you may change. The events of other owners and admins do not show.'
    return (
        <ListColumn>
            <View className="gap-3 pb-4">
                <Text className="text-sm text-muted-foreground">{scope}</Text>
                <Text className="text-sm text-muted-foreground">
                    The network address helps you to find a sign-in from an unknown place. It is not
                    complete, and it can be missing.
                </Text>
                <Button
                    variant="outline"
                    size="sm"
                    className={`self-start ${touchTarget}`}
                    onPress={list.refresh}
                    testID="auth-events-refresh"
                >
                    <ButtonText>{list.isRefetching ? 'Refreshing…' : 'Refresh'}</ButtonText>
                </Button>
                <LoadFailure
                    testID="auth-events-old"
                    text="Some events did not load."
                    isVisible={list.isError && list.events.length > 0}
                    onRetry={list.refresh}
                />
            </View>
        </ListColumn>
    )
}

function NoEvents({ list }: { list: AuthEventList }) {
    if (!list.isSuccess) {
        return (
            <LoadingOrFailure
                testID="auth-events-failure"
                text="The events did not load."
                isError={list.isError}
                onRetry={list.refresh}
            />
        )
    }
    return <ListMessage text="No events yet." />
}

interface AuthEventRowProps {
    event: EventRow
    isFirst: boolean
    isLast: boolean
}

function AuthEventRow({ event, isFirst, isLast }: AuthEventRowProps) {
    const device = event.userAgent === '' ? null : deviceName(event.userAgent)
    const address = event.ip === '' ? null : `Network ${event.ip}`
    const place = [device, address].filter(text => text !== null).join(' · ')
    return (
        <View testID="auth-event" className={`gap-0.5 px-4 py-3 ${rowBox(isFirst, isLast)}`}>
            <Text className="text-base text-foreground">{eventName(event.event)}</Text>
            <Subject id={event.user} />
            <Doer event={event} />
            <Line text={eventFacts(event)} />
            <Line text={place} />
            <Line text={timeText(event.at)} />
        </View>
    )
}

function Line({ text }: { text: string | null }) {
    if (!text) return null
    return <Text className="text-sm text-muted-foreground">{text}</Text>
}

/** An event of the server itself, such as a new key, is about no person. */
function Subject({ id }: { id: string | null }) {
    if (id === null) return null
    return <Person id={id} />
}

function Person({ id }: { id: string }) {
    const { name } = usePerson(id)
    return <Text className="text-sm text-foreground">{name}</Text>
}

/** In place of the id of a user, the server names itself, or the command line of the person who runs it. */
const NO_PERSONS: Readonly<Record<string, string>> = {
    system: 'By the server',
    cli: 'By the command line of the server',
}

function Doer({ event: { user, actor } }: { event: EventRow }) {
    if (actor === null || actor === user) return null
    const text = NO_PERSONS[actor]
    return text === undefined ? <DoneBy id={actor} /> : <Line text={text} />
}

function DoneBy({ id }: { id: string }) {
    const { name } = usePerson(id)
    return <Line text={`By ${name}`} />
}
