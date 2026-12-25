import { usePackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'
import { reportTermsGate } from '../lib/hub-rows'

/**
 * Whether a saved report may open, by the gate of the package that owns its
 * source: a report of a closed package opens its data, so it reads as missing.
 * `open` until the report's source is known.
 */
export function useReportTermsGate(source: string | undefined) {
    const gate = usePackageGate(source === undefined ? null : packageOfSource(source))
    return reportTermsGate(gate)
}
