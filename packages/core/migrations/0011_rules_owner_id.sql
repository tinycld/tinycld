-- ferrobase migration, format 1
-- up
DROP INDEX "ix_core_rules:owner";
CREATE INDEX "ix_core_rules:owner,id" ON "core_rules" ("owner", "id");
-- down
DROP INDEX "ix_core_rules:owner,id";
CREATE INDEX "ix_core_rules:owner" ON "core_rules" ("owner");
