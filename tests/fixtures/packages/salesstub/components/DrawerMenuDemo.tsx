import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerContent,
    DrawerHeader,
} from '@tinycld/core/client/ui/drawer'
import { Menu } from '@tinycld/core/client/ui/menu'
import { useState } from 'react'
import { Text, View } from 'react-native'

const CHOICES = ['North', 'South', 'East']

/** A menu inside a drawer: on a phone the menu is a sheet, which must draw above the drawer that it opens from. */
export function DrawerMenuDemo() {
    const [isOpen, setIsOpen] = useState(false)
    const [chosen, setChosen] = useState('None')
    const items = CHOICES.map(label => (
        <Menu.Item
            key={label}
            label={label}
            isSelected={label === chosen}
            onSelect={() => setChosen(label)}
            testID={`salesstub-drawer-menu-${label.toLowerCase()}`}
        />
    ))
    const trigger = (
        <Button testID="salesstub-drawer-menu-trigger">
            <ButtonText>Choose region</ButtonText>
        </Button>
    )
    return (
        <View className="gap-2">
            <Button onPress={() => setIsOpen(true)} testID="salesstub-drawer-open">
                <ButtonText>Open drawer</ButtonText>
            </Button>
            <Drawer isOpen={isOpen} onClose={() => setIsOpen(false)} anchor="right">
                <DrawerBackdrop />
                <DrawerContent testID="salesstub-drawer">
                    <DrawerHeader>
                        <Text className="text-lg font-semibold text-foreground">Stub drawer</Text>
                    </DrawerHeader>
                    <DrawerBody>
                        <Text testID="salesstub-drawer-chosen" className="text-foreground">
                            {chosen}
                        </Text>
                        <Menu title="Region" testID="salesstub-drawer-menu" trigger={trigger}>
                            {items}
                        </Menu>
                    </DrawerBody>
                </DrawerContent>
            </Drawer>
        </View>
    )
}
