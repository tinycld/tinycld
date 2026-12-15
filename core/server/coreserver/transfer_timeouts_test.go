package coreserver

import (
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

func TestRegisterTransferTimeouts_RemovesWholeRequestTimeouts(t *testing.T) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	RegisterTransferTimeouts(app)

	// The values PocketBase's apis.Serve sets.
	srv := &http.Server{
		ReadTimeout:       5 * time.Minute,
		WriteTimeout:      5 * time.Minute,
		ReadHeaderTimeout: time.Minute,
	}
	err = app.OnServe().Trigger(&core.ServeEvent{App: app, Server: srv}, func(e *core.ServeEvent) error {
		return nil
	})
	if err != nil {
		t.Fatalf("OnServe: %v", err)
	}

	if srv.ReadTimeout != 0 || srv.WriteTimeout != 0 {
		t.Fatalf("ReadTimeout = %v, WriteTimeout = %v; want both 0", srv.ReadTimeout, srv.WriteTimeout)
	}
	if srv.ReadHeaderTimeout != time.Minute {
		t.Fatalf("ReadHeaderTimeout = %v; want it kept at 1m", srv.ReadHeaderTimeout)
	}
	if srv.IdleTimeout != transferIdleTimeout {
		t.Fatalf("IdleTimeout = %v; want %v", srv.IdleTimeout, transferIdleTimeout)
	}
}
