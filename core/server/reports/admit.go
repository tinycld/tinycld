package reports

import (
	"maps"
	"slices"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// AdmitError is a source's refusal of a reader, answered with Status.
type AdmitError struct {
	Status  int
	Message string
}

func (e *AdmitError) Error() string { return e.Message }

// admitLate asks each source of read that the plan did not resolve (plan.read,
// which admit asked): the sources that only a filter's or a formula's path
// reaches. Each one is asked once for the read, and its answer is kept. A dry
// compile has no reader to ask for.
func (c *compiler) admitLate(read map[string]*Source) error {
	if c.dry() {
		return nil
	}
	for _, key := range slices.Sorted(maps.Keys(read)) {
		src := read[key]
		if src.Admit == nil || c.p.read[key] != nil {
			continue
		}
		err, asked := c.lateAdmit[key]
		if !asked {
			err = src.Admit(c.app, c.info)
			if c.lateAdmit == nil {
				c.lateAdmit = map[string]error{}
			}
			c.lateAdmit[key] = err
		}
		if err != nil {
			return err
		}
	}
	return nil
}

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
