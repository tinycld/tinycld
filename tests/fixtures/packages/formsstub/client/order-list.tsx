import { useLeaveGuard } from '@tinycld/core/client/lib/use-leave-guard'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { useState } from 'react'
import { RecordList } from './record-list'

/** What the area under the list shows: nothing, a new order, or an order by its id. */
export type OrderChoice = { kind: 'none' } | { kind: 'new' } | { kind: 'order'; id: string }

export interface OrderListProps {
    records: { id: string; name: string }[]
    onChoose: (choice: OrderChoice) => void
}

/** The list of orders. With typed values in the form under it, it asks before it shows another record. */
export function OrderList({ records, onChoose, isDirty }: OrderListProps & { isDirty: boolean }) {
    const [pending, setPending] = useState<OrderChoice | null>(null)
    const leave = useLeaveGuard(isDirty)
    const ask = (choice: OrderChoice) => (isDirty ? setPending(choice) : onChoose(choice))
    const cancel = () => {
        setPending(null)
        leave.cancel()
    }
    const discard = () => {
        if (pending) onChoose(pending)
        setPending(null)
        leave.discard()
    }
    return (
        <>
            <RecordList
                id="formsstub-order"
                newLabel="New order"
                records={records}
                onNew={() => ask({ kind: 'new' })}
                onOpen={id => ask({ kind: 'order', id })}
            />
            <ConfirmDialog
                isOpen={pending !== null || leave.isConfirming}
                onClose={cancel}
                onConfirm={discard}
                title="Discard changes?"
                confirmLabel="Discard"
                isDestructive
                requiresServer={false}
            />
        </>
    )
}
