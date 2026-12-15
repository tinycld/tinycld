package quota

import "ganigeorgiev.com/pocketbase/pocketbase/core"

// Headroom is how many more bytes a write may add before it reaches a
// ceiling. Scope, Used and Limit describe the tighter of the two ceilings, so
// a refusal can name the one that applies.
type Headroom struct {
	Limited   bool
	Available int64
	Scope     string
	Used      int64
	Limit     int64
}

// HeadroomFor returns the headroom for a write by ownerID. owned is false for
// a source with no OwnerField: only the org ceiling applies to shared data.
//
// The org ceiling wins a tie, for the same reason check evaluates it first.
func HeadroomFor(app core.App, sources []Source, lim Limits, ownerID string, owned bool) (Headroom, error) {
	var h Headroom

	if lim.PerOrg > 0 {
		used, err := OrgUsage(app, sources)
		if err != nil {
			return Headroom{}, err
		}
		h = Headroom{Limited: true, Available: lim.PerOrg - used, Scope: "organization", Used: used, Limit: lim.PerOrg}
	}

	if lim.PerUser > 0 && owned && ownerID != "" {
		used, err := UserUsage(app, sources, ownerID)
		if err != nil {
			return Headroom{}, err
		}
		available := lim.PerUser - used
		if !h.Limited || available < h.Available {
			h = Headroom{Limited: true, Available: available, Scope: "user", Used: used, Limit: lim.PerUser}
		}
	}

	if h.Available < 0 {
		h.Available = 0
	}
	return h, nil
}
