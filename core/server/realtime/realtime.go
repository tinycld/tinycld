// Package realtime is a generic in-memory WebSocket room broker for
// Yjs collaboration. It fans out opaque binary frames between connected
// clients of the same room. Document state, awareness, and the
// y-protocols sync handshake all flow over the same connection,
// multiplexed by a 1-byte message-type tag.
//
// The broker does not interpret payloads. Each room kind plugs in its
// own Go authorize handler via RegisterRoomKind. Sheets is the first
// consumer; other packages (mail, calendar, drive) can use the same
// primitive for their own collaboration features.
//
// Rooms live in memory. A room kind with a RuntimeProvider also gets a
// server-side document, and the broker owns that document's lifetime: it
// seeds it from the kind's derived source (or from a stored checkpoint),
// parks it when the last client leaves, reuses it when the room reopens
// within ParkIdle, and stores its full state at lifecycle events (janitor
// eviction, read-only enter, drain, terminate) so the next process opens
// the SAME document. The kind persists content to its own derived form on
// the SaveCoordinator's schedule; the checkpoint keeps the document
// identities that form cannot.
//
// Authorization invariant: the only server-enforced gate is the
// per-room-kind Authorize callback at connection time. Once admitted,
// peers can send any wire frames the protocol supports, and the broker
// fans them out unchanged. Yjs has no built-in granular access control
// (no field/key-level ACL inside a doc), so consumers that need
// finer-grained edit authorization must enforce it at a higher layer
// (typically the durability layer that decides what to persist).
//
//	ref: https://discuss.yjs.dev/t/common-concepts-best-practices/2436
package realtime

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"sync"
	"sync/atomic"
	"time"
	"tinycld.org/core/editcheckpoint"
)

// MessageType identifies the kind of payload a frame carries. The broker
// only uses this for routing decisions; the payload bytes themselves are
// opaque.
type MessageType byte

const (
	// MsgDocUpdate carries a Yjs document update. Fanned out to every
	// other client in the room.
	MsgDocUpdate MessageType = 0x01
	// MsgAwarenessUpdate carries a y-protocols awareness update. Fanned
	// out to every other client in the room.
	MsgAwarenessUpdate MessageType = 0x02
	// MsgSyncRequest is sent by a joining client asking for current doc
	// state. Forwarded to one current peer (longest-connected).
	MsgSyncRequest MessageType = 0x03
	// MsgSyncReply carries the response to a SyncRequest. Forwarded only
	// to the original requester.
	MsgSyncReply MessageType = 0x04
	// MsgAssignID is the very first frame the server sends to a freshly
	// connected client. Its payload is empty; the routing-ID prefix
	// IS the assignment. Subsequent inbound frames from this client
	// must use the same prefix or the connection is closed.
	MsgAssignID MessageType = 0x05
	// MsgServerHello is sent by the server immediately after MsgAssignID
	// (and before sync) when the room kind has registered an OnConnect
	// ServerHelloFn. The payload is opaque JSON-typed bytes the kind
	// itself defines; clients must stash it on the room handle and
	// surface it to consumers (e.g. text uses it for {readOnly,
	// importWarnings}). Skipped entirely when OnConnect is nil.
	MsgServerHello MessageType = 0x06
	// MsgServerSlot is broadcast by the server to every member of a room
	// to surface room-wide state (e.g. saveStatus indicators) without
	// using y-protocols awareness. The payload is opaque JSON-typed bytes
	// the room kind defines; clients route it via onServerSlot, never
	// applying it to doc/awareness. See Room.PublishServerSlot.
	MsgServerSlot MessageType = 0x07
	// MsgAwarenessHello is sent by a client once per connection, right
	// after MsgAssignID, to announce its numeric y-protocols awareness
	// clientID. The payload is that id as a lib0 varuint. Consumed by
	// the broker as bookkeeping — never fanned out.
	//
	// It exists so broadcastLeave can name the departing awareness slot.
	// The broker's routing id is an opaque 16 bytes and shares no id
	// space with y-protocols awareness, so without this a peer receiving
	// a leave frame cannot tell WHICH avatar to drop, and an ungraceful
	// disconnect (killed tab, TCP reset) leaves a ghost until
	// y-protocols' own 30s reaper clears it.
	//
	// Optional: a client that never sends it still gets the legacy
	// zero-length leave frame, so older builds keep working unchanged.
	MsgAwarenessHello MessageType = 0x08
)

// clientIDLen is the fixed 16-byte UUID prefix on every wire frame.
// IDs are assigned by the server (sent as the first frame after
// connect via MsgAssignID); the server enforces that subsequent
// inbound frames use the assigned prefix, so peers cannot impersonate
// each other on the wire.
const clientIDLen = 16

// frameOverhead is clientID + msgType.
const frameOverhead = clientIDLen + 1

// Broker holds all currently-active rooms of one app. Each app has one
// Broker (BrokerFor). New rooms spring into existence on first
// joiner and disappear when their last client leaves.
type Broker struct {
	mu     sync.Mutex
	rooms  map[roomKey]*Room
	parked map[roomKey]*parkedDoc
	// fenced holds the ids a WriteItem is replacing. A join for a fenced id
	// waits, so its room seeds from the file the write leaves.
	fenced map[string]int
	// heldEditors are the editors of rooms a WriteItem closed, kept for the
	// write (TakeEditors) instead of fired as a room-empty checkpoint.
	heldEditors map[string]editcheckpoint.Editors

	janitorOnce sync.Once
	stop        chan struct{}

	// gate fences the broker's database work at the exit (see Stop).
	gate *exitGate

	// conns maps each live connection's Client to its websocket, so a drain
	// or the stop can close them all.
	connsMu sync.Mutex
	conns   map[*Client]*liveConn

	// coords are the SaveCoordinators that keep rooms of this broker; the
	// stop stops their timers.
	coordsMu sync.Mutex
	coords   map[*SaveCoordinator]struct{}

	// app is the app this broker serves; nil for a broker built by NewBroker
	// alone (tests), which serves no app and is never read-only.
	app core.App

	// kinds are the room kinds registered on this broker. They live here, not
	// in a process-wide map, because each kind's handlers close over the app
	// that registered them.
	kindsMu sync.RWMutex
	kinds   map[string]RoomKindOptions

	// shareResolver verifies anonymous share-session tokens for this app.
	shareResolver ShareSessionResolver

	// draining flips when this app's drain begins; an upgrade that still
	// reaches the broker is turned away so the client reconnects to the next
	// process.
	draining atomic.Bool

	// lifecycleOnce binds the read-only, drain and terminate hooks once per
	// broker, however often Register runs for its app.
	lifecycleOnce sync.Once
}

type roomKey struct {
	kind string
	id   string
}

// NewBroker returns a freshly initialized Broker.
func NewBroker() *Broker {
	return &Broker{
		rooms:         map[roomKey]*Room{},
		parked:        map[roomKey]*parkedDoc{},
		fenced:        map[string]int{},
		heldEditors:   map[string]editcheckpoint.Editors{},
		stop:          make(chan struct{}),
		gate:          newExitGate(),
		conns:         map[*Client]*liveConn{},
		coords:        map[*SaveCoordinator]struct{}{},
		kinds:         map[string]RoomKindOptions{},
		shareResolver: unsupportedShareSession,
	}
}

// join admits a Client to the named room, creating the room if necessary.
// The caller is responsible for having already authorized the connection.
// Once join returns, the client may send and receive frames; on
// disconnect, the caller must invoke (*Client).leave to remove it.
//
// On the first join into a (kind, id), the broker constructs the Room
// with whatever RoomKindOptions the kind registered. A kind that
// registered via the legacy RegisterRoomKind has no DocRuntime and no
// hooks, so the room behaves as a pure relay (the prior behavior).
func (b *Broker) join(kind, id string, c *Client) {
	key := roomKey{kind, id}
	for {
		b.mu.Lock()
		if b.fenced[id] > 0 {
			b.mu.Unlock()
			time.Sleep(2 * time.Millisecond)
			continue
		}
		room, ok := b.rooms[key]
		if !ok {
			// optionsFor returning ErrUnknownRoomKind is normally
			// impossible here because handleConnect already authorized
			// against the same registry. If it does happen (e.g. the
			// kind was unregistered between authorize and join), we
			// fall back to a zero-options room — no server doc, no
			// hooks — which is the safest behavior.
			opts, _ := b.optionsFor(kind)
			room = newRoom(b, key, opts, b.takeParked(key))
			b.rooms[key] = room
		}
		admitted := room.add(c)
		b.mu.Unlock()
		if admitted {
			return
		}
		// The room's last member just left and its teardown — the final
		// persistence flush included — is still running. Joining it would
		// put this client in a room whose save hooks are already
		// deregistered and whose server doc is about to close, silently
		// discarding every edit. Wait for removeRoom to free the key,
		// then construct a fresh room, which adopts the document the
		// teardown parked. b.mu is NOT held while waiting: removeRoom
		// needs it to make progress.
		time.Sleep(2 * time.Millisecond)
	}
}

// removeRoom is called by a Room when its last client leaves. It clears
// the entry from the broker's map so that a subsequent join in that room
// starts from scratch.
func (b *Broker) removeRoom(key roomKey) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if room, ok := b.rooms[key]; ok && room.isEmpty() {
		delete(b.rooms, key)
	}
}

// roomCount returns the number of active rooms. Used in tests.
func (b *Broker) roomCount() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.rooms)
}

// lookupRoomForTest returns the room handle for (kind, id) or nil if no
// such room exists. Used by tests that need to call methods on the
// broker's Room directly (e.g. PublishServerSlot). Production code must
// not rely on this — joiners always go through the broker's join path.
func (b *Broker) lookupRoomForTest(kind, id string) *Room {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.rooms[roomKey{kind, id}]
}

// Client is one connected WebSocket. The transport-specific read/write
// loop lives in register.go and calls into Client to forward frames into
// the broker; the broker pushes frames out via Client.send.
type Client struct {
	id       [clientIDLen]byte
	room     *Room
	joinedAt time.Time

	// evict asks the connection to close, so an outside write can replace
	// the item its room edits. Set before join.
	evict func()
	// leaveOnce makes a test client's leave run once, whether a write
	// evicts it or the test leaves.
	leaveOnce sync.Once

	// authID is the connection's identity for room-kind logic. For an
	// authenticated PB user it's the user record id; for an anonymous
	// share-session visitor it's the anon id. Empty in tests that bypass
	// the production handleConnect path. Consumers reach for this in
	// OnConnect / ServerHelloFn when the per-connection hello payload
	// depends on the user's identity (e.g. role-based read-only flags).
	authID string

	// displayName is the human-facing name for this connection, set for
	// anonymous share-session visitors ("Anon <Animal>"). Empty for
	// authenticated users — their name is resolved from their record
	// elsewhere. Consumers use it to seed presence/awareness for anons.
	displayName string

	// shareRole is the share-link role ("editor", ...) for an anonymous
	// share-session visitor; empty for authenticated users. Lets a
	// kind's OnConnect decide read-only state for anons without re-
	// resolving a drive_shares row (which an anon doesn't have).
	shareRole string

	// readOnly caches the connection's write authorization, resolved by the
	// room kind's OnConnect handler (which has DB access) rather than by
	// re-querying on every inbound frame. The broker's WritePredicate reads
	// it in the hot route path, so it must stay a cheap non-blocking read.
	// Defaults false; OnConnect calls SetReadOnly to set the real value
	// before the first MsgDocUpdate can arrive (OnConnect runs during the
	// connection handshake, before the read loop processes frames).
	//
	// Atomic because it is no longer written only during the handshake. A
	// kind whose permission data is written by a MULTI-STATEMENT flow can
	// resolve read-only for a connection that merely arrived early, and it
	// must be able to correct that later — boards' board creation writes the
	// project row and the owner's membership row separately, and a socket
	// opened in between would otherwise drop that owner's every edit for the
	// life of the connection. A later SetReadOnly therefore races the reads
	// in HasWriter / HasOtherWriter, which run on OTHER clients' goroutines.
	readOnly atomic.Bool

	// send buffers frames the broker has decided this client should
	// receive. The transport reader pulls from this channel and writes
	// to the WebSocket. Buffer size is bounded so a slow client does
	// not pin memory; if the buffer overflows, the client is dropped.
	send chan []byte

	// yjsMu guards the awareness-clientID fields below. They are written
	// once from the read loop (on MsgAwarenessHello) and read from
	// broadcastLeave, which the transport runs from its own defer — a
	// different goroutine in the ungraceful-close path, so the mutex is
	// load-bearing under -race rather than decorative.
	yjsMu sync.Mutex
	// yjsClientID is this connection's y-protocols awareness clientID,
	// announced via MsgAwarenessHello. yjsKnown distinguishes "not yet
	// announced" from a legitimately-zero id.
	yjsClientID uint64
	yjsKnown    bool
}

// setYjsClientID records the awareness clientID this connection announced.
func (c *Client) setYjsClientID(id uint64) {
	c.yjsMu.Lock()
	defer c.yjsMu.Unlock()
	c.yjsClientID, c.yjsKnown = id, true
}

// YjsClientID returns the announced awareness clientID and whether one was
// ever announced. Used by broadcastLeave to name the departing slot.
func (c *Client) YjsClientID() (uint64, bool) {
	c.yjsMu.Lock()
	defer c.yjsMu.Unlock()
	return c.yjsClientID, c.yjsKnown
}

// id of the client. Mostly used in tests; the byte prefix on each wire
// frame is the canonical identity at runtime.
func (c *Client) IDBytes() [clientIDLen]byte { return c.id }

// AuthID returns the identity associated with this connection (PB user
// record id, or anon id for share-session visitors). Empty for test
// clients constructed without going through the production handleConnect
// path.
func (c *Client) AuthID() string { return c.authID }

// DisplayName returns the human-facing name for an anonymous share-
// session visitor ("Anon <Animal>"), or empty for authenticated users.
func (c *Client) DisplayName() string { return c.displayName }

// ShareRole returns the share-link role for an anonymous share-session
// visitor (e.g. "editor"), or empty for authenticated users.
func (c *Client) ShareRole() string { return c.shareRole }

// IsAnonymous reports whether this connection is an anonymous share-
// session visitor rather than an authenticated PB user.
func (c *Client) IsAnonymous() bool { return c.displayName != "" }

// ReadOnly reports whether this connection is barred from writing,
// as resolved by the room kind's OnConnect handler. The broker's
// WritePredicate consults this on every inbound MsgDocUpdate; it is a
// pure field read (no DB) so the hot path stays cheap.
func (c *Client) ReadOnly() bool { return c.readOnly.Load() }

// SetReadOnly records the connection's write authorization. Normally called
// from a room kind's OnConnect (ServerHelloFn) handler, which runs during the
// handshake before any frame is routed — but a kind may also call it later to
// CORRECT a conservative answer (see the field's note), so it is safe to call
// from a WritePredicate while other goroutines are reading.
func (c *Client) SetReadOnly(ro bool) { c.readOnly.Store(ro) }

// NewClientForTest constructs a Client suitable for passing to a
// ServerHelloFn or similar callback in consumer-package tests. Only
// the auth id is populated; transport state is omitted. Production
// code must not call this.
func NewClientForTest(authID string) *Client {
	return &Client{authID: authID}
}

// NewAnonClientForTest constructs an anonymous share-session Client for
// use in consumer-package tests. Sets displayName (which makes
// IsAnonymous() return true) and shareRole. Production code must not
// call this.
func NewAnonClientForTest(shareRole, displayName string) *Client {
	return &Client{shareRole: shareRole, displayName: displayName}
}

// RouteFrameForTest drives a single wire frame through the broker's
// route() pipeline as if it had arrived over the WebSocket transport,
// using whatever options the kind has registered. Joins `from` into
// (kind, roomID) — creating the room if needed, applying the same
// RuntimeProvider / Checkpoints / OnRoomCreate / etc. bootstrap as a real
// connection — then routes the frame.
//
// Returns the Room so consumer test packages can call PublishServerSlot
// or other exported Room methods. Production code must not call this —
// real connections always flow through handleConnect.
//
// Intended use: consumer packages that wire their own RoomKindOptions
// (e.g. text's Register) use this to verify the full broker route()
// path — not just the validator function in isolation — applies the
// kind's hooks correctly. Pairs with NewClientForTest /
// NewAnonClientForTest for constructing the `from` argument.
func (b *Broker) RouteFrameForTest(kind, roomID string, from *Client, frame []byte) *Room {
	b.join(kind, roomID, from)
	room := b.lookupRoomForTest(kind, roomID)
	if room == nil {
		return nil
	}
	room.route(from, frame)
	return room
}

// JoinForTest joins `c` into (kind, roomID) without sending a frame —
// the same bootstrap path RouteFrameForTest takes, just without the
// route step. Consumer packages need this to seed multi-client rooms
// with audience members BEFORE driving the first frame, so hooks that
// inspect membership (e.g. text's HasOtherWriter gate on buffer.Note)
// see the audience as already present. Production code must not call
// this — real connections always flow through handleConnect.
func (b *Broker) JoinForTest(kind, roomID string, c *Client) *Room {
	if c.evict == nil {
		c.evict = func() { go b.LeaveForTest(c) }
	}
	b.join(kind, roomID, c)
	return b.lookupRoomForTest(kind, roomID)
}

// LeaveForTest removes c from its room the way a closed connection does,
// so a consumer package's test can drive the empty-room path (the final
// flush, the park). Production code must not call this.
func (b *Broker) LeaveForTest(c *Client) {
	c.leaveOnce.Do(func() {
		if room := c.room; room != nil {
			room.remove(c)
		}
	})
}

// EvictIdleForTest runs the parking janitor's pass as of now. Production
// code must not call this.
func (b *Broker) EvictIdleForTest(now time.Time) {
	b.evictIdle(now)
}

// OpenedFromForTest reports where the room's document came from
// ("parked", "checkpoint", "seed", "relay"), or "" for no such room.
func (b *Broker) OpenedFromForTest(kind, id string) string {
	room := b.lookupRoomForTest(kind, id)
	if room == nil {
		return ""
	}
	return room.openedFrom
}
