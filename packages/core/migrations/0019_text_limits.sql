-- ferrobase migration, format 1
-- up
CREATE TABLE "_new_core_hidden_apps" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "package" TEXT NOT NULL CONSTRAINT "ck_core_hidden_apps_package" CHECK (octet_length("package") <= 400),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_hidden_apps" ("id", "package", "_version", "_seq")
SELECT "id", "package", "_version", "_seq" FROM "core_hidden_apps";
DROP TABLE "core_hidden_apps";
ALTER TABLE "_new_core_hidden_apps" RENAME TO "core_hidden_apps";
CREATE UNIQUE INDEX "ix_core_hidden_apps:package" ON "core_hidden_apps" ("package");
CREATE INDEX "ix_core_hidden_apps:_seq" ON "core_hidden_apps" ("_seq");
CREATE TABLE "_new_core_org_branding" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "brand_color" TEXT CONSTRAINT "ck_core_org_branding_brand_color" CHECK (octet_length("brand_color") <= 64),
    "logo" TEXT CONSTRAINT "ck_core_org_branding_logo" CHECK (length("logo") = 26),
    "logo_crop" TEXT CONSTRAINT "ck_core_org_branding_logo_crop" CHECK (octet_length("logo_crop") <= 1024),
    "name" TEXT CONSTRAINT "ck_core_org_branding_name" CHECK (octet_length("name") <= 1024),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_org_branding" ("id", "brand_color", "logo", "logo_crop", "name", "_version", "_seq")
SELECT "id", "brand_color", "logo", "logo_crop", "name", "_version", "_seq" FROM "core_org_branding";
DROP TABLE "core_org_branding";
ALTER TABLE "_new_core_org_branding" RENAME TO "core_org_branding";
CREATE INDEX "ix_core_org_branding:_seq" ON "core_org_branding" ("_seq");
CREATE TABLE "_new_core_settings" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL CONSTRAINT "ck_core_settings_app" CHECK (octet_length("app") <= 400),
    "name" TEXT NOT NULL CONSTRAINT "ck_core_settings_name" CHECK (octet_length("name") <= 400),
    "value" TEXT CONSTRAINT "ck_core_settings_value" CHECK (json_valid("value")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_settings" ("id", "app", "name", "value", "_version", "_seq")
SELECT "id", "app", "name", "value", "_version", "_seq" FROM "core_settings";
DROP TABLE "core_settings";
ALTER TABLE "_new_core_settings" RENAME TO "core_settings";
CREATE UNIQUE INDEX "ix_core_settings:app,name" ON "core_settings" ("app", "name");
CREATE INDEX "ix_core_settings:_seq" ON "core_settings" ("_seq");
CREATE TABLE "_new_core_terms_decisions" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "decided_at" INTEGER CONSTRAINT "ck_core_terms_decisions_decided_at" CHECK ("decided_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "decision" TEXT NOT NULL CONSTRAINT "ck_core_terms_decisions_decision" CHECK ("decision" IN ('accepted', 'declined')),
    "package" TEXT NOT NULL CONSTRAINT "ck_core_terms_decisions_package" CHECK (octet_length("package") <= 400),
    "terms_version" TEXT NOT NULL CONSTRAINT "ck_core_terms_decisions_terms_version" CHECK (octet_length("terms_version") <= 50),
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_terms_decisions" ("id", "decided_at", "decision", "package", "terms_version", "user", "_version", "_seq")
SELECT "id", "decided_at", "decision", "package", "terms_version", "user", "_version", "_seq" FROM "core_terms_decisions";
DROP TABLE "core_terms_decisions";
ALTER TABLE "_new_core_terms_decisions" RENAME TO "core_terms_decisions";
CREATE INDEX "ix_core_terms_decisions:user" ON "core_terms_decisions" ("user");
CREATE INDEX "ix_core_terms_decisions:_seq" ON "core_terms_decisions" ("_seq");
CREATE TABLE "_new_core_user_preferences" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL CONSTRAINT "ck_core_user_preferences_app" CHECK (octet_length("app") <= 400),
    "name" TEXT NOT NULL CONSTRAINT "ck_core_user_preferences_name" CHECK (octet_length("name") <= 400),
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "value" TEXT CONSTRAINT "ck_core_user_preferences_value" CHECK (json_valid("value")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_user_preferences" ("id", "app", "name", "user", "value", "_version", "_seq")
SELECT "id", "app", "name", "user", "value", "_version", "_seq" FROM "core_user_preferences";
DROP TABLE "core_user_preferences";
ALTER TABLE "_new_core_user_preferences" RENAME TO "core_user_preferences";
CREATE UNIQUE INDEX "ix_core_user_preferences:user,app,name" ON "core_user_preferences" ("user", "app", "name");
CREATE INDEX "ix_core_user_preferences:_seq" ON "core_user_preferences" ("_seq");
-- down
CREATE TABLE "_new_core_hidden_apps" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "package" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_hidden_apps" ("id", "package", "_version", "_seq")
SELECT "id", "package", "_version", "_seq" FROM "core_hidden_apps";
DROP TABLE "core_hidden_apps";
ALTER TABLE "_new_core_hidden_apps" RENAME TO "core_hidden_apps";
CREATE INDEX "ix_core_hidden_apps:_seq" ON "core_hidden_apps" ("_seq");
CREATE UNIQUE INDEX "ix_core_hidden_apps:package" ON "core_hidden_apps" ("package");
CREATE TABLE "_new_core_org_branding" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "brand_color" TEXT,
    "logo" TEXT CONSTRAINT "ck_core_org_branding_logo" CHECK (length("logo") = 26),
    "logo_crop" TEXT,
    "name" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_org_branding" ("id", "brand_color", "logo", "logo_crop", "name", "_version", "_seq")
SELECT "id", "brand_color", "logo", "logo_crop", "name", "_version", "_seq" FROM "core_org_branding";
DROP TABLE "core_org_branding";
ALTER TABLE "_new_core_org_branding" RENAME TO "core_org_branding";
CREATE INDEX "ix_core_org_branding:_seq" ON "core_org_branding" ("_seq");
CREATE TABLE "_new_core_settings" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "value" TEXT CONSTRAINT "ck_core_settings_value" CHECK (json_valid("value")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_settings" ("id", "app", "name", "value", "_version", "_seq")
SELECT "id", "app", "name", "value", "_version", "_seq" FROM "core_settings";
DROP TABLE "core_settings";
ALTER TABLE "_new_core_settings" RENAME TO "core_settings";
CREATE INDEX "ix_core_settings:_seq" ON "core_settings" ("_seq");
CREATE UNIQUE INDEX "ix_core_settings:app,name" ON "core_settings" ("app", "name");
CREATE TABLE "_new_core_terms_decisions" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "decided_at" INTEGER CONSTRAINT "ck_core_terms_decisions_decided_at" CHECK ("decided_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "decision" TEXT NOT NULL CONSTRAINT "ck_core_terms_decisions_decision" CHECK ("decision" IN ('accepted', 'declined')),
    "package" TEXT NOT NULL,
    "terms_version" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_terms_decisions" ("id", "decided_at", "decision", "package", "terms_version", "user", "_version", "_seq")
SELECT "id", "decided_at", "decision", "package", "terms_version", "user", "_version", "_seq" FROM "core_terms_decisions";
DROP TABLE "core_terms_decisions";
ALTER TABLE "_new_core_terms_decisions" RENAME TO "core_terms_decisions";
CREATE INDEX "ix_core_terms_decisions:_seq" ON "core_terms_decisions" ("_seq");
CREATE INDEX "ix_core_terms_decisions:user" ON "core_terms_decisions" ("user");
CREATE TABLE "_new_core_user_preferences" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "value" TEXT CONSTRAINT "ck_core_user_preferences_value" CHECK (json_valid("value")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_user_preferences" ("id", "app", "name", "user", "value", "_version", "_seq")
SELECT "id", "app", "name", "user", "value", "_version", "_seq" FROM "core_user_preferences";
DROP TABLE "core_user_preferences";
ALTER TABLE "_new_core_user_preferences" RENAME TO "core_user_preferences";
CREATE INDEX "ix_core_user_preferences:_seq" ON "core_user_preferences" ("_seq");
CREATE UNIQUE INDEX "ix_core_user_preferences:user,app,name" ON "core_user_preferences" ("user", "app", "name");
