import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { generateSessionToken } from './utils/crypto.js';
import { loadEnv } from './utils/env.js';
import { addDaysIso } from './utils/rulesEngine.js';
import { getDb, getDbPath } from './db/connection.js';
import { getFullDatabaseSnapshot, mapUserRow } from './db/repository.js';
import { initSchema } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { HttpError, resolveActor } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { employeeAndVendorRouter } from './routes/employeeAndVendor.js';
import { financeRouter } from './routes/finance.js';
import { onboardingRouter } from './routes/onboarding.js';
import { orgAdminRouter } from './routes/orgAdmin.js';
import { platformRouter } from './routes/platform.js';
import { publicRouter } from './routes/public.js';
import { treasuryRouter } from './routes/treasury.js';
import { startExpiryScheduler } from './services/refundService.js';
import { subscriptionsRouter } from './routes/subscriptions.js';

loadEnv();

export function createApp() {
  const db = getDb();
  initSchema(db);
  seedDatabase(db);

  const app = express();
  const corsOrigin = process.env.CORS_ORIGIN || '*';
  app.use(cors({ origin: corsOrigin }));
  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      },
    })
  );

  app.get('/', (_req, res) => {
    res.json({
      service: 'rupee-vault-backend',
      status: 'ok',
      health: '/api/health',
      database: getDbPath(),
    });
  });

  app.get('/api/health', (_req, res) => {
    const counts = {
      orgs: (db.prepare('SELECT COUNT(*) AS c FROM orgs').get() as { c: number }).c,
      users: (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c,
      policies: (db.prepare('SELECT COUNT(*) AS c FROM policies').get() as { c: number }).c,
      transactions: (db.prepare('SELECT COUNT(*) AS c FROM transactions').get() as { c: number }).c,
    };
    res.json({
      status: 'ok',
      database: 'sqlite',
      dbPath: getDbPath(),
      counts,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/onboarding', onboardingRouter);

  app.get('/api/bootstrap', (req, res, next) => {
    try {
      const actor = resolveActor(db, req);
      res.json({ data: getFullDatabaseSnapshot(db, actor) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/demo/reset', (req, res, next) => {
    try {
      const actor = resolveActor(db, req);
      seedDatabase(db, { forceReset: true });
      const refreshedRow =
        (db.prepare('SELECT * FROM users WHERE id = ?').get(actor.id) as any) ||
        (db.prepare('SELECT * FROM users WHERE role = ? LIMIT 1').get(actor.role) as any) ||
        (db.prepare('SELECT * FROM users LIMIT 1').get() as any);
      const nextUser = mapUserRow(refreshedRow);
      const newToken = generateSessionToken();
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO sessions (token, user_id, org_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).run(newToken, nextUser.id, nextUser.orgId, now, addDaysIso(7));

      res.json({
        data: {
          ...getFullDatabaseSnapshot(db, nextUser),
          session: { user: nextUser, orgId: nextUser.orgId, token: newToken },
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/platform', platformRouter);
  app.use('/api/treasury', treasuryRouter);
  app.use('/api/subscriptions', subscriptionsRouter);
  app.use('/api', orgAdminRouter);
  app.use('/api', financeRouter);
  app.use('/api', employeeAndVendorRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    console.error('[API Error]', err);
    res.status(500).json({ error: message });
  });

  return app;
}

const currentFile = fileURLToPath(import.meta.url);
const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(currentFile).toLowerCase();

if (isMainModule || process.env.RUPEE_VAULT_START_SERVER === 'true') {
  const port = Number(process.env.PORT) || 4000;
  const app = createApp();
  const scheduler = startExpiryScheduler(getDb());
  app.listen(port, () => {
    console.log(`Rupee Vault backend listening on http://localhost:${port}`);
    console.log(`SQLite database: ${getDbPath()}`);
    console.log('Automatic policy-expiry refund scheduler: running');
  });
  process.on('SIGINT', () => scheduler.stop());
  process.on('SIGTERM', () => scheduler.stop());
}
