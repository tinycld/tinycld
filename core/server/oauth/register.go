package oauth

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Register wires the OAuth authorization server into an app.
//
// Called from coreserver.RegisterSharedCore, so a standalone deployment and an
// org on a managed deployment get exactly the same endpoints — such an org
// must be able to authorize a CLI or a Zapier connection just like a
// self-hosted box. It takes any core.App, so another package's test can put
// its routes behind the real grant middleware.
func Register(app core.App) {
	bindGrantEnforcement(app)

	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		// Discovery. Unauthenticated by design: a client reads this before it
		// has any credential.
		e.Router.GET("/.well-known/oauth-authorization-server",
			func(re *core.RequestEvent) error { return handleMetadata(app, re) })

		// Device Authorization Grant (RFC 8628). Unauthenticated: the whole
		// point is that the device has no credential yet.
		e.Router.POST("/oauth/device",
			func(re *core.RequestEvent) error { return handleDeviceAuthorization(app, re) })

		// Token endpoint. Unauthenticated at the HTTP layer; the grant itself
		// (device_code / auth code + PKCE / refresh token) is the credential.
		e.Router.POST("/oauth/token",
			func(re *core.RequestEvent) error { return handleToken(app, re) })

		// Revocation (RFC 7009). Unauthenticated per spec — presenting the
		// token is sufficient authority to destroy it.
		e.Router.POST("/oauth/revoke",
			func(re *core.RequestEvent) error { return handleRevoke(app, re) })

		// Consent surfaces. These require a signed-in user: approval binds the
		// grant to whoever is authenticated in the browser.
		e.Router.GET("/oauth/authorize/info",
			func(re *core.RequestEvent) error { return handleAuthorizeInfo(app, re) })
		e.Router.POST("/oauth/authorize/approve",
			func(re *core.RequestEvent) error { return handleApproveDevice(app, re) })
		e.Router.POST("/oauth/authorize/deny",
			func(re *core.RequestEvent) error { return handleDenyDevice(app, re) })
		e.Router.POST("/oauth/authorize",
			func(re *core.RequestEvent) error { return handleAuthorize(app, re) })

		// Identity for integrations.
		e.Router.GET("/oauth/userinfo",
			func(re *core.RequestEvent) error { return handleUserinfo(app, re) })

		// Connected apps management. Session-authenticated, unlike
		// /oauth/revoke: the browser has no token to present, only the
		// grant's row id, so ownership is enforced against re.Auth instead.
		e.Router.POST("/oauth/grants/{id}/revoke",
			func(re *core.RequestEvent) error { return handleRevokeGrantByID(app, re) })

		// Client administration. Session-authenticated AND admin-gated, and
		// deliberately left in default-deny for an OAuth bearer (see
		// route_classification_test.go): these routes ARE the kill switch, so
		// a stolen access token must never reach them — it could otherwise
		// disable the clients that would detect it, or switch itself back on.
		e.Router.GET("/oauth/clients",
			func(re *core.RequestEvent) error { return handleListClients(app, re) })
		e.Router.POST("/oauth/clients/{id}/disabled",
			func(re *core.RequestEvent) error { return handleSetClientDisabled(app, re) })

		return e.Next()
	})
}
