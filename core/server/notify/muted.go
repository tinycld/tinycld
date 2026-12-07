package notify

import "ganigeorgiev.com/pocketbase/pocketbase/core"

// IsMuted reports whether the user turned notifications of notifType off.
//
// DeliverToUser applies this check itself. A package that writes a
// notification some other way (a silent row with no push, say) asks it too,
// so the user's switch means the same on every path.
func IsMuted(app core.App, userID, notifType string) bool {
	return isNotificationMuted(app, userID, notifType)
}
