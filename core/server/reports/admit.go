package reports

import "ganigeorgiev.com/pocketbase/pocketbase/core"

// AdmitError is a source's refusal of a reader, answered with Status.
type AdmitError struct {
	Status  int
	Message string
}

func (e *AdmitError) Error() string { return e.Message }

// admit asks every source the plan reads, so a refusal comes before any row.
func admit(app core.App, p *plan, info *core.RequestInfo) error {
	for _, src := range p.sources() {
		if src.Admit == nil {
			continue
		}
		if err := src.Admit(app, info); err != nil {
			return err
		}
	}
	return nil
}
