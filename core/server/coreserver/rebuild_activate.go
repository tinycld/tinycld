package coreserver

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

func currentLinkPath() string { return filepath.Join(resolveStateDir(), "current") }

// previousBuildPath records the build id that `current` pointed at before the
// most recent activation, so the entrypoint can roll back the symlink if the
// new build fails its post-restart health probe.
func previousBuildPath() string { return filepath.Join(resolveStateDir(), ".previous-build") }

// activateBuild atomically points <state>/current at <state>/builds/<id>/tinycld.
// Before flipping, it records the outgoing build id to <state>/.previous-build
// so the entrypoint can roll the symlink back on a failed health probe.
func activateBuild(buildID string) error {
	target := filepath.Join(stateBuildsDir(), buildID, "tinycld")
	if _, err := os.Stat(target); err != nil {
		return err
	}
	prev := currentBuildID()
	if prev != "" && prev != buildID {
		_ = os.WriteFile(previousBuildPath(), []byte(prev), 0o644)
	}
	tmp := currentLinkPath() + ".tmp"
	_ = os.Remove(tmp)
	if err := os.Symlink(target, tmp); err != nil {
		return err
	}
	if err := os.Rename(tmp, currentLinkPath()); err != nil {
		return err
	}
	// Durable (docker logs) record of the atomic swap + the rollback target the
	// entrypoint would flip back to on a failed post-restart health probe.
	srvLog.Info("activate: symlink swapped", "from", orNone(prev), "to", buildID, "rollbackTarget", orNone(prev))
	return nil
}

func orNone(s string) string {
	if s == "" {
		return "(none)"
	}
	return s
}

// currentBuildID returns the build id `current` points at, or "" if unset.
func currentBuildID() string {
	dest, err := os.Readlink(currentLinkPath())
	if err != nil {
		return ""
	}
	// dest = <builds>/<id>/tinycld → id is the parent dir name.
	return filepath.Base(filepath.Dir(dest))
}

// previousBuildID returns the rollback target .previous-build records, or "".
func previousBuildID() string {
	data, err := os.ReadFile(previousBuildPath())
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

// pruneBuilds keeps the current build, the rollback target and the `keep`
// newest other build dirs, and removes the rest. Newest is by modification
// time, not by name: an in-app build is named build-<millis> and an adopted
// image build-baked-<release id>, and those two shapes do not sort by age.
func pruneBuilds(keep int) error {
	entries, err := os.ReadDir(stateBuildsDir())
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	type build struct {
		id      string
		modTime time.Time
	}
	var builds []build
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			return err
		}
		builds = append(builds, build{e.Name(), info.ModTime()})
	}
	sort.Slice(builds, func(i, j int) bool { return builds[i].modTime.After(builds[j].modTime) })

	cur := currentBuildID()
	prev := previousBuildID()
	survive := map[string]bool{cur: true, prev: true}
	kept := 0
	var pruned []string
	for _, b := range builds {
		if survive[b.id] {
			continue
		}
		if kept < keep {
			kept++
			continue
		}
		if err := os.RemoveAll(filepath.Join(stateBuildsDir(), b.id)); err != nil {
			return err
		}
		pruned = append(pruned, b.id)
	}
	if len(pruned) > 0 {
		srvLog.Info("prune: removed old builds", "count", len(pruned), "removed", strings.Join(pruned, ", "), "current", orNone(cur), "rollbackTarget", orNone(prev), "keepCount", keep)
	}
	return nil
}

// registerStartupBuildPrune prunes old builds once the server is up. A deploy
// adopts a new image build in the entrypoint, outside the rebuild path that
// otherwise prunes, so without this every deploy left one more full build on
// the volume until the disk filled. Only a deployed layout (one with a
// `current` link) is pruned; a dev checkout has none.
func registerStartupBuildPrune(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		if currentBuildID() != "" {
			go func() {
				if err := pruneBuilds(buildsToKeep); err != nil {
					srvLog.Warn("prune: startup prune failed; old builds retained", "err", err)
				}
			}()
		}
		return e.Next()
	})
}
