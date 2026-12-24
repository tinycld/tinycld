-- ferrobase migration, format 1
-- up
DROP INDEX "ix_core_rules:owner";
CREATE INDEX "ix_core_rules:owner,scope,enabled,id" ON "core_rules" ("owner", "scope", "enabled", "id");
-- down
DROP INDEX "ix_core_rules:owner,scope,enabled,id";
CREATE INDEX "ix_core_rules:owner" ON "core_rules" ("owner");
