// Data only: the server code and the app both load this module.
import type { FormHostDefInput } from '@tinycld/core/shared/lib/forms/host'

export const WIDGET_HOST_KEY = 'formsstub:widget'
export const ORDER_HOST_KEY = 'formsstub:order'

export const widgetHost: FormHostDefInput = {
    key: WIDGET_HOST_KEY,
    label: 'Widget',
    collection: 'formsstub/widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'name', 'notes', 'due', 'lead', 'form', 'fields'],
    builtin: [
        { key: 'name', label: 'Name', kind: 'text', storage: 'column', required: true },
        { key: 'notes', label: 'Notes', kind: 'textarea', storage: 'column' },
        { key: 'due', label: 'Due', kind: 'date', storage: 'column' },
        { key: 'lead', label: 'Lead', kind: 'user', storage: 'column' },
    ],
    files: {
        collection: 'formsstub/widget_files',
        recordColumn: 'widget',
        fieldColumn: 'field',
        sizeColumn: 'size',
        uploaderColumn: 'uploaded_by',
    },
}

export const orderHost: FormHostDefInput = {
    key: ORDER_HOST_KEY,
    label: 'Order',
    collection: 'formsstub/orders',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'name', 'subtotal', 'form', 'fields'],
    builtin: [
        { key: 'name', label: 'Name', kind: 'text', storage: 'column', required: true },
        {
            key: 'lines',
            label: 'Lines',
            kind: 'table',
            storage: 'rows',
            rowShortcuts: true,
            columns: [
                {
                    key: 'item',
                    label: 'Item',
                    kind: 'text',
                    required: true,
                    component: 'ItemPicker',
                    flex: 3,
                },
                {
                    key: 'qty',
                    label: 'Qty',
                    kind: 'number',
                    minWidth: 170,
                    flex: 0.5,
                    addOnSubmit: true,
                },
                { key: 'rate', label: 'Rate', kind: 'number', minWidth: 170, flex: 0.5 },
                {
                    key: 'amount',
                    label: 'Amount',
                    kind: 'computed',
                    minWidth: 112,
                    flex: 0.5,
                    decimals: 2,
                    expression: { mul: [{ var: 'qty' }, { var: 'rate' }] },
                },
                { key: 'note', label: 'Note', kind: 'text' },
                { key: 'who', label: 'Who', kind: 'user', minWidth: 140, flex: 0.5 },
            ],
            // An item line, and a line of text across the whole row
            rowKinds: [
                {
                    key: 'line',
                    label: 'Line',
                    addLabel: 'Add line',
                    columns: ['item', 'qty', 'rate', 'amount'],
                },
                {
                    key: 'text',
                    label: 'Text',
                    addLabel: 'Text line',
                    columns: ['note'],
                    required: ['note'],
                    span: true,
                    shortcut: 'Alt+t',
                },
                // A person has a kind of row of its own: an item line has no room for one more column
                {
                    key: 'person',
                    label: 'Person',
                    addLabel: 'Person line',
                    columns: ['who'],
                    span: true,
                },
            ],
        },
        {
            key: 'subtotal',
            label: 'Subtotal',
            kind: 'computed',
            storage: 'column',
            decimals: 2,
            expression: { sumOf: [{ var: 'lines' }, 'amount'] },
        },
    ],
    files: {
        collection: 'formsstub/order_files',
        recordColumn: 'parent',
        fieldColumn: 'field',
        sizeColumn: 'size',
        uploaderColumn: 'uploaded_by',
        copyColumns: { order_name: 'name' },
    },
}
