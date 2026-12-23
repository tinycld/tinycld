-- ferrobase migration, format 1
-- up
CREATE TABLE "core_hidden_apps" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "package" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_hidden_apps:package" ON "core_hidden_apps" ("package");
CREATE INDEX "ix_core_hidden_apps:_seq" ON "core_hidden_apps" ("_seq");
CREATE TABLE "core_org_branding" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "brand_color" TEXT,
    "logo" TEXT CONSTRAINT "ck_core_org_branding_logo" CHECK (length("logo") = 26),
    "logo_crop" TEXT,
    "name" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_org_branding:_seq" ON "core_org_branding" ("_seq");
CREATE TABLE "core_terms_decisions" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "decided_at" INTEGER CONSTRAINT "ck_core_terms_decisions_decided_at" CHECK ("decided_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "decision" TEXT NOT NULL CONSTRAINT "ck_core_terms_decisions_decision" CHECK ("decision" IN ('accepted', 'declined')),
    "package" TEXT NOT NULL,
    "terms_version" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_terms_decisions:user" ON "core_terms_decisions" ("user");
CREATE INDEX "ix_core_terms_decisions:_seq" ON "core_terms_decisions" ("_seq");
-- down
-- This step loses the data of: core_hidden_apps, core_org_branding, core_terms_decisions
-- This step frees the files of: core/org_branding.logo
DROP TABLE "core_hidden_apps";
DROP TABLE "core_org_branding";
DROP TABLE "core_terms_decisions";
