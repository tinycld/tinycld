import {
    useSettingRow,
    useSettingWrite,
} from '@tinycld/core/client/internal/components/settings/use-setting-row'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import {
    AUDIT_TIME,
    type AuditTime,
    DEFAULT_AUDIT_TIME,
    isShorterAuditTime,
    storedAuditTime,
} from '@tinycld/core/shared/internal/lib/audit-time'
import { useState } from 'react'

const TEXTS = {
    conflict: 'Another person set the time at the same time. Try again.',
}

/** The time of the log, and its change. A shorter time waits for the answer to a question, because a delete is final. */
export function useAuditTime() {
    const { row, isReady, isError, reload } = useSettingRow(AUDIT_TIME)
    const write = useSettingWrite(AUDIT_TIME)
    const { available } = useWritesAvailable()
    const time = storedAuditTime(row)
    // The time of the question stays after its close, so that its text does not change while it goes away
    const [question, setQuestion] = useState({ isOpen: false, time: DEFAULT_AUDIT_TIME })
    const save = useMutation({
        mutationFn: function* (next: AuditTime) {
            yield write(row?.id, next)
        },
        onError: showRefusal('audit.time', TEXTS),
    })
    const choose = (next: AuditTime) => {
        if (next === time) return
        if (isShorterAuditTime(next, time)) setQuestion({ isOpen: true, time: next })
        else save.mutate(next)
    }
    const closeQuestion = () => setQuestion({ ...question, isOpen: false })
    // Another owner made the time as short while the question is open, so it is not true now. It closes for good: a
    // hidden one would come back after the next change
    if (question.isOpen && !isShorterAuditTime(question.time, time)) closeQuestion()
    const confirm = () => {
        closeQuestion()
        save.mutate(question.time)
    }
    return {
        time,
        isReady,
        isError,
        reload,
        canChange: available,
        choose,
        question,
        closeQuestion,
        confirm,
    }
}
