-- ferrobase migration, format 1
-- up
CREATE TABLE "core_settings" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "value" TEXT CONSTRAINT "ck_core_settings_value" CHECK (json_valid("value")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_settings:app,name" ON "core_settings" ("app", "name");
CREATE INDEX "ix_core_settings:_seq" ON "core_settings" ("_seq");
CREATE TABLE "core_user_preferences" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "value" TEXT CONSTRAINT "ck_core_user_preferences_value" CHECK (json_valid("value")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_user_preferences:user,app,name" ON "core_user_preferences" ("user", "app", "name");
CREATE INDEX "ix_core_user_preferences:_seq" ON "core_user_preferences" ("_seq");
-- down
-- This step loses the data of: core_settings, core_user_preferences
DROP TABLE "core_settings";
DROP TABLE "core_user_preferences";
