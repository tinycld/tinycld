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
import { manySalesSchema, SavedNote, useSalesStub, useTeamOptions } from './shared'

type Values = z.infer<typeof manySalesSchema>

// The day `offset` days after `first` (YYYY-MM-DD)
function dayAfter(first: string, offset: number): string {
    const [y = 0, m = 1, d = 1] = first.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10)
}

/**
 * Many open sales in one save, for a spec that needs a long list: customers `<prefix> 00`, `<prefix> 01`, …, one day
 * apart, each amount one more.
 */
export function ManySalesForm() {
    const { user } = useAuth()
    const sales = useSalesStub().collection(schema.sales)
    const [saved, setSaved] = useState('')
    const teamOptions = useTeamOptions()
    const form = useForm<Values>({
        resolver: zodResolver(manySalesSchema),
        mode: 'onChange',
        defaultValues: {
            team: '',
            prefix: '',
            count: 1,
            firstDay: '',
            firstAmount: 0,
            cost: 0,
            quantity: 0,
        },
    })
    const create = useMutation({
        mutationFn: function* (values: Values) {
            const { team, prefix, count, firstDay, firstAmount, cost, quantity } = values
            yield Array.from({ length: count }, (_, i) => {
                const day = dayAfter(firstDay, i)
                return sales.insert({
                    id: newId(),
                    owner: user.id,
                    team,
                    customer: `${prefix} ${String(i).padStart(2, '0')}`,
                    amount: firstAmount + i,
                    cost,
                    quantity,
                    currency: 'USD',
                    day,
                    booked_on: day,
                    status: 'open',
                    created: 0,
                })
            })
        },
        onSuccess: (_data, values) => setSaved(`Saved ${values.count} sales`),
    })
    const submit = form.handleSubmit(values => create.mutate(values))
    const onCreate = () => void submit()
    return (
        <View className="gap-2">
            <Text className="text-base font-semibold text-foreground">Many sales</Text>
            <SelectInput
                name="team"
                control={form.control}
                label="Team"
                options={teamOptions}
                testID="salesstub-sales-team"
            />
            <TextInput
                name="prefix"
                control={form.control}
                label="Customer prefix"
                testID="salesstub-sales-prefix"
            />
            <NumberInput
                name="count"
                control={form.control}
                label="How many"
                testID="salesstub-sales-count"
            />
            <TextInput
                name="firstDay"
                control={form.control}
                label="First day"
                placeholder="YYYY-MM-DD"
                testID="salesstub-sales-first-day"
            />
            <NumberInput
                name="firstAmount"
                control={form.control}
                label="First amount (cents)"
                testID="salesstub-sales-first-amount"
            />
            <NumberInput
                name="cost"
                control={form.control}
                label="Cost (cents)"
                testID="salesstub-sales-cost"
            />
            <NumberInput
                name="quantity"
                control={form.control}
                label="Quantity"
                testID="salesstub-sales-quantity"
            />
            <Button
                onPress={onCreate}
                isDisabled={create.isPending}
                testID="salesstub-sales-create"
            >
                <ButtonText>Add sales</ButtonText>
            </Button>
            <SavedNote text={saved} testID="salesstub-sales-saved" />
        </View>
    )
}
