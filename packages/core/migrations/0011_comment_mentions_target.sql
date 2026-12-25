-- ferrobase migration, format 1
-- up
CREATE INDEX "ix_core_comment_mentions:comment_collection,id" ON "core_comment_mentions" ("comment_collection", "id");
CREATE INDEX "ix_core_comment_mentions:target_collection,target_id,comment_collection,id" ON "core_comment_mentions" ("target_collection", "target_id", "comment_collection", "id");
-- down
DROP INDEX "ix_core_comment_mentions:target_collection,target_id,comment_collection,id";
DROP INDEX "ix_core_comment_mentions:comment_collection,id";
