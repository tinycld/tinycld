import { newId } from '@ferrobase/client'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import {
    NumberInput,
    SelectInput,
    TextInput,
    useForm,
    type z,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { useState } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'
import { returnSchema, SavedNote, useSalesStub, useTeamOptions } from './shared'

type Values = z.infer<typeof returnSchema>

export function ReturnForm() {
    const { user } = useAuth()
    const returns = useSalesStub().collection(schema.returns)
    const [saved, setSaved] = useState('')
    const teamOptions = useTeamOptions()
    const form = useForm<Values>({
        resolver: zodResolver(returnSchema),
        mode: 'onChange',
        defaultValues: { team: '', customer: '', amount: 0, day: '' },
    })
    const create = useMutation({
        mutationFn: function* (values: Values) {
            yield returns.insert({ ...values, id: newId(), owner: user.id, currency: 'USD' })
        },
        onSuccess: (_data, values) => {
            setSaved(`Saved ${values.customer}`)
            form.reset({ ...values, customer: '', amount: 0 })
        },
    })
    const submit = form.handleSubmit(values => create.mutate(values))
    const onCreate = () => void submit()
    return (
        <View className="gap-2">
            <Text className="text-base font-semibold text-foreground">New return</Text>
            <SelectInput
                name="team"
                control={form.control}
                label="Team"
                options={teamOptions}
                testID="salesstub-return-team"
            />
            <TextInput
                name="customer"
                control={form.control}
                label="Customer"
                testID="salesstub-return-customer"
            />
            <NumberInput
                name="amount"
                control={form.control}
                label="Amount (cents)"
                testID="salesstub-return-amount"
            />
            <TextInput
                name="day"
                control={form.control}
                label="Day"
                placeholder="YYYY-MM-DD"
                testID="salesstub-return-day"
            />
            <Button
                onPress={onCreate}
                isDisabled={create.isPending}
                testID="salesstub-return-create"
            >
                <ButtonText>Add return</ButtonText>
            </Button>
            <SavedNote text={saved} testID="salesstub-return-saved" />
        </View>
    )
}
