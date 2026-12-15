package coreserver

import (
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// transferIdleTimeout reaps keep-alive connections that have gone quiet.
const transferIdleTimeout = 2 * time.Minute

// RegisterTransferTimeouts removes the whole-request read and write timeouts
// that PocketBase sets on its server (5 minutes each).
//
// Those timers bound the full transfer, body included, so they cut off any
// upload or download that takes longer than 5 minutes: a 1 GB file on a
// 25 Mbit/s link, for example. The client sees only a dropped connection. A
// file's size is bounded by its field's maxSize and by the storage quota, not
// by how fast the user's link is.
//
// Slow-header attacks stay bounded by ReadHeaderTimeout, which PocketBase
// sets and this keeps; IdleTimeout closes keep-alive connections that go
// quiet. Body size stays bounded by each route's body limit.
func RegisterTransferTimeouts(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		if e.Server != nil {
			e.Server.ReadTimeout = 0
			e.Server.WriteTimeout = 0
			if e.Server.IdleTimeout == 0 {
				e.Server.IdleTimeout = transferIdleTimeout
			}
		}
		return e.Next()
	})
}
