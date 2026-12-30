-- ferrobase migration, format 1
-- up
CREATE TABLE "_new_core_settings" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL CONSTRAINT "ck_core_settings_app" CHECK (octet_length("app") <= 400),
    "name" TEXT NOT NULL CONSTRAINT "ck_core_settings_name" CHECK (octet_length("name") <= 400),
    "value" TEXT CONSTRAINT "ck_core_settings_value" CHECK (json_valid("value") AND octet_length("value") <= 65536),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_settings" ("id", "app", "name", "value", "_version", "_seq")
SELECT "id", "app", "name", "value", "_version", "_seq" FROM "core_settings";
DROP TABLE "core_settings";
ALTER TABLE "_new_core_settings" RENAME TO "core_settings";
CREATE UNIQUE INDEX "ix_core_settings:app,name" ON "core_settings" ("app", "name");
CREATE INDEX "ix_core_settings:_seq" ON "core_settings" ("_seq");
CREATE TABLE "_new_core_user_preferences" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL CONSTRAINT "ck_core_user_preferences_app" CHECK (octet_length("app") <= 400),
    "name" TEXT NOT NULL CONSTRAINT "ck_core_user_preferences_name" CHECK (octet_length("name") <= 400),
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "value" TEXT CONSTRAINT "ck_core_user_preferences_value" CHECK (json_valid("value") AND octet_length("value") <= 16384),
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
-- This step loses the data of: core_settings.value, core_user_preferences.value
-- This step reads text that is valid JSON as JSON, not as a string: core_settings.value, core_user_preferences.value
CREATE TABLE "_new_core_settings" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL CONSTRAINT "ck_core_settings_app" CHECK (octet_length("app") <= 400),
    "name" TEXT NOT NULL CONSTRAINT "ck_core_settings_name" CHECK (octet_length("name") <= 400),
    "value" TEXT CONSTRAINT "ck_core_settings_value" CHECK (json_valid("value")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_settings" ("id", "app", "name", "value", "_version", "_seq")
SELECT "id", "app", "name", CASE WHEN "value" IS NULL THEN NULL WHEN json_valid("value") THEN "value" ELSE json_quote("value") END, "_version", "_seq" FROM "core_settings";
DROP TABLE "core_settings";
ALTER TABLE "_new_core_settings" RENAME TO "core_settings";
CREATE INDEX "ix_core_settings:_seq" ON "core_settings" ("_seq");
CREATE UNIQUE INDEX "ix_core_settings:app,name" ON "core_settings" ("app", "name");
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
SELECT "id", "app", "name", "user", CASE WHEN "value" IS NULL THEN NULL WHEN json_valid("value") THEN "value" ELSE json_quote("value") END, "_version", "_seq" FROM "core_user_preferences";
DROP TABLE "core_user_preferences";
ALTER TABLE "_new_core_user_preferences" RENAME TO "core_user_preferences";
CREATE INDEX "ix_core_user_preferences:_seq" ON "core_user_preferences" ("_seq");
CREATE UNIQUE INDEX "ix_core_user_preferences:user,app,name" ON "core_user_preferences" ("user", "app", "name");
