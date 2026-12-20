-- Migration 001: add the 'candidate' user role.
--
-- For existing databases created before candidate accounts existed: their
-- users table carries a CHECK constraint that only allows 'recruiter' and
-- 'employee'. The original inline CHECK was auto-named users_role_check by
-- PostgreSQL, and fresh schemas (db/init.sql, backend ensureSchemaAndSeed)
-- now declare that name explicitly, so replacing the constraint under the
-- same name works for both old and new databases.
--
-- Idempotent: safe to run repeatedly. The backend also applies this same
-- drop-and-recreate at startup (ensureSchemaAndSeed in
-- backend-node/src/db/pool.ts), so running this file manually is optional
-- for deployments that prefer explicit migrations.
--
-- Note: if an operator renamed the original role constraint by hand, drop
-- that constraint first; this script only manages users_role_check.

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('recruiter', 'employee', 'candidate'));
