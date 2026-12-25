import { FlashList } from '@shopify/flash-list'
import { Avatar } from '@tinycld/core/client/components/Avatar'
import { ListColumn } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    roleLabel,
    StateBadge,
} from '@tinycld/core/client/internal/components/settings/members/MemberBadges'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronRight } from 'lucide-react-native'
import type { ReactElement, Ref } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

interface MemberListProps {
    members: Member[]
    onOpen: (member: Member) => void
    /** What is above the rows. It scrolls with them. */
    header: ReactElement
    /** In place of the rows, when there are none. */
    empty: ReactElement
    /** What is below the rows. */
    footer: ReactElement
    /** Gets the row `openedId`, while that row is on the screen. */
    openedRow: Ref<ViewInstance>
    openedId: string | undefined
}

/** Only the rows on the screen are in the page: an organization can have 1,000 members. */
export function MemberList(props: MemberListProps) {
    const { members, onOpen, header, empty, footer, openedRow, openedId } = props
    const last = members.length - 1
    return (
        <FlashList<Member>
            data={members}
            extraData={openedId}
            keyExtractor={({ id }) => id}
            renderItem={({ item, index }) => (
                <ListColumn>
                    <MemberRow
                        ref={item.id === openedId ? openedRow : undefined}
                        member={item}
                        isFirst={index === 0}
                        isLast={index === last}
                        onOpen={() => onOpen(item)}
                    />
                </ListColumn>
            )}
            ListHeaderComponent={<ListColumn>{header}</ListColumn>}
            ListEmptyComponent={empty}
            ListFooterComponent={footer}
            contentContainerStyle={{ padding: 16 }}
            // Else the list scrolls when a message comes into the header, and hides it
            maintainVisibleContentPosition={{ disabled: true }}
            // On a device, the first tap after a search would only close the keyboard
            keyboardShouldPersistTaps="handled"
        />
    )
}

interface MemberRowProps {
    ref: Ref<ViewInstance> | undefined
    member: Member
    isFirst: boolean
    isLast: boolean
    onOpen: () => void
}

function MemberRow({ ref, member, isFirst, isLast, onOpen }: MemberRowProps) {
    const mutedColor = useThemeColor('muted-foreground')
    const name = memberName(member)
    const top = isFirst ? 'rounded-t-xl border-t' : 'border-t'
    const bottom = isLast ? 'rounded-b-xl border-b' : ''
    return (
        <Pressable
            ref={ref}
            testID={`member-row-${member.email ?? member.id}`}
            accessibilityRole="button"
            onPress={onOpen}
            className={`min-h-16 flex-row items-center gap-3 border-x border-border bg-surface px-4 py-2 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring ${top} ${bottom}`}
        >
            <View aria-hidden>
                <Avatar
                    user={{ ...member, name }}
                    size={36}
                    palette="soft"
                    dimmed={member.state === 'disabled'}
                />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row items-center gap-1.5">
                    <Text className="shrink text-base text-foreground" numberOfLines={1}>
                        {name}
                    </Text>
                    <You isVisible={member.isSelf} />
                </View>
                <Email member={member} />
            </View>
            <View className="items-end gap-1">
                <Text className="text-sm text-muted-foreground">{roleLabel(member)}</Text>
                <StateBadge state={member.state} />
            </View>
            <ChevronRight size={16} color={mutedColor} />
        </Pressable>
    )
}

function You({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">(you)</Text>
}

/** With no name, the first line has the email. */
function Email({ member: { name, email } }: { member: Member }) {
    if (!name || !email) return null
    return (
        <Text className="text-sm text-muted-foreground" numberOfLines={1}>
            {email}
        </Text>
    )
}
