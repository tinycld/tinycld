package webdav

import (
	"strings"
	"time"

	"golang.org/x/net/webdav"
)

// mountLocks is one mount's view of its source's shared lock system. The
// handler names a resource by its full request path, so the same file is
// /files/a.txt through an alias and /dav/files/a.txt through the prefix. A
// lock is on the file, not on the path: each name is moved to the source's
// own prefix before it reaches the shared lock system, and a lock root comes
// back under the prefix the client used.
type mountLocks struct {
	shared webdav.LockSystem
	mount  string
	source string
}

func newMountLocks(shared webdav.LockSystem, mount, source string) webdav.LockSystem {
	if mount == source {
		return shared
	}
	return &mountLocks{shared: shared, mount: mount, source: source}
}

func (m *mountLocks) toSource(name string) string {
	return movePrefix(name, m.mount, m.source)
}

func (m *mountLocks) Confirm(now time.Time, name0, name1 string, conditions ...webdav.Condition) (func(), error) {
	return m.shared.Confirm(now, m.toSource(name0), m.toSource(name1), conditions...)
}

func (m *mountLocks) Create(now time.Time, details webdav.LockDetails) (string, error) {
	details.Root = m.toSource(details.Root)
	return m.shared.Create(now, details)
}

func (m *mountLocks) Refresh(now time.Time, token string, duration time.Duration) (webdav.LockDetails, error) {
	details, err := m.shared.Refresh(now, token, duration)
	details.Root = movePrefix(details.Root, m.source, m.mount)
	return details, err
}

func (m *mountLocks) Unlock(now time.Time, token string) error {
	return m.shared.Unlock(now, token)
}

// movePrefix rewrites name from under one prefix to under another. A name
// outside from (or empty, as Confirm's second name often is) is unchanged.
func movePrefix(name, from, to string) string {
	if name == from || strings.HasPrefix(name, from+"/") {
		return to + strings.TrimPrefix(name, from)
	}
	return name
}
