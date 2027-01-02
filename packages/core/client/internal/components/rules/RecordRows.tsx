import type {
    PickerReasons,
    PickerUse,
    RecordPicker,
} from '@tinycld/core/client/lib/automation/record-pickers'
import { Menu } from '@tinycld/core/client/ui/menu'
import { useRef } from 'react'

export interface RecordRow {
    id: string
    name: string
    /** The second line, or an empty text. */
    detail: string
}

interface RowsProps {
    rows: readonly RecordRow[]
    value: string
    onChange: (id: string) => void
}

type Props = RowsProps & { useReasons: RecordPicker['useReasons']; use: PickerUse }

/** The records of the menu. The hook of a picker is in a component of its own, so a picker without one calls none. */
export function RecordRows({ useReasons, use, ...rows }: Props) {
    if (useReasons === undefined) return <Rows {...rows} reasons={NO_REASONS} />
    return <ReasonedRows {...rows} use={use} useReasons={useReasons} />
}

const NO_REASONS: PickerReasons = {}

function ReasonedRows({
    useReasons,
    use,
    ...rows
}: RowsProps & { useReasons: NonNullable<RecordPicker['useReasons']>; use: PickerUse }) {
    const answer = useReasons(
        rows.rows.map(row => row.id),
        use
    )
    // While it loads, as before: else each new text of a search would let the refused records go, and take them again
    const last = useRef(NO_REASONS)
    if (answer !== null) last.current = answer
    return <Rows {...rows} reasons={last.current} />
}

function Rows({ rows, value, onChange, reasons }: RowsProps & { reasons: PickerReasons }) {
    const items = rows.map(({ id, name, detail }) => (
        <Menu.Item
            key={id}
            label={name}
            // The reason first: the line has one row, and it cuts the end
            description={[reasons[id], detail].filter(Boolean).join(' · ') || undefined}
            isDisabled={Boolean(reasons[id])}
            isReasonDescribed
            isSelected={id === value}
            onSelect={() => onChange(id)}
            testID={`record-option-${id}`}
        />
    ))
    return <>{items}</>
}
