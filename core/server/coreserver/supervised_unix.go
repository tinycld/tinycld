//go:build unix

package coreserver

import (
	"bufio"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"

	"tinycld.org/core/drainhooks"
	"tinycld.org/core/listeners"
	"tinycld.org/core/shutdown"
	"tinycld.org/core/supervise"
)

// Standalone only: this acts on the whole process. An embedder that runs
// several apps in one process does not call the standalone entry point, so
// it never reaches this.
//
// selfTerminate sends this process SIGTERM, so PocketBase's own signal path
// runs every OnTerminate hook and exits, as it does for any stop. It is a
// variable so a test can drive a drain without ending the test binary.
var selfTerminate = func() error { return syscall.Kill(os.Getpid(), syscall.SIGTERM) }

// supervisedServePriority runs the supervised OnServe handler before every
// other one, so its code after e.Next() runs after all of theirs: ready must
// not go out before the last route is bound.
const supervisedServePriority = -99999

// drainShutdownPriority runs the drain's shutdown before PocketBase's own
// graceful shutdown (priority -9999). That one cancels every request's
// context and allows one second, which would cut the requests a drain exists
// to let finish.
const drainShutdownPriority = -10000

// drain is a supervisor's request that this process stop. Its shutdown runs
// inside OnTerminate rather than here because PocketBase's serve command
// returns as soon as the server stops serving, and PocketBase then runs its
// terminate path at once; shutting down from OnTerminate is what keeps that
// path waiting for the in-flight requests.
type drain struct {
	mu        sync.Mutex
	drainer   *supervise.Drainer
	redirect  *supervise.Drainer
	requested bool
}

func (d *drain) setDrainer(dr *supervise.Drainer) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.drainer = dr
}

// redirectListener is the fork's redirect server hook: it follows the :80
// redirect server's connections so a drain lets its requests finish too,
// instead of PocketBase's one-second shutdown of it after the main drain.
func (d *drain) redirectListener(srv *http.Server, l net.Listener) net.Listener {
	dr := supervise.NewDrainer(srv)
	d.mu.Lock()
	d.redirect = dr
	d.mu.Unlock()
	return dr.Listener(l)
}

// isRequested reports whether a drain message, not a plain SIGTERM, began
// the stop.
func (d *drain) isRequested() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.requested
}

// killAfter is the time from the terminate to the supervisor's kill: the
// drain bound when a drain message began the stop, the stop bound when a
// SIGTERM did.
func (d *drain) killAfter(stopBound, drainBound time.Duration) func() time.Duration {
	return func() time.Duration {
		if d.isRequested() {
			return drainBound
		}
		return stopBound
	}
}

func (d *drain) begin() {
	d.mu.Lock()
	d.requested = true
	d.mu.Unlock()
	srvLog.Info("the supervisor asked this server to drain")
	if err := selfTerminate(); err != nil {
		srvLog.Error("could not signal this process to stop for a drain", "err", err)
	}
}

// shutdown stops accepting (it closes the listeners this process serves on,
// which are dups: the supervisor's own copies stay open for the next child)
// and answers every request already accepted, within ChildDrainTimeout or
// what is left of the terminate's shared deadline, whichever ends first.
// The supervised drain is the standalone path: it drains the whole process,
// so it runs every app's handlers.
//
// Accepting stops first, with keep-alives off, so a client whose connection
// a begin handler ends (a realtime stream) reconnects to the next server
// rather than to this one. The drain-begin handlers run next: a package
// serving its own port stops accepting on it now, as HTTP does, rather than
// when its terminate hook runs after the HTTP drain.
func (d *drain) shutdown(app core.App) {
	d.mu.Lock()
	requested := d.requested
	var drainers []*supervise.Drainer
	for _, dr := range []*supervise.Drainer{d.drainer, d.redirect} {
		if dr != nil {
			drainers = append(drainers, dr)
		}
	}
	d.mu.Unlock()
	if !requested {
		return
	}
	for _, dr := range drainers {
		dr.StopAccepting()
	}
	drainhooks.RunBeginAll()
	ctx, cancel := shutdown.Within(app, supervise.ChildDrainTimeout)
	defer cancel()
	var wg sync.WaitGroup
	for _, dr := range drainers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := dr.Drain(ctx); err != nil {
				srvLog.Warn("drain budget ran out; cutting the connections still open", "err", err)
			}
		}()
	}
	wg.Wait()
}

// endRealtimeOnDrain ends every realtime stream when a drain begins. A
// stream never goes idle, so the drain would otherwise wait its whole
// budget for it while its client hears no events the next server sends;
// ended, the client reconnects at once, and accepting has already stopped
// here, so it reaches the next server. A connect that still reaches this
// server (on a connection accepted before the drain) is turned away for the
// same reason.
func endRealtimeOnDrain(app core.App) {
	var draining atomic.Bool
	drainhooks.OnBegin(app, "realtime", func() {
		draining.Store(true)
		broker := app.SubscriptionsBroker()
		for id := range broker.Clients() {
			broker.Unregister(id)
		}
	})
	app.OnRealtimeConnectRequest().BindFunc(func(e *core.RealtimeConnectRequestEvent) error {
		if draining.Load() {
			return e.Error(http.StatusServiceUnavailable, "The server is restarting; reconnect.", nil)
		}
		return e.Next()
	})
}

// registerSupervised makes a server started by a supervisor serve on the
// listeners the supervisor holds, report when it is ready, and drain when
// asked. Without a supervisor it binds nothing.
func registerSupervised(app core.App) {
	if !listeners.Supervised() {
		return
	}
	ctl := openControl()
	setControl(ctl)
	d := &drain{}
	// The supervisor kills this process a fixed time after it asks it to
	// stop; the terminate's waits share a deadline inside that time.
	shutdown.SetKillAfter(app, d.killAfter(supervise.ChildBounds(os.Getenv)))
	endRealtimeOnDrain(app)
	// The reader starts now, not at ready: a rebuild can ask for a restart
	// before this process is ready, and its ack must be read.
	if ctl != nil {
		go watchControl(bufio.NewReader(ctl.conn), ctl.acks, d)
	}

	app.OnServe().Bind(&hook.Handler[*core.ServeEvent]{
		Id:       "tinycldSupervisedServe",
		Priority: supervisedServePriority,
		Func: func(e *core.ServeEvent) error {
			useInheritedListeners(e)
			apis.SetRedirectServerHook(e.App, d.redirectListener)
			// The drainer must see every connection from the first one, so
			// it wraps the listener before PocketBase starts serving on it.
			dr := supervise.NewDrainer(e.Server)
			if e.Listener != nil {
				// The retry goes under the drainer: the drainer must record
				// the same connection value that net/http reports to it.
				e.Listener = dr.Listener(retryWritesOnNoBufferSpace(e.Listener))
			}
			if err := e.Next(); err != nil {
				return err
			}
			d.setDrainer(dr)
			if ctl == nil {
				return nil
			}
			if err := ctl.send(supervise.Msg{Type: supervise.MsgReady}); err != nil {
				srvLog.Error("could not tell the supervisor this server is ready", "err", err)
			}
			return nil
		},
	})

	app.OnTerminate().Bind(&hook.Handler[*core.TerminateEvent]{
		Id:       "tinycldSupervisedDrain",
		Priority: drainShutdownPriority,
		Func: func(e *core.TerminateEvent) error {
			d.shutdown(app)
			return e.Next()
		},
	})
}

// useInheritedListeners must run before e.Next(): PocketBase binds its own
// port when e.Listener is still nil, and the supervisor already holds it.
func useInheritedListeners(e *core.ServeEvent) {
	if l, ok := listeners.Inherited(supervise.ListenerHTTPS); ok {
		e.Listener = l
	} else if l, ok := listeners.Inherited(supervise.ListenerHTTP); ok {
		e.Listener = l
	} else {
		srvLog.Error("supervised, but no HTTP listener was passed; binding the address directly")
	}
	if l, ok := listeners.Inherited(supervise.ListenerHTTPRedirect); ok {
		apis.SetRedirectListener(e.App, l)
	}
}

// openControl returns nil when the supervisor passed no usable control
// socket. The server still serves; the supervisor, hearing no ready, times
// out and rolls back.
func openControl() *controlChannel {
	f, ok := listeners.ExtraFD(supervise.ControlFD)
	if !ok {
		srvLog.Error("supervised, but no control socket was passed; the supervisor will not hear that this server is ready")
		return nil
	}
	// FileConn dups the fd into the network poller, so the reader can block
	// while the writers still send, and listeners keeps its own handle.
	conn, err := net.FileConn(f)
	if err != nil {
		srvLog.Error("the control socket the supervisor passed is not usable", "err", err)
		return nil
	}
	return &controlChannel{conn: conn, acks: make(chan struct{}, 1)}
}

// watchControl reads the supervisor's messages until the socket closes. A
// closed socket means the supervisor is gone; this process keeps serving,
// because exiting would take the deployment down with nothing to restart it.
//
// drain and restart-ack are permanent messages and are acted on whatever
// version the supervisor states; a type this process does not know is
// ignored.
func watchControl(r *bufio.Reader, acks chan<- struct{}, d *drain) {
	for {
		m, err := supervise.Recv(r)
		if errors.Is(err, supervise.ErrBadMessage) {
			srvLog.Warn("ignoring a control message that does not parse", "err", err)
			continue
		}
		if errors.Is(err, io.EOF) {
			srvLog.Error("the supervisor closed the control socket; serving on without it")
			return
		}
		if err != nil {
			srvLog.Error("could not read the supervisor's control socket; serving on without it", "err", err)
			return
		}
		switch m.Type {
		case supervise.MsgRestartAck:
			select {
			case acks <- struct{}{}:
			default:
			}
		case supervise.MsgDrain:
			d.begin()
			return
		default:
			srvLog.Warn("ignoring an unknown control message", "type", m.Type, "version", m.Version)
		}
	}
}
