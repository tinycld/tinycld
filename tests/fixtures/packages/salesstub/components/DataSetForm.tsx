import { newId } from '@ferrobase/client'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { TextInput, useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import { useState } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'
import {
    returnSchema,
    SavedNote,
    saleSchema,
    teamSchema,
    useSalesStub,
    useTeamOptions,
} from './shared'

// A sale and a return name their team: one of the set, or one that is saved
const dataSetSchema = z.object({
    label: z.string().min(1),
    teams: z.array(teamSchema).default([]),
    sales: z.array(saleSchema).default([]),
    returns: z.array(returnSchema).default([]),
})

function parseDataSet(json: string) {
    try {
        return dataSetSchema.safeParse(JSON.parse(json))
    } catch {
        return undefined
    }
}

const formSchema = z.object({
    json: z
        .string()
        .min(1)
        .refine(json => parseDataSet(json)?.success === true, 'Enter a data set as JSON'),
})

type Values = z.infer<typeof formSchema>

/**
 * Teams, sales and returns in one save, for the whole set of a spec: each form round is most of a second of its time.
 * The rows are saved one after the other, so their order by id is the order of the set.
 */
function useDataSetSave(onSaved: (note: string) => void) {
    const { user } = useAuth()
    const stub = useSalesStub()
    const teams = stub.collection(schema.teams)
    const sales = stub.collection(schema.sales)
    const returns = stub.collection(schema.returns)
    const teamOptions = useTeamOptions()

    return useMutation({
        mutationFn: function* (values: Values) {
            const data = dataSetSchema.parse(JSON.parse(values.json))
            const teamIds = new Map(teamOptions.map(option => [option.label, option.value]))
            const teamId = (name: string) => {
                const id = teamIds.get(name)
                if (!id) throw new Error(`no team named ${name}`)
                return id
            }
            for (const { name, region } of data.teams) {
                const id = newId()
                teamIds.set(name, id)
                yield teams.insert({ id, name, region: region === '' ? null : region })
            }
            for (const sale of data.sales) {
                yield sales.insert({
                    ...sale,
                    id: newId(),
                    owner: user.id,
                    team: teamId(sale.team),
                    currency: 'USD',
                    booked_on: sale.day,
                    created: 0,
                })
            }
            for (const row of data.returns) {
                yield returns.insert({
                    ...row,
                    id: newId(),
                    owner: user.id,
                    team: teamId(row.team),
                    currency: 'USD',
                })
            }
            return data.label
        },
        onSuccess: label => onSaved(`Saved ${label}`),
        onError: error => onSaved(`Not saved: ${error.message}`),
    })
}

export function DataSetForm() {
    const [saved, setSaved] = useState('')
    const form = useForm<Values>({
        resolver: zodResolver(formSchema),
        mode: 'onChange',
        defaultValues: { json: '' },
    })
    const create = useDataSetSave(note => {
        setSaved(note)
        form.reset({ json: '' })
    })
    const submit = form.handleSubmit(values => create.mutate(values))
    const onCreate = () => void submit()
    return (
        <View className="gap-2">
            <Text className="text-base font-semibold text-foreground">Data set</Text>
            <TextInput
                name="json"
                control={form.control}
                label="Teams, sales and returns (JSON)"
                testID="salesstub-data-json"
            />
            <Button onPress={onCreate} isDisabled={create.isPending} testID="salesstub-data-create">
                <ButtonText>Add data set</ButtonText>
            </Button>
            <SavedNote text={saved} testID="salesstub-data-saved" />
        </View>
    )
}
