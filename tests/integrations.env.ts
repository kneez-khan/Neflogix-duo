/**
 * Test environment. MUST be the first import of tests/integrations.test.ts: ES imports are hoisted,
 * so env assignments written in the test file itself would run AFTER lib/server/integrations/store.ts
 * has already chosen its database file, and the tests would write into the real data/integrations.db.
 */
process.env.INTEGRATIONS_DB_FILE = ":memory:";
process.env.INTEGRATIONS_WORKER = "off";
process.env.ARCHITECT_ENCRYPTION_KEY = "test-only-encryption-key-0123456789";
