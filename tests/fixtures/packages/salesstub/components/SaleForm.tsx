import { newId } from '@ferrobase/client'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import {
    ButtonGroup,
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
import { SavedNote, saleSchema, useSalesStub, useTeamOptions } from './shared'

type Values = z.infer<typeof saleSchema>

const STATUS_OPTIONS = [
    { value: 'open', label: 'Open' },
    { value: 'paid', label: 'Paid' },
]

export function SaleForm() {
    const { user } = useAuth()
    const sales = useSalesStub().collection(schema.sales)
    const [saved, setSaved] = useState('')
    const teamOptions = useTeamOptions()
    const form = useForm<Values>({
        resolver: zodResolver(saleSchema),
        mode: 'onChange',
        defaultValues: {
            team: '',
            customer: '',
            amount: 0,
            cost: 0,
            quantity: 0,
            day: '',
            status: 'open',
        },
    })
    const create = useMutation({
        mutationFn: function* (values: Values) {
            yield sales.insert({
                ...values,
                id: newId(),
                owner: user.id,
                currency: 'USD',
                booked_on: values.day,
                created: 0,
            })
        },
        onSuccess: (_data, values) => {
            setSaved(`Saved ${values.customer}`)
            form.reset({ ...values, customer: '', amount: 0, cost: 0, quantity: 0 })
        },
    })
    const submit = form.handleSubmit(values => create.mutate(values))
    const onCreate = () => void submit()
    return (
        <View className="gap-2">
            <Text className="text-base font-semibold text-foreground">New sale</Text>
            <SelectInput
                name="team"
                control={form.control}
                label="Team"
                options={teamOptions}
                testID="salesstub-sale-team"
            />
            <TextInput
                name="customer"
                control={form.control}
                label="Customer"
                testID="salesstub-sale-customer"
            />
            <NumberInput
                name="amount"
                control={form.control}
                label="Amount (cents)"
                testID="salesstub-sale-amount"
            />
            <NumberInput
                name="cost"
                control={form.control}
                label="Cost (cents)"
                testID="salesstub-sale-cost"
            />
            <NumberInput
                name="quantity"
                control={form.control}
                label="Quantity"
                testID="salesstub-sale-quantity"
            />
            <TextInput
                name="day"
                control={form.control}
                label="Day"
                placeholder="YYYY-MM-DD"
                testID="salesstub-sale-day"
            />
            <ButtonGroup
                name="status"
                control={form.control}
                label="Status"
                horizontal
                options={STATUS_OPTIONS}
            />
            <Button onPress={onCreate} isDisabled={create.isPending} testID="salesstub-sale-create">
                <ButtonText>Add sale</ButtonText>
            </Button>
            <SavedNote text={saved} testID="salesstub-sale-saved" />
        </View>
    )
}
