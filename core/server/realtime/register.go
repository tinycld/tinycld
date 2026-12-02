package realtime

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/coder/websocket"
	"tinycld.org/core/appstate"
)

// Options configures the broker. All fields have sane defaults.
type Options struct {
	// IdleTimeout closes a connection that has been idle (no read) for
	// longer than this. Zero means no idle timeout. The WebSocket
	// protocol's ping/pong frames count as activity, so a healthy
	// connection stays open indefinitely.
	IdleTimeout time.Duration

	// MaxFrameBytes is the largest single frame a client may send.
	// Frames over this size cause the connection to be closed. Zero
	// uses the package default.
	MaxFrameBytes int64

	// PingInterval is how often the broker sends a ping to each
	// client. Zero uses the package default. Disable with -1.
	PingInterval time.Duration
}

const (
	defaultIdleTimeout   = 60 * time.Second
	defaultMaxFrameBytes = 1 << 20 // 1 MiB — Yjs updates are small
	defaultPingInterval  = 25 * time.Second
)

// brokerKey holds each app's broker. An app's rooms, room kinds, drain state
// and stop belong to it alone: terminating one app must close only its own
// connections and store only its own documents.
var brokerKey = appstate.NewKey[*Broker]("realtime.broker")

// BrokerFor returns app's broker, creating it on first use. A package may
// register its room kind before or after Register mounts the route; both
// reach the same broker.
func BrokerFor(app core.App) *Broker {
	return brokerKey.GetOrInit(app, func() *Broker {
		b := NewBroker()
		b.app = app
		return b
	})
}

// ShareSessionResolver verifies a signed share-session token and returns
// the visitor's claims. Injected at startup (SetShareSessionResolver)
// rather than importing sharelink here, so the realtime package stays a
// generic broker with no knowledge of drive's share-link feature.
type ShareSessionResolver func(app core.App, sessionToken string) (ShareClaims, error)

// unsupportedShareSession is the default: anonymous share sessions are
// unsupported until the app wires a resolver. Returning an error makes every
// anonymous WS attempt fail closed.
func unsupportedShareSession(core.App, string) (ShareClaims, error) {
	return ShareClaims{}, errShareSessionUnsupported
}

var errShareSessionUnsupported = errInternal("share sessions not configured")

type errInternal string

func (e errInternal) Error() string { return string(e) }

// SetShareSessionResolver wires the function app's broker uses to verify
// anonymous share-session tokens on WS upgrade. Called once per app by the
// composition layer with sharelink.VerifySession adapted to ShareClaims.
func SetShareSessionResolver(app core.App, fn ShareSessionResolver) {
	if fn == nil {
		return
	}
	b := BrokerFor(app)
	b.kindsMu.Lock()
	b.shareResolver = fn
	b.kindsMu.Unlock()
}

func (b *Broker) resolveShareSession(app core.App, token string) (ShareClaims, error) {
	b.kindsMu.RLock()
	fn := b.shareResolver
	b.kindsMu.RUnlock()
	return fn(app, token)
}

// Register mounts the realtime WebSocket route on the PocketBase app and
// readies app's broker. Each consuming package then calls
// RegisterRoomKind(app, …) from its own server-side Register(app) to plug in its
// authorize handler.
//
// Route: GET /api/realtime/{roomKind}/{roomID}
//
// Authentication is via a PB auth token or a share-session token, sent as
// a WebSocket subprotocol (credentials.go); unauthenticated requests are
// rejected with 401. Authorization is
// delegated to the per-room-kind handler registered via RegisterRoomKind.
//
// Register also binds the broker to the server's lifecycle: documents are
// stored when read-only begins, at drain and at terminate, open connections
// are closed at drain, and terminate stops the broker (see lifecycle.go and
// Broker.Stop).
func Register(app core.App, opts Options) {
	if opts.IdleTimeout == 0 {
		opts.IdleTimeout = defaultIdleTimeout
	}
	if opts.MaxFrameBytes == 0 {
		opts.MaxFrameBytes = defaultMaxFrameBytes
	}
	if opts.PingInterval == 0 {
		opts.PingInterval = defaultPingInterval
	}

	broker := BrokerFor(app)
	broker.lifecycleOnce.Do(func() { registerLifecycle(app, broker) })

	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.GET("/api/realtime/{roomKind}/{roomID}", func(re *core.RequestEvent) error {
			return handleConnect(broker, opts, re)
		})
		e.Router.POST("/api/realtime/{roomKind}/{roomID}/flush", func(re *core.RequestEvent) error {
			return handleForceFlush(broker, re)
		})
		return e.Next()
	})
}

// handleForceFlush synchronously persists a room's live state to durable
// storage. Surfaces that read the stored blob (drive's "Export as
// template" / "Make a copy") call this first so they don't copy a blob
// that trails the in-room edits by up to the save debounce window.
//
// Authorization reuses the room kind's authenticated Authorize handler —
// the same gate that admits a WebSocket editor — so only a user allowed
// to edit the room can force its flush. Anonymous share-session visitors
// (including read-only link viewers) are rejected: a flush mutates
// durable storage and must not be reachable without a PB identity.
func handleForceFlush(broker *Broker, re *core.RequestEvent) error {
	if re.Auth == nil {
		return re.UnauthorizedError("Authentication required", nil)
	}
	kind := re.Request.PathValue("roomKind")
	roomID := re.Request.PathValue("roomID")
	if kind == "" || roomID == "" {
		return re.BadRequestError("roomKind and roomID required", nil)
	}

	opts, err := broker.optionsFor(kind)
	if err != nil {
		return re.NotFoundError(err.Error(), nil)
	}
	if opts.ForceFlush == nil {
		// Kind has no server-side persistence — nothing to flush.
		return re.NotFoundError("room kind does not support flush", nil)
	}
	if err := opts.Authorize(re.Auth, roomID); err != nil {
		return re.ForbiddenError("Not authorized for this room", err)
	}
	if err := opts.ForceFlush(roomID); err != nil {
		if errors.Is(err, ErrStopping) {
			return refuseWhileDraining(re)
		}
		return re.InternalServerError("flush failed", err)
	}
	return re.JSON(200, map[string]bool{"flushed": true})
}

func handleConnect(broker *Broker, opts Options, re *core.RequestEvent) error {
	// First, so that no answer below (not even the drain refusal) logs a
	// URL that still carries a credential.
	creds := takeCredentials(re.Request)

	// Accepting stopped when the drain began; a request that still arrives
	// came in on a connection accepted before that, and belongs to the
	// next server. A stopping broker admits nobody either.
	if broker.draining.Load() || broker.stopping() {
		return refuseWhileDraining(re)
	}

	// PocketBase's loadAuthToken middleware reads `Authorization: Bearer
	// <token>`, which a browser cannot set on a WebSocket upgrade, so the
	// client sends the token as a subprotocol (see credentials.go).
	if re.Auth == nil && creds.authToken != "" {
		if record, err := re.App.FindAuthRecordByToken(creds.authToken, core.TokenTypeAuth); err == nil && record != nil {
			re.Auth = record
		}
	}

	kind := re.Request.PathValue("roomKind")
	roomID := re.Request.PathValue("roomID")
	if kind == "" || roomID == "" {
		return re.BadRequestError("roomKind and roomID required", nil)
	}

	opts2, err := broker.optionsFor(kind)
	if err != nil {
		return re.NotFoundError(err.Error(), nil)
	}

	var (
		authID      string
		displayName string
		shareRole   string
	)

	if re.Auth != nil {
		// Authenticated PB user path.
		if err := opts2.Authorize(re.Auth, roomID); err != nil {
			return re.ForbiddenError("Not authorized for this room", err)
		}
		authID = re.Auth.Id
	} else {
		// Anonymous share-session path. Only kinds that registered
		// AuthorizeShare accept these; everyone else rejects.
		claims, shareErr := resolveShareConnect(re, broker, opts2, kind, roomID, creds.shareSession)
		if shareErr != nil {
			return shareErr
		}
		authID = claims.AnonID
		displayName = claims.DisplayName
		shareRole = claims.Role
	}

	conn, err := websocket.Accept(re.Response, re.Request, &websocket.AcceptOptions{
		InsecureSkipVerify: shouldSkipOriginCheck(re.Request.Header.Get("Origin")),
		Subprotocols:       []string{Protocol},
	})
	if err != nil {
		return fmt.Errorf("websocket accept: %w", err)
	}
	conn.SetReadLimit(opts.MaxFrameBytes)

	// Once Accept succeeds, PocketBase's response writer has been
	// hijacked and we own the connection. Any error from here on is
	// reported via WS close codes, not HTTP.
	go runConnection(broker, opts, connIdentity{
		kind:        kind,
		roomID:      roomID,
		authID:      authID,
		displayName: displayName,
		shareRole:   shareRole,
	}, conn)
	return nil
}

// resolveShareConnect handles the anonymous share-session branch of the
// WS upgrade: verify the share-session token, confirm the kind opted
// into anonymous visitors, confirm the session is for THIS room (item),
// and run the kind's ShareAuthorizeFn. Returns the verified claims or an
// HTTP error to reject the upgrade.
func resolveShareConnect(re *core.RequestEvent, broker *Broker, opts RoomKindOptions, kind, roomID, sessionToken string) (ShareClaims, error) {
	if opts.AuthorizeShare == nil {
		return ShareClaims{}, re.UnauthorizedError("Authentication required", nil)
	}
	if sessionToken == "" {
		return ShareClaims{}, re.UnauthorizedError("Authentication required", nil)
	}
	claims, err := broker.resolveShareSession(re.App, sessionToken)
	if err != nil {
		return ShareClaims{}, re.ForbiddenError("invalid share session", err)
	}
	// The room id for calc/text is the drive_item id; the session must be
	// bound to the same item.
	if claims.ItemID != roomID {
		return ShareClaims{}, re.ForbiddenError("share session does not match room", nil)
	}
	if err := opts.AuthorizeShare(claims, roomID); err != nil {
		return ShareClaims{}, re.ForbiddenError("Not authorized for this room", err)
	}
	return claims, nil
}

// shouldSkipOriginCheck reports whether the WebSocket-upgrade handshake
// should bypass coder/websocket's same-origin check for the given
// Origin header value.
//
// Policy:
//   - Browser tabs always send a real Origin (e.g. "https://app.example").
//     For those we enforce same-origin: a logged-in user on evil.com
//     must not be able to open a WS to our backend via the user's
//     credentials.
//   - Native WebViews loaded with baseURL=about:blank (the in-WebView
//     text editor on iOS/Android), RN's WebSocket, iOS Share
//     extensions, and similar non-browser clients either omit the
//     header entirely or send the literal string "null". The bearer-
//     token auth check upstream already gates these connections on a
//     valid PocketBase token, so the origin check adds no additional
//     defense — and coder/websocket can't authorize a "null" origin
//     via OriginPatterns (its parser yields an empty host and bails).
//     Treat empty / "null" as a non-browser request and skip the check.
func shouldSkipOriginCheck(origin string) bool {
	return origin == "" || origin == "null"
}

// connIdentity bundles the per-connection identity resolved by
// handleConnect (authenticated user or anonymous share-session visitor)
// so runConnection can stamp it onto the Client.
type connIdentity struct {
	kind        string
	roomID      string
	authID      string
	displayName string
	shareRole   string
}

// runConnection serves one WebSocket connection: assigns a server-side
// UUID, joins the room, sends MsgAssignID as the first frame, then
// runs read/write loops until the connection closes. Inbound frames
// must use the assigned UUID as their prefix; mismatches close the
// connection. On exit it broadcasts a leave frame keyed by the
// assigned UUID and removes the client.
//
// The identity carries authID (PB user id or anon id) plus, for
// anonymous share-session visitors, the display name + share role.
// Stored on the Client so OnConnect handlers (ServerHelloFn) can build
// per-user hello payloads (e.g. role-based read-only flags) and seed
// presence for anons.
func runConnection(broker *Broker, opts Options, ident connIdentity, conn *websocket.Conn) {
	// Deferred first, so it runs last: the cleanup below has already left the
	// room and closed the socket when it stops the panic.
	defer recoverGoroutine("connection", "kind", ident.kind, "roomID", ident.roomID)
	kind := ident.kind
	roomID := ident.roomID
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	client := &Client{
		joinedAt:    time.Now(),
		authID:      ident.authID,
		displayName: ident.displayName,
		shareRole:   ident.shareRole,
	}
	if _, err := rand.Read(client.id[:]); err != nil {
		// crypto/rand failure is essentially impossible on supported
		// platforms; bail rather than admit an unidentifiable client.
		_ = conn.Close(websocket.StatusInternalError, "id allocation failed")
		return
	}

	// A drain or stop that begins between the upgrade handler's check and
	// here cannot miss this connection: trackConn either refuses it or adds
	// it where closeAllConns and Stop find it.
	lc, tracked := broker.trackConn(client, conn, cancel)
	if !tracked {
		_ = conn.Close(websocket.StatusGoingAway, drainCloseReason)
		return
	}
	defer broker.untrackConn(client)
	// Close runs in its own goroutine: it waits for the peer's close frame.
	client.evict = func() {
		go func() { _ = conn.Close(websocket.StatusGoingAway, replacedCloseReason) }()
	}

	broker.join(kind, roomID, client)
	defer func() {
		room := client.room
		if room != nil {
			room.broadcastLeave(client)
			room.remove(client)
		}
		// Before the close below, which can wait seconds on the peer: the
		// stop waits for this, not for the socket.
		close(lc.left)
		_ = conn.Close(websocket.StatusNormalClosure, "")
	}()

	// Writer goroutine: drains client.send into the WebSocket. Exits
	// when send is closed (room.remove closes it) or when a write/ping
	// fails. On failure we cancel the connection ctx so the reader
	// loop unblocks immediately and runs the deferred cleanup —
	// otherwise a dead client would linger as a room "ghost" until
	// the IdleTimeout fires, and new joiners would defer to it for
	// the sync handshake and end up with empty state.
	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		defer recoverGoroutine("connection writer", "kind", kind, "roomID", roomID)
		writeCtx := ctx
		ticker := time.NewTicker(opts.PingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-writeCtx.Done():
				return
			case frame, ok := <-client.send:
				if !ok {
					return
				}
				wctx, wcancel := context.WithTimeout(writeCtx, 10*time.Second)
				err := conn.Write(wctx, websocket.MessageBinary, frame)
				wcancel()
				if err != nil {
					cancel()
					return
				}
			case <-ticker.C:
				pctx, pcancel := context.WithTimeout(writeCtx, 5*time.Second)
				err := conn.Ping(pctx)
				pcancel()
				if err != nil {
					cancel()
					return
				}
			}
		}
	}()

	// First frame the client receives is its server-assigned ID. The
	// payload is empty — the routing-ID prefix IS the assignment.
	deliver(client, makeAssignFrame(client.id))

	// Deliver MsgServerHello before the sync handshake runs: the kind's
	// own payload (OnConnect) plus, for a room with a server document, the
	// document epoch the client compares against the one it synced under.
	if payload, ok := buildServerHello(ctx, broker, kind, roomID, client); ok {
		deliver(client, makeServerHelloFrame(client.id, payload))
	}

	// Reader loop: blocks on the connection. On any error or close,
	// returns and triggers the deferred cleanup.
	for {
		readCtx, rcancel := context.WithTimeout(ctx, opts.IdleTimeout)
		typ, data, err := conn.Read(readCtx)
		rcancel()
		if err != nil {
			cancel()
			<-writerDone
			return
		}
		if typ != websocket.MessageBinary {
			// Ignore stray text frames; protocol is binary only.
			continue
		}
		if broker.stopping() {
			// The stop has begun and its close frame is on the way. The
			// client keeps what it sent and resends it to the next server.
			continue
		}
		if len(data) < frameOverhead {
			cancel()
			<-writerDone
			_ = conn.Close(websocket.StatusInvalidFramePayloadData, "frame too short")
			return
		}
		// Inbound frames must use the assigned ID as their prefix.
		// A mismatch is a protocol violation: either a buggy client
		// or an attempted spoof. Either way, close the connection.
		if !bytes.Equal(data[:clientIDLen], client.id[:]) {
			cancel()
			<-writerDone
			_ = conn.Close(websocket.StatusPolicyViolation, "client id mismatch")
			return
		}
		if room := client.room; room != nil {
			room.route(client, data)
		}
	}
}

// buildServerHello composes a client's hello. A kind without OnConnect and
// a room without a server document get no frame, so a pure-relay kind
// keeps its protocol shape. A failing OnConnect or a non-object payload
// skips the frame; the connection continues and the client renders
// without a hello.
func buildServerHello(ctx context.Context, broker *Broker, kind, roomID string, client *Client) ([]byte, bool) {
	opts, err := broker.optionsFor(kind)
	if err != nil {
		return nil, false
	}
	var payload []byte
	if opts.OnConnect != nil {
		payload, err = opts.OnConnect(roomID, client)
		if err != nil {
			log.WarnContext(ctx, "OnConnect failed; skipping MsgServerHello",
				"kind", kind, "roomID", roomID, "err", err)
			return nil, false
		}
	}
	room := client.room
	if room == nil || room.serverDoc == nil {
		return payload, opts.OnConnect != nil
	}
	payload, err = withDocEpoch(payload, room.DocEpoch())
	if err != nil {
		log.WarnContext(ctx, "hello payload cannot carry the document epoch; skipping MsgServerHello",
			"kind", kind, "roomID", roomID, "err", err)
		return nil, false
	}
	return payload, true
}

// makeAssignFrame builds the initial MsgAssignID frame the server
// sends to a new client. Wire shape: clientID(16) || msgType(1) ||
// (no payload). The presence of the assigned ID in the prefix is the
// assignment.
func makeAssignFrame(id [clientIDLen]byte) []byte {
	frame := make([]byte, frameOverhead)
	copy(frame[:clientIDLen], id[:])
	frame[clientIDLen] = byte(MsgAssignID)
	return frame
}
