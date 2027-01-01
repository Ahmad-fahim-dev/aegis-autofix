-- ARTEX integration rollback (reversible migration).
-- Every artex table is additive: dropping them in dependency order removes the
-- integration completely. The ONLY existing-table change is the nullable
-- Run.taskId column, reverted last. Run against a backup, not blind, and after
-- `bun run verify` is green on the reverted tree.
--
--   sqlite3 db/custom.db < scripts/artex-rollback.sql
--
-- Table order respects foreign keys (children first).

DROP TABLE IF EXISTS tool_approval;
DROP TABLE IF EXISTS worker_trace;
DROP TABLE IF EXISTS todolist_item;
DROP TABLE IF EXISTS exploration_anchor;
DROP TABLE IF EXISTS exploration_edge;
DROP TABLE IF EXISTS exploration_node;
DROP TABLE IF EXISTS task;
DROP TABLE IF EXISTS asset;
DROP TABLE IF EXISTS scope_rule;
DROP TABLE IF EXISTS program;

-- the nullable Run.link back to a task (safe: NULL on every pre-existing row)
-- SQLite has no DROP COLUMN in older builds; on a modern one use the line below,
-- otherwise recreate the runs table without task_id from a backup.
-- ALTER TABLE run DROP COLUMN task_id;
