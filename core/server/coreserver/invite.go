package coreserver

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"

	"net/http"
	"strings"
	"time"

	"tinycld.org/core/apierr"
	"tinycld.org/core/approutes"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/background"
	"tinycld.org/core/notify"
	"tinycld.org/core/offboard"
	"tinycld.org/core/readonly"
	"tinycld.org/core/usernames"
)

type inviteRequest struct {
	Username string `json:"username"`
	Email    string `json:"email"` // optional — the invite link is emailed here; also used for recovery
	Role     string `json:"role"`
}

func RegisterInviteEndpoint(app *pocketbase.PocketBase) {
	registerInviteEndpointCore(app)
}

func registerInviteEndpointCore(app core.App) {
	jobs := background.For(app, "coreserver")
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.POST("/api/invite-member", func(re *core.RequestEvent) error {
			return handleInviteMember(app, jobs, re)
		}).BindFunc(requireAuthCore)

		// Public (no auth): invited user reads invite info to preload the form.
		e.Router.GET("/api/accept-invite/{token}", func(re *core.RequestEvent) error {
			return handleGetAcceptInvite(app, re)
		})
		// Public (no auth): invited user submits their password.
		e.Router.POST("/api/accept-invite/{token}", func(re *core.RequestEvent) error {
			return handlePostAcceptInvite(app, re)
		})

		return e.Next()
	})
}

func requireAuthCore(re *core.RequestEvent) error {
	if re.Auth == nil {
		return re.UnauthorizedError("Authentication required", nil)
	}
	return re.Next()
}

// isOrgAdmin reports whether the given user holds an owner or admin role.
// Single-org: role is a field on the users record, so no membership lookup.
func isOrgAdmin(user *core.Record) bool {
	if user == nil {
		return false
	}
	role := user.GetString("role")
	return role == "owner" || role == "admin"
}

func handleInviteMember(app core.App, jobs *background.Jobs, re *core.RequestEvent) error {
	var req inviteRequest
	if err := json.NewDecoder(re.Request.Body).Decode(&req); err != nil {
		return re.BadRequestError("Invalid request body", err)
	}

	req.Username = strings.ToLower(strings.TrimSpace(req.Username))
	req.Email = strings.TrimSpace(req.Email)

	if req.Username == "" {
		return re.BadRequestError("username is required", nil)
	}
	if !usernames.Valid(req.Username) {
		return re.BadRequestError(
			"username must be 3-32 chars, lowercase letters, digits, dash or underscore", nil)
	}
	if usernames.Reserved(req.Username) {
		return re.BadRequestError("Usernames that start with "+usernames.TombstonePrefix+" are reserved", nil)
	}

	validRoles := map[string]bool{"admin": true, "member": true, "guest": true}
	if !validRoles[req.Role] {
		return re.BadRequestError("role must be admin, member, or guest", nil)
	}

	// Only an owner or admin may invite. Role lives on the caller's users record.
	if !isOrgAdmin(re.Auth) {
		return re.ForbiddenError("You must be an admin or owner", nil)
	}

	usersCollection, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return re.InternalServerError("Failed to find users collection", err)
	}

	var userRecord *core.Record
	isNewUser := false

	existing, _ := app.FindFirstRecordByFilter(
		"users", "username = {:u}", map[string]any{"u": req.Username})
	// A user deleted before deleting freed the username still holds it. The
	// deleted account must never get an invite link, which would bring it back.
	if existing != nil && offboard.IsOffboarded(existing) {
		return re.BadRequestError("This username belongs to a removed account", nil)
	}
	if existing != nil {
		userRecord = existing
	} else {
		isNewUser = true
	}

	// Existing user already has a role → they're already a member.
	if !isNewUser && userRecord.GetString("role") != "" {
		// An unverified user with a pending invite gets the invite resent.
		if !userRecord.GetBool("verified") {
			if err := invalidateExistingTokens(app, userRecord.Id); err != nil {
				return re.InternalServerError("Failed to invalidate old tokens", err)
			}
			token, err := mintInviteToken(app, userRecord, req.Role)
			if err != nil {
				return re.InternalServerError("Failed to mint invite token", err)
			}
			return re.JSON(http.StatusOK, map[string]any{
				"userId":    userRecord.Id,
				"inviteUrl": buildInviteURL(app, token),
				"isNew":     false,
				"resent":    true,
				"emailedTo": emailInvite(app, re.Auth.Id, userRecord, req.Role, token),
			})
		}
		return re.BadRequestError("User is already a member", nil)
	}

	// Create the user (if new) + set their role in a transaction so we don't
	// orphan a user without a role.
	var inviteToken string
	err = app.RunInTransaction(func(txApp core.App) error {
		if isNewUser {
			password, err := randomPassword(32)
			if err != nil {
				return err
			}

			newUser := core.NewRecord(usersCollection)
			newUser.Set("username", req.Username)
			if req.Email != "" {
				newUser.SetEmail(req.Email)
				newUser.Set("emailVisibility", true)
			}

			// Display name defaults to email-prefix when an email was provided,
			// otherwise to the username itself. The accept-invite step lets the
			// user override `name`.
			displayName := req.Username
			if req.Email != "" {
				if idx := strings.IndexByte(req.Email, '@'); idx >= 0 {
					displayName = req.Email[:idx]
				} else {
					displayName = req.Email
				}
			}
			newUser.Set("name", displayName)
			newUser.Set("verified", false)
			newUser.Set("role", req.Role)
			newUser.SetPassword(password)

			if err := txApp.Save(newUser); err != nil {
				return err
			}
			userRecord = newUser
		} else {
			userRecord.Set("role", req.Role)
			if err := txApp.Save(userRecord); err != nil {
				return err
			}
		}

		// Mint the invite token inside the same transaction so we don't end up
		// with a user but no token — the admin-delivered flow needs the URL in
		// the response.
		if isNewUser {
			token, err := mintInviteToken(txApp, userRecord, req.Role)
			if err != nil {
				return err
			}
			inviteToken = token
		}

		return nil
	})
	if err != nil {
		msg := err.Error()
		lower := strings.ToLower(msg)
		if strings.Contains(lower, "username") && strings.Contains(lower, "unique") {
			return re.BadRequestError("That username is already taken", err)
		}
		return apierr.Wrap(re, http.StatusBadRequest, "Failed to invite member", err)
	}

	// Existing verified users get a "you've been added" email (skipped for
	// demo inviters). New users get the invite link, emailed below when the
	// admin gave an address. The job runner holds the app's terminate until
	// each job ends, so neither reads a closed database.
	if !isNewUser && userRecord.GetBool("verified") && !IsDemoUser(app, re.Auth.Id) {
		jobs.Run("invite: existing member email", func(ctx context.Context) {
			sendExistingMemberEmail(ctx, app, userRecord, req.Role)
		})
	}

	userID, role := userRecord.Id, req.Role
	jobs.Run("invite notification", func(jobCtx context.Context) {
		ctx, cancel := context.WithTimeout(jobCtx, readonly.TailWait)
		defer cancel()
		notifyInvitedWhenWritable(ctx, app, userID, role)
	})

	resp := map[string]any{
		"userId": userRecord.Id,
		"isNew":  isNewUser,
	}
	if inviteToken != "" {
		resp["inviteUrl"] = buildInviteURL(app, inviteToken)
		resp["emailedTo"] = emailInvite(app, re.Auth.Id, userRecord, req.Role, inviteToken)
	}
	return re.JSON(http.StatusOK, resp)
}

const inviteNotifyDroppedMsg = "invite notification dropped: the server stayed read-only past the wait"

// notifyInvitedWhenWritable writes the invited user's notification for an
// invite already accepted, possibly just before the server went read-only;
// the row then waits for the mode to end, bounded by ctx (from the job
// runner: TailWait, or the app's terminate). ctx also ends the pushes. The
// emails need no wait: sending one writes nothing to the database.
func notifyInvitedWhenWritable(ctx context.Context, app core.App, userID, role string) {
	err := readonly.WhenWritable(ctx, app, func() error {
		// DeliverToUserContext logs its own failure, and a failed delivery
		// is not a read-only drop.
		_ = notify.DeliverToUserContext(ctx, app, notify.NotifyParams{
			UserID:  userID,
			Type:    "org_invite",
			Package: "core",
			Title:   "You were invited",
			Body:    fmt.Sprintf("You've been added as %s", role),
			URL:     "/",
		})
		return nil
	})
	if err != nil {
		srvLog.Warn(inviteNotifyDroppedMsg, "userID", userID, "err", err)
	}
}

// emailInvite sends the invite link to the invited user's email address, when
// the admin gave one, and returns the address it went to ("" when none was
// sent). A failed send does not fail the invite: the link is in the response
// either way, and the admin can still copy it or send it again from the panel.
// Demo inviters never send, as with every other invite email.
func emailInvite(app core.App, inviterID string, user *core.Record, role, token string) string {
	to := user.Email()
	if to == "" || IsDemoUser(app, inviterID) {
		return ""
	}
	if err := sendInviteEmailTo(app, to, user, role, token); err != nil {
		srvLog.Error("invite: failed to email the invite link", "to", to, "err", err)
		return ""
	}
	return to
}

func buildInviteURL(app core.App, token string) string {
	base := strings.TrimRight(app.Settings().Meta.AppURL, "/")
	return fmt.Sprintf("%s%s/%s", base, approutes.Href("accept-invite"), token)
}

func randomPassword(length int) (string, error) {
	bytes := make([]byte, length)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

// acceptInviteRequest is the POST body for /api/accept-invite/{token}.
type acceptInviteRequest struct {
	Password string `json:"password"`
	Name     string `json:"name"`
}

// errInviteWithdrawn refuses an invite whose user was removed: accepting it
// would bring the deleted account back.
var errInviteWithdrawn = errors.New("this invitation was withdrawn")

// findInviteToken looks up an invite token and validates it is unused and unexpired.
// Returns the token record and a zero-valued (statusCode, errMsg) on success,
// or (nil, non-zero status, message) on failure.
func findInviteToken(app core.App, token string) (*core.Record, int, string) {
	if len(token) != 64 {
		return nil, http.StatusNotFound, "invalid invitation link"
	}
	record, err := app.FindFirstRecordByFilter(
		"invite_tokens",
		"token = {:token}",
		map[string]any{"token": token},
	)
	if err != nil || record == nil {
		return nil, http.StatusNotFound, "invitation not found"
	}
	usedAt := record.GetDateTime("used_at")
	if !usedAt.IsZero() {
		return nil, http.StatusGone, "this invitation has already been used"
	}
	expiresAt := record.GetDateTime("expires_at")
	if !expiresAt.IsZero() && expiresAt.Time().Before(time.Now()) {
		return nil, http.StatusGone, "this invitation has expired"
	}
	return record, 0, ""
}

func handleGetAcceptInvite(app core.App, re *core.RequestEvent) error {
	token := re.Request.PathValue("token")
	record, status, msg := findInviteToken(app, token)
	if record == nil {
		return re.JSON(status, map[string]string{"error": msg})
	}

	user, err := app.FindRecordById("users", record.GetString("user"))
	if err != nil {
		return re.JSON(http.StatusNotFound, map[string]string{"error": "user not found"})
	}
	if offboard.IsOffboarded(user) {
		return re.JSON(http.StatusGone, map[string]string{"error": errInviteWithdrawn.Error()})
	}

	return re.JSON(http.StatusOK, map[string]any{
		"username": user.GetString("username"),
		"email":    user.GetString("email"),
		"role":     record.GetString("role"),
	})
}

func handlePostAcceptInvite(app core.App, re *core.RequestEvent) error {
	token := re.Request.PathValue("token")

	var body acceptInviteRequest
	if err := json.NewDecoder(re.Request.Body).Decode(&body); err != nil {
		return re.BadRequestError("Invalid request body", err)
	}
	if len(body.Password) < 8 {
		return re.BadRequestError("Password must be at least 8 characters", nil)
	}

	var username, email string
	err := app.RunInTransaction(func(txApp core.App) error {
		record, err := txApp.FindFirstRecordByFilter(
			"invite_tokens",
			"token = {:token}",
			map[string]any{"token": token},
		)
		if err != nil || record == nil {
			return fmt.Errorf("invitation not found")
		}
		if !record.GetDateTime("used_at").IsZero() {
			return fmt.Errorf("this invitation has already been used")
		}
		expiresAt := record.GetDateTime("expires_at")
		if !expiresAt.IsZero() && expiresAt.Time().Before(time.Now()) {
			return fmt.Errorf("this invitation has expired")
		}

		user, err := txApp.FindRecordById("users", record.GetString("user"))
		if err != nil {
			return fmt.Errorf("user not found")
		}
		if offboard.IsOffboarded(user) {
			return errInviteWithdrawn
		}

		user.SetPassword(body.Password)
		if body.Name != "" {
			user.Set("name", body.Name)
		}
		user.Set("verified", true)
		if err := txApp.Save(user); err != nil {
			return fmt.Errorf("save user: %w", err)
		}

		record.Set("used_at", time.Now().UTC().Format(time.RFC3339))
		if err := txApp.Save(record); err != nil {
			return fmt.Errorf("save token: %w", err)
		}

		username = user.GetString("username")
		email = user.GetString("email")
		return nil
	})
	if errors.Is(err, errInviteWithdrawn) {
		return re.JSON(http.StatusGone, map[string]string{"error": err.Error()})
	}
	if err != nil {
		return re.BadRequestError(err.Error(), err)
	}

	return re.JSON(http.StatusOK, map[string]string{
		"username": username,
		"email":    email,
	})
}
