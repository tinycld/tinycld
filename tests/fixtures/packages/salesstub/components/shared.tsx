import { usePackage } from '@ferrobase/client/react'
import { useLiveQuery } from '@tanstack/react-db'
import { z } from '@tinycld/core/client/ui/form'
import { Text } from 'react-native'
import schema from '../schema'

export const REGIONS = ['north', 'south', 'east'] as const

export const teamSchema = z.object({
    name: z.string().trim().min(1).max(200),
    // '' is a team with no region
    region: z.enum([...REGIONS, '']),
})

const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')

export const saleSchema = z.object({
    team: z.string().min(1, 'Choose a team'),
    customer: z.string().trim().min(1).max(200),
    amount: z.number().int(),
    cost: z.number().int(),
    quantity: z.number().int(),
    day: daySchema,
    status: z.enum(['open', 'paid']),
})

export const returnSchema = z.object({
    team: z.string().min(1, 'Choose a team'),
    customer: z.string().trim().min(1).max(200),
    amount: z.number().int(),
    day: daySchema,
})

export const manySalesSchema = z.object({
    team: z.string().min(1, 'Choose a team'),
    prefix: z.string().trim().min(1).max(190),
    count: z.number().int().min(1).max(100),
    firstDay: daySchema,
    firstAmount: z.number().int(),
    cost: z.number().int(),
    quantity: z.number().int(),
})

export function useSalesStub() {
    return usePackage('salesstub')
}

export function useTeamOptions() {
    const teams = useSalesStub().collection(schema.teams)
    const { data } = useLiveQuery({
        queryKey: ['salesstub.teams'],
        query: q => q.from({ team: teams }).orderBy(({ team }) => team.name),
    })
    return (data ?? []).map(({ id, name }) => ({ value: id, label: name }))
}

export function SavedNote({ text, testID }: { text: string; testID: string }) {
    if (!text) return null
    return (
        <Text testID={testID} className="text-sm text-muted-foreground">
            {text}
        </Text>
    )
}
