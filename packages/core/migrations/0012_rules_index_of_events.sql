-- ferrobase migration, format 1
-- up
DROP INDEX "ix_core_rules:trigger_ref,enabled";
CREATE INDEX "ix_core_rules:trigger_ref,enabled,scope,owner,position,id" ON "core_rules" ("trigger_ref", "enabled", "scope", "owner", "position", "id");
-- down
DROP INDEX "ix_core_rules:trigger_ref,enabled,scope,owner,position,id";
CREATE INDEX "ix_core_rules:trigger_ref,enabled" ON "core_rules" ("trigger_ref", "enabled");
