import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { ingestRules, loadWorkerEnv, type Bindings, type WorkerEnv } from './env';
import { ingest } from './ingest';

/** A real 7-day payload for 3 channels after rule 1 is well under 1 MB. */
const MAX_INGEST_BYTES = 2 * 1024 * 1024;

type AppEnv = { Bindings: Bindings; Variables: { env: WorkerEnv } };

const app = new Hono<AppEnv>();

app.post(
  '/ingest',
  bodyLimit({ maxSize: MAX_INGEST_BYTES, onError: (c) => c.json({ error: 'payload too large' }, 413) }),
  async (c, next) => {
    const env = loadWorkerEnv(c.env);
    c.set('env', env);
    return bearerAuth<AppEnv>({ token: env.INGEST_SECRET })(c, next);
  },
  async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'body is not valid JSON' }, 400);
    }
    const result = await ingest(c.env.DB, body, ingestRules(c.get('env')), Date.now());
    if (!result.ok) return c.json({ error: result.error, issues: result.issues }, result.status);
    console.log(`ingest: received ${result.received}, stored ${result.stored}`, result.byKind);
    return c.json(result);
  },
);

app.notFound((c) => c.json({ error: 'not found' }, 404));

app.onError((err, c) => {
  // 401 from bearerAuth and similar expected rejections.
  if (err instanceof HTTPException) return err.getResponse();
  console.error(`Unhandled error on ${c.req.method} ${c.req.path}:`, err.message);
  return c.json({ error: 'internal error' }, 500);
});

export default app;
