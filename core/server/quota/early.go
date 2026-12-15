package quota

import (
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
)

// multipartOverhead allows for the bytes of a multipart body that are not the
// file: the boundaries, part headers and the record's other fields.
const multipartOverhead = 1 << 20

const earlyRefusalMiddlewareID = "tinycldQuotaEarlyRefusal"

// bindEarlyRefusal refuses a record create or update on a quota source before
// its body is read, when the request is larger than the writer's headroom.
//
// The record hooks stay the authority: they see the true size and cover every
// write path. This middleware only saves the transfer. Without it, a member
// over their ceiling sends a whole multi-gigabyte file and only then gets the
// 413. It covers the records API, which is where large files arrive; other
// write paths still get the hook's refusal after the body is read.
func bindEarlyRefusal(app core.App, sources []Source, limits LimitsFunc) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.Bind(&hook.Handler[*core.RequestEvent]{
			Id: earlyRefusalMiddlewareID,
			// After the auth token is loaded, so the writer is known.
			Priority: apis.DefaultBodyLimitMiddlewarePriority + 1,
			Func: func(re *core.RequestEvent) error {
				if err := refuseEarly(re, sources, limits); err != nil {
					return err
				}
				return re.Next()
			},
		})
		return e.Next()
	})
}

func refuseEarly(re *core.RequestEvent, sources []Source, limits LimitsFunc) error {
	method := re.Request.Method
	if method != http.MethodPost && method != http.MethodPatch {
		return nil
	}
	// A small body cannot do much harm, and the record hook still checks it;
	// skipping it spares a rename or a metadata edit the usage sums.
	if re.Request.ContentLength >= 0 && re.Request.ContentLength <= multipartOverhead {
		return nil
	}
	collection, recordID, ok := recordsPath(re.Request.URL.Path)
	if !ok {
		return nil
	}
	src, ok := sourceFor(re.App, sources, collection)
	if !ok {
		return nil
	}
	lim := limits(re.App)
	if lim.PerOrg <= 0 && lim.PerUser <= 0 {
		return nil
	}

	// A create's owner is in the body, which is not read yet. The access rules
	// make the writer the owner of what they create, so the writer stands in.
	ownerID := ""
	if re.Auth != nil {
		ownerID = re.Auth.Id
	}
	h, err := HeadroomFor(re.App, sources, lim, ownerID, src.OwnerField != "")
	if err != nil {
		return err
	}
	if !h.Limited {
		return nil
	}

	budget := h.Available + multipartOverhead
	// An update is charged only for its growth, so the bytes the record holds
	// now are freed by the write.
	if method == http.MethodPatch && recordID != "" {
		if record, err := re.App.FindRecordById(src.Collection, recordID); err == nil {
			budget += int64(record.GetInt(src.SizeField))
		}
	}

	if re.Request.ContentLength > budget {
		return apiErr(src.Collection, ownerID, &ExceededError{
			Scope: h.Scope, Used: h.Used, Limit: h.Limit, Requested: re.Request.ContentLength,
		})
	}
	// A body with no declared length is cut off at the budget instead.
	if re.Request.ContentLength < 0 {
		re.Request.Body = http.MaxBytesReader(re.Response, re.Request.Body, budget)
	}
	return nil
}

// recordsPath matches /api/collections/{collection}/records and
// /api/collections/{collection}/records/{id}.
func recordsPath(path string) (collection, recordID string, ok bool) {
	rest, found := strings.CutPrefix(path, "/api/collections/")
	if !found {
		return "", "", false
	}
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) < 2 || len(parts) > 3 || parts[0] == "" || parts[1] != "records" {
		return "", "", false
	}
	if len(parts) == 3 {
		recordID = parts[2]
	}
	return parts[0], recordID, true
}

// sourceFor finds the source for a collection given by name or id, as the
// records API accepts either.
func sourceFor(app core.App, sources []Source, nameOrID string) (Source, bool) {
	col, err := app.FindCachedCollectionByNameOrId(nameOrID)
	if err != nil {
		return Source{}, false
	}
	for _, src := range sources {
		if src.Collection == col.Name {
			return src, true
		}
	}
	return Source{}, false
}

// HeadroomResponse is the signed-in user's room left for files they own.
// AvailableBytes is meaningful only when Limited is true.
type HeadroomResponse struct {
	Limited        bool   `json:"limited"`
	AvailableBytes int64  `json:"availableBytes"`
	Scope          string `json:"scope,omitempty"`
}

// bindHeadroomEndpoint serves GET /api/storage-headroom, so a client can
// refuse a file that will not fit before it sends a byte of it.
//
// Any signed-in user may read their own figure. It names no other user and
// shows the org ceiling only as the room it leaves this user.
func bindHeadroomEndpoint(app core.App, sources []Source, limits LimitsFunc) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.GET("/api/storage-headroom", func(re *core.RequestEvent) error {
			h, err := HeadroomFor(re.App, sources, limits(re.App), re.Auth.Id, true)
			if err != nil {
				return re.InternalServerError("Failed to compute storage headroom", err)
			}
			return re.JSON(http.StatusOK, HeadroomResponse{
				Limited:        h.Limited,
				AvailableBytes: h.Available,
				Scope:          h.Scope,
			})
		}).Bind(apis.RequireAuth())
		return e.Next()
	})
}
