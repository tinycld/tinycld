// Package demoreset lets a package clear data before the nightly demo reset
// seeds the demo workspace again (coreserver's demo reset job).
//
// The reset script clears what the demo users own through the API, then runs
// every package's seed. A package whose data has no owner (a workspace-wide
// ledger) or whose records refuse an API delete (posted entries) cannot be
// cleared that way, and its seed would then run against yesterday's rows. Such
// a package registers a Reset from its Register(app). Core names no package.
//
// Runs only where the demo reset is enabled (DEMO_RESET_ENABLED), never on an
// ordinary deployment: a Reset may delete everything its package stores.
package demoreset

import (
	"fmt"
	"sort"
	"sync"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Reset clears a package's demo data. txApp is the transaction app: use it for
// every read and write, so a failure rolls back every Reset of the run. A
// non-nil error stops the run before the seed script starts.
type Reset func(txApp core.App) error

type namedReset struct {
	name  string
	reset Reset
}

var (
	mu     sync.RWMutex
	resets []namedReset
)

// Register adds a Reset under a unique name, conventionally the package slug.
// A second registration under the same name is a no-op, so a package's
// Register() can run twice on a dev reload. Resets run in name order.
func Register(name string, r Reset) {
	if name == "" || r == nil {
		return
	}
	mu.Lock()
	defer mu.Unlock()
	for _, existing := range resets {
		if existing.name == name {
			return
		}
	}
	resets = append(resets, namedReset{name: name, reset: r})
	sort.Slice(resets, func(i, j int) bool { return resets[i].name < resets[j].name })
}

// Run calls every registered Reset in one transaction.
func Run(app core.App) error {
	mu.RLock()
	snapshot := make([]namedReset, len(resets))
	copy(snapshot, resets)
	mu.RUnlock()
	if len(snapshot) == 0 {
		return nil
	}
	return app.RunInTransaction(func(txApp core.App) error {
		for _, r := range snapshot {
			if err := r.reset(txApp); err != nil {
				return fmt.Errorf("demoreset: %s: %w", r.name, err)
			}
		}
		return nil
	})
}

// ResetForTesting clears the registry.
func ResetForTesting() {
	mu.Lock()
	defer mu.Unlock()
	resets = nil
}
