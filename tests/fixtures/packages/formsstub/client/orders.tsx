import { usePackage } from '@ferrobase/client/react'
import { useLiveQuery } from '@tanstack/react-db'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { useState } from 'react'
import { View } from 'react-native'
import schema from '../schema'
import { ORDER_HOST_KEY } from '../shared/hosts'
import { LoadFailed } from './load-failed'
import { OrderCreate } from './order-create'
import { OrderEdit } from './order-edit'
import { type OrderChoice, OrderList } from './order-list'

function useOrders() {
    const orders = usePackage('formsstub').collection(schema.orders)
    const {
        data,
        isLoading,
        isLoadingError: isError,
    } = useLiveQuery({
        queryKey: ['formsstub-orders'],
        query: q => q.from({ order: orders }).orderBy(({ order }) => order.name, 'asc'),
    })
    return { records: data ?? [], isLoading, isError }
}

export function Orders() {
    const { hosts, isReady, isFailed, retry } = useFormHosts()
    const host = hosts.find(found => found.key === ORDER_HOST_KEY)
    const { records, isLoading, isError } = useOrders()
    const [choice, setChoice] = useState<OrderChoice>({ kind: 'none' })
    // A new draft has its own record id and its own form
    const [draft, setDraft] = useState(0)
    const onChoose = (next: OrderChoice) => {
        if (next.kind === 'new') setDraft(value => value + 1)
        setChoice(next)
    }
    const list = { records, onChoose }
    const order =
        choice.kind === 'order' ? records.find(record => record.id === choice.id) : undefined

    if (isLoading || !isReady) return <LoadingState size="small" />
    if (isError) return <LoadFailed what="orders" />
    if (isFailed && !host) return <LoadFailed what="order form" onRetry={retry} />
    if (host && order) return <OrderEdit host={host} order={order} list={list} />
    if (host && choice.kind === 'new')
        return (
            <OrderCreate
                key={draft}
                host={host}
                list={list}
                onCreated={() => setChoice({ kind: 'none' })}
            />
        )
    return (
        <View className="gap-3">
            <OrderList {...list} isDirty={false} />
        </View>
    )
}
