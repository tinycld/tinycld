-- ferrobase migration, format 1
-- up
DROP INDEX "ix_core_rules:trigger_ref,enabled";
CREATE INDEX "ix_core_rules:trigger_ref,enabled,scope,owner,position,size,id" ON "core_rules" ("trigger_ref", "enabled", "scope", "owner", "position", "size", "id");
-- down
DROP INDEX "ix_core_rules:trigger_ref,enabled,scope,owner,position,size,id";
CREATE INDEX "ix_core_rules:trigger_ref,enabled" ON "core_rules" ("trigger_ref", "enabled");
