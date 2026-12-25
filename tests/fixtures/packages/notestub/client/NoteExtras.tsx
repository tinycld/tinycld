// What stands around an editor: a reply box, a toolbar of the page, reactions and the avatars of people.
import { AvatarStack } from '@tinycld/core/client/components/AvatarStack'
import { LazyEditor } from '@tinycld/core/client/components/editor/LazyEditor'
import { PresenceAvatars } from '@tinycld/core/client/components/PresenceAvatars'
import {
    ResponsiveToolbar,
    type ToolbarItem,
} from '@tinycld/core/client/components/ResponsiveToolbar'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useDraft, useDraftStore } from '@tinycld/core/client/lib/editor/warm'
import { Menu } from '@tinycld/core/client/ui/menu'
import { ReactionBar } from '@tinycld/core/client/ui/reactions'
import { groupReactions, type ReactionRow } from '@tinycld/core/shared/lib/reactions/group'
import { Copy, FolderInput, Pin, Printer, Share2, Star } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'

export function NoteReply({ note }: { note: string }) {
    const surfaceId = `notestub:note-reply:${note}`
    const drafts = useDraftStore()
    const draft = useDraft(surfaceId)
    return (
        <View testID="note-second">
            <LazyEditor
                testID="note-second-read"
                surfaceId={surfaceId}
                value={draft ?? ''}
                contentFormat="markdown"
                canEdit
                onCommit={() => undefined}
                onRelease={text => drafts?.stash(surfaceId, text)}
                accessibilityLabel="Reply"
                editorOptions={{ placeholder: 'Write a reply' }}
                readView={<Text className="text-foreground">{draft ?? 'Write a reply'}</Text>}
                renderEditor={({ EditorComponent }) => <EditorComponent />}
            />
        </View>
    )
}

/** A toolbar with a title, and with rows of its own in the menu. */
export function NoteActions() {
    const [action, setAction] = useState('Nothing')
    const button = (label: string, icon: typeof Pin): ToolbarItem => ({
        type: 'button',
        key: label,
        label,
        icon,
        onPress: () => setAction(label),
    })
    const items: ToolbarItem[] = [
        {
            type: 'custom',
            key: 'title',
            minWidth: 80,
            element: (
                <Text numberOfLines={1} className="text-foreground">
                    All that you can do with this note
                </Text>
            ),
        },
        button('Pin', Pin),
        button('Copy', Copy),
        button('Print', Printer),
        button('Share', Share2),
        button('Star', Star),
        button('Move', FolderInput),
        {
            type: 'custom',
            key: 'export',
            element: (
                <Text
                    accessibilityRole="button"
                    className="px-2 text-link"
                    onPress={() => setAction('Export')}
                >
                    Export
                </Text>
            ),
            overflow: {
                rows: (
                    <>
                        <Menu.Item
                            label="Download PDF"
                            onSelect={() => setAction('Download PDF')}
                        />
                        <Menu.Item
                            label="Download CSV"
                            onSelect={() => setAction('Download CSV')}
                        />
                    </>
                ),
            },
        },
    ]
    return (
        <View testID="note-actions">
            <ResponsiveToolbar
                items={items}
                moreMenu={<Menu.Item label="Archive" onSelect={() => setAction('Archive')} />}
                moreLabel="Note actions"
            />
            <Text testID="note-action" className="text-muted-foreground">
                {action}
            </Text>
        </View>
    )
}

const KIM = 'kim'

/** The reactions stay on the page: the parts under test are those of core. */
export function NoteReactions() {
    const { user } = useAuth()
    const [rows, setRows] = useState<ReactionRow[]>([{ id: KIM, user: KIM, emoji: '👍' }])
    const groups = groupReactions(rows, user.id, () => 'note').get('note') ?? []
    const toggle = (emoji: string) => {
        const id = `${user.id}:${emoji}`
        setRows(now =>
            now.some(row => row.id === id)
                ? now.filter(row => row.id !== id)
                : [...now, { id, user: user.id, emoji }]
        )
    }
    return (
        <ReactionBar
            groups={groups}
            targetId="note"
            canReact
            onToggle={toggle}
            currentUserId={user.id}
            nameFor={id => (id === KIM ? 'Kim' : user.name)}
        />
    )
}

const NAMES = ['Ada Byron', 'Ben Cole', 'Cy Dean', 'Di Ember', 'Ed Fox', 'Flo Gray']

/** A room with these people, as a server would tell of them. */
function roomOf(names: string[]): Awareness {
    const room = new Awareness(new Y.Doc())
    for (const name of names) {
        const other = new Awareness(new Y.Doc())
        other.setLocalState({ user: { id: name, name } })
        applyAwarenessUpdate(room, encodeAwarenessUpdate(other, [other.clientID]), 'notestub')
        other.destroy()
    }
    return room
}

const PEOPLE = NAMES.map(name => ({ key: name, user: { id: name, name } }))

export function NotePeople() {
    const [room] = useState(() => roomOf(NAMES))
    return (
        <View className="flex-row gap-4">
            <AvatarStack testID="note-people" items={PEOPLE} />
            <View testID="note-room">
                <PresenceAvatars awareness={room} />
            </View>
            <View testID="note-nobody">
                <AvatarStack items={[]} />
                <PresenceAvatars awareness={null} />
            </View>
        </View>
    )
}
