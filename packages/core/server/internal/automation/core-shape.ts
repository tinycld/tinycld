// Generated. Do not edit. After a change of the schema or of `auth.roles`, write it again:
// pnpm exec vitest run packages/core/server/internal/automation/core-shape.test.ts -u
import type { SchemaShape } from '@tinycld/core/server/internal/automation/parts'

export const CORE_SHAPE: SchemaShape = {
    "core/comment_mentions": {
        "fields": {
            "comment_collection": {
                "type": "text"
            },
            "comment_id": {
                "type": "text"
            },
            "target_collection": {
                "type": "text"
            },
            "target_id": {
                "type": "text"
            },
            "mentioned_user": {
                "type": "relation",
                "target": "users"
            },
            "created_at": {
                "type": "date"
            }
        }
    },
    "core/form_submissions": {
        "fields": {
            "form": {
                "type": "relation",
                "target": "core/forms"
            },
            "publication": {
                "type": "relation",
                "target": "core/form_publications"
            },
            "answers": {
                "type": "json"
            },
            "client_id": {
                "type": "text"
            },
            "ip_hash": {
                "type": "text"
            },
            "user_agent": {
                "type": "text"
            },
            "created": {
                "type": "date"
            }
        }
    },
    "core/label_assignments": {
        "fields": {
            "label": {
                "type": "relation",
                "target": "core/labels"
            },
            "user": {
                "type": "relation",
                "target": "users"
            },
            "collection": {
                "type": "text"
            },
            "record_id": {
                "type": "text"
            }
        }
    },
    "core/labels": {
        "fields": {
            "name": {
                "type": "text"
            },
            "color": {
                "type": "text"
            },
            "scope": {
                "type": "select",
                "options": [
                    "shared",
                    "personal"
                ]
            },
            "user": {
                "type": "relation",
                "target": "users"
            }
        }
    },
    "users": {
        "fields": {
            "name": {
                "type": "text"
            },
            "role": {
                "type": "select",
                "hasReadRule": true,
                "options": [
                    "owner",
                    "admin",
                    "member",
                    "guest"
                ]
            },
            "email": {
                "type": "text",
                "hasReadRule": true
            },
            "username": {
                "type": "text",
                "hasReadRule": true
            },
            "email_verified": {
                "type": "boolean",
                "hasReadRule": true
            },
            "disabled": {
                "type": "boolean",
                "hasReadRule": true
            },
            "superuser": {
                "type": "boolean",
                "hasReadRule": true
            },
            "deleted": {
                "type": "boolean"
            },
            "demo_package": {
                "type": "text",
                "hasReadRule": true
            },
            "avatar": {
                "type": "file",
                "hasReadRule": true
            },
            "avatar_crop": {
                "type": "text",
                "hasReadRule": true
            },
            "avatar_color": {
                "type": "text",
                "hasReadRule": true
            },
            "avatar_emoji": {
                "type": "text",
                "hasReadRule": true
            },
            "metadata": {
                "type": "json",
                "hasReadRule": true
            }
        }
    }
}
