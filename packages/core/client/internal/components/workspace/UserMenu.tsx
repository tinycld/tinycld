import { canSwitchInPlace, switchUrlFor } from '@tinycld/core/client/internal/lib/server-handoff'
import { useSavedServers } from '@tinycld/core/client/internal/lib/use-saved-servers'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import type { SavedServer } from '@tinycld/core/client/lib/servers'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Menu } from '@tinycld/core/client/ui/menu'
import { LogOut, Server, Settings, Trash2, User } from 'lucide-react-native'
import { router } from 'one'
import { useState } from 'react'
import { Pressable, Text } from 'react-native'

/** The menu at the bottom of the rail. A tablet has the rail, so there it is the only way to another server. */
export function UserMenu() {
    const iconColor = useThemeColor('rail-active-text')
    const { user, logout } = useAuth()
    const switcher = useServerSwitcher()

    return (
        <>
            <Menu
                trigger={
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="User menu"
                        className="size-8 items-center justify-center rounded-full bg-rail-active-text/15"
                    >
                        <User size={20} color={iconColor} />
                    </Pressable>
                }
                placement="top-start"
                title={user.name}
            >
                <Menu.Custom className="px-3 py-2">
                    <Text className="text-base font-bold text-foreground">{user.name}</Text>
                    <Text className="text-xs text-muted-foreground">{user.email}</Text>
                </Menu.Custom>
                <Menu.Separator />
                <Menu.Item
                    label="Settings"
                    icon={Settings}
                    onSelect={() => router.push(appHref('settings'))}
                />
                <ServersSection switcher={switcher} />
                <Menu.Separator />
                <Menu.Item label="Sign out" icon={LogOut} onSelect={logout} />
            </Menu>
            <RemoveServerConfirm switcher={switcher} />
        </>
    )
}

/** Above the menu, because a chosen row closes the menu and the question about the removal comes after that. */
function useServerSwitcher() {
    const { servers, activeOrigin, switchTo, remove } = useSavedServers()
    const [toRemove, setToRemove] = useState<SavedServer | null>(null)
    const cancelRemoval = () => setToRemove(null)
    const removal = useMutation({ mutationFn: remove, onSettled: cancelRemoval })
    return {
        servers,
        activeOrigin,
        switchTo,
        toRemove,
        requestRemoval: setToRemove,
        cancelRemoval,
        confirmRemoval: () => {
            if (toRemove !== null) removal.mutate(toRemove.origin)
        },
        isRemoving: removal.isPending,
    }
}

type ServerSwitcher = ReturnType<typeof useServerSwitcher>

function ServersSection({ switcher }: { switcher: ServerSwitcher }) {
    const { servers, activeOrigin, switchTo, requestRemoval } = switcher
    if (servers.length < 2) return null

    // On web a row opens another page, so it is a link that a new tab can open too
    const hrefOf = (origin: string) =>
        canSwitchInPlace() ? undefined : switchUrlFor(origin, activeOrigin)
    const rows = servers.map(({ origin, label }) => (
        <Menu.Item
            key={origin}
            label={label}
            icon={Server}
            isSelected={origin === activeOrigin}
            href={hrefOf(origin)}
            onSelect={() => switchTo(origin)}
        />
    ))
    const removeRows = servers
        .filter(({ origin }) => origin !== activeOrigin)
        .map(server => (
            <Menu.Item
                key={server.origin}
                label={server.label}
                icon={Server}
                isDestructive
                onSelect={() => requestRemoval(server)}
            />
        ))
    return (
        <>
            <Menu.Separator />
            <Menu.Section label="Servers">
                {rows}
                <Menu.Sub label="Remove server" icon={Trash2}>
                    {removeRows}
                </Menu.Sub>
            </Menu.Section>
        </>
    )
}

// Native keeps a session for each server, and a removal ends it. A web page only forgets the address.
function removalMessage(server: SavedServer | null): string {
    if (server === null) return ''
    const effect = canSwitchInPlace()
        ? `This signs you out of ${server.label} on this device and removes it from your list.`
        : `This removes ${server.label} from your list in this browser.`
    return `${effect} Your account on that server is not changed.`
}

function RemoveServerConfirm({ switcher }: { switcher: ServerSwitcher }) {
    return (
        <ConfirmDialog
            isOpen={switcher.toRemove !== null}
            onClose={switcher.cancelRemoval}
            onConfirm={switcher.confirmRemoval}
            title="Remove server?"
            message={removalMessage(switcher.toRemove)}
            confirmLabel="Remove"
            isDestructive
            isSubmitting={switcher.isRemoving}
            requiresServer={false}
        />
    )
}
