import { newId } from '@ferrobase/client'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ButtonGroup, TextInput, useForm, type z, zodResolver } from '@tinycld/core/client/ui/form'
import { useState } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'
import { SavedNote, teamSchema, useSalesStub } from './shared'

type Values = z.infer<typeof teamSchema>

const REGION_OPTIONS = [
    { value: 'north', label: 'North' },
    { value: 'south', label: 'South' },
    { value: 'east', label: 'East' },
    // A team with no region is in the blank group of a list in groups by region
    { value: '', label: 'No region' },
]

export function TeamForm() {
    const teams = useSalesStub().collection(schema.teams)
    const [saved, setSaved] = useState('')
    const form = useForm<Values>({
        resolver: zodResolver(teamSchema),
        mode: 'onChange',
        defaultValues: { name: '', region: 'north' },
    })
    const create = useMutation({
        mutationFn: function* ({ name, region }: Values) {
            yield teams.insert({ id: newId(), name, region: region === '' ? null : region })
        },
        onSuccess: (_data, values) => {
            setSaved(`Saved ${values.name}`)
            form.reset({ name: '', region: values.region })
        },
    })
    const submit = form.handleSubmit(values => create.mutate(values))
    const onCreate = () => void submit()
    return (
        <View className="gap-2">
            <Text className="text-base font-semibold text-foreground">New team</Text>
            <TextInput
                name="name"
                control={form.control}
                label="Team name"
                testID="salesstub-team-name"
            />
            <ButtonGroup
                name="region"
                control={form.control}
                label="Region"
                horizontal
                options={REGION_OPTIONS}
            />
            <Button onPress={onCreate} isDisabled={create.isPending} testID="salesstub-team-create">
                <ButtonText>Add team</ButtonText>
            </Button>
            <SavedNote text={saved} testID="salesstub-team-saved" />
        </View>
    )
}
