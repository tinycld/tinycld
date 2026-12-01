// Package oauth is TinyCld's OAuth 2.1 authorization server.
//
// PocketBase is an OAuth2 *client* (social login); it issues nothing to third
// parties. This package supplies the other half: the Device Authorization
// Grant (RFC 8628) that the tinycld CLI uses, and Authorization Code + PKCE
// (RFC 7636) for integrations such as Zapier.
//
// Access tokens are ordinary PocketBase `auth`-type static tokens. That is
// deliberate: PocketBase's own loadAuthToken middleware resolves them and
// populates e.Auth, so every existing endpoint and collection rule keeps
// working with no per-endpoint changes. What OAuth adds on top is a grant
// record consulted on every request — which is the only way to revoke one
// device without rotating tokenKey and killing the user's web session too.
package oauth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Collection names this package owns.
const (
	clientsCollection = "oauth_clients"
	grantsCollection  = "oauth_grants"
)

// ScopeProfile is the baseline identity scope every grant gets. Every scope
// core defines is unprefixed and names a capability of the deployment itself;
// every other scope is "<package>:<capability>", registered by the package that
// owns it (see registry.go), so the catalog grows as packages are installed and
// core never names one.
const ScopeProfile = "profile"

// ScopeBackups lets a token create backups, read the ledger and start
// restores. It is core's own capability, not a package's: the archive spans
// the whole deployment. The role gate on each route still applies — admin to
// back up and read, owner to restore — so this scope widens nothing a signed-in
// session could not already do.
const ScopeBackups = "backups"

// ScopeForms lets a token manage forms, publish web forms and read or delete
// their submissions. Core's own: forms span every package that hosts one.
// The collection rules still apply (admin to write, admin to read
// submissions).
const ScopeForms = "forms"

// ScopeAutomation lets a token read and write rules, read their runs and the
// action catalog, and run or retry a rule. The collection rules still apply:
// only an admin writes an organization rule.
const ScopeAutomation = "automation"

// ScopeReports lets a token list the saved reports its user can open, and run
// or download one. Core's own: a report reads the collections of every
// package that registered a source. The scope alone gives no data: the report
// engine refuses a run that read a collection the token's other scopes do not
// let it read (reports.refuseTokenReads), and every row is still filtered by
// the user's own list rules.
const ScopeReports = "reports"

var (
	// ErrInvalidGrant covers a missing, malformed, or expired grant. Maps to 401.
	ErrInvalidGrant = errors.New("oauth: invalid grant")
	// ErrGrantRevoked is a grant explicitly revoked by the user. Maps to 401.
	ErrGrantRevoked = errors.New("oauth: grant revoked")
)

// ParseScopes splits a space-delimited scope string, dropping empties so
// "  a   b  " and "a b" parse identically.
func ParseScopes(s string) []string {
	return strings.Fields(s)
}

// HasScope reports whether granted contains want.
func HasScope(granted []string, want string) bool {
	for _, g := range granted {
		if g == want {
			return true
		}
	}
	return false
}

// signingKey derives a dedicated HMAC key for OAuth artifacts (device codes,
// authorization codes) from the _superusers auth-token secret.
//
// We never sign with the raw auth secret directly. A domain-separated subkey
// means an OAuth artifact's signature cannot be confused with a PocketBase
// auth token even though both are HS256. The _superusers secret is app-wide
// and stable across restarts, so every module derives the same key. The `:v1`
// suffix is the rotation seam: bump it to invalidate every outstanding
// artifact at once. Mirrors sharelink.signingKey.
func signingKey(app core.App) (string, error) {
	col, err := app.FindCachedCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		return "", fmt.Errorf("oauth: load superusers collection: %w", err)
	}
	base := col.AuthToken.Secret
	if base == "" {
		return "", errors.New("oauth: superusers auth token secret is empty")
	}
	mac := hmac.New(sha256.New, []byte(base))
	mac.Write([]byte("tinycld:oauth:v1"))
	return hex.EncodeToString(mac.Sum(nil)), nil
}
