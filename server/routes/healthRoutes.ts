import crypto from 'node:crypto';
import path from 'node:path';
import { Router, type CookieOptions, type Request } from 'express';
import { atomicWriteFile, readJsonFile } from '../utils/atomicFile.ts';

interface SmokePersistRecord {
  message: string;
  writtenAt: string;
  counter: number;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim() === 'https';
  }
  return req.secure;
}

export function createHealthRouter(dataDir: string): Router {
  const router = Router();
  const smokeFilePath = path.join(dataDir, '_smoke.json');

  router.get('/', (_req, res) => {
    res.json({
      status: 'ok',
      time: new Date().toISOString(),
    });
  });

  // DEV-ONLY: Temporary cookie round-trip smoke endpoints (removed after B1 confirmation)
  router.post('/cookie-smoke', (req, res) => {
    const requestedMode =
      typeof req.body?.mode === 'string' ? req.body.mode.toLowerCase() : 'auto';
    const isHttps = isHttpsRequest(req);

    const useNone =
      requestedMode === 'none' || (requestedMode !== 'lax' && isHttps);
    const sameSite: CookieOptions['sameSite'] = useNone ? 'none' : 'lax';
    const secure = useNone || isHttps;

    const baseOptions: CookieOptions = {
      path: '/',
      maxAge: 10 * 60 * 1000,
      sameSite,
      secure,
    };

    const httpOnlyToken = `smoke_${crypto.randomBytes(12).toString('hex')}`;
    const csrfToken = crypto.randomBytes(16).toString('hex');

    res.cookie('aams_smoke_http', httpOnlyToken, {
      ...baseOptions,
      httpOnly: true,
    });
    res.cookie('aams_csrf', csrfToken, {
      ...baseOptions,
      httpOnly: false,
    });

    res.json({
      ok: true,
      isHttps,
      modeRequested: requestedMode,
      cookieConfig: {
        sameSite,
        secure,
      },
      csrfToken,
    });
  });

  // DEV-ONLY: Reports which smoke cookies arrived back on GET
  router.get('/cookie-smoke', (req, res) => {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    res.json({
      ok: true,
      httpOnlyCookieArrived: Boolean(cookies.aams_smoke_http),
      csrfCookieArrived: Boolean(cookies.aams_csrf),
      cookieNamesReceived: Object.keys(cookies),
      csrfValueLength: cookies.aams_csrf ? cookies.aams_csrf.length : 0,
    });
  });

  // DEV-ONLY: Temporary disk persistence smoke endpoints (removed after B1 confirmation)
  router.post('/persist-smoke', async (_req, res, next) => {
    try {
      const prev = await readJsonFile<SmokePersistRecord | null>(smokeFilePath, null);
      const record: SmokePersistRecord = {
        message: 'B1 persistence smoke check',
        writtenAt: new Date().toISOString(),
        counter: (prev?.counter ?? 0) + 1,
      };
      await atomicWriteFile(smokeFilePath, JSON.stringify(record, null, 2));
      res.status(201).json({
        ok: true,
        file: '_smoke.json',
        record,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/persist-smoke', async (_req, res, next) => {
    try {
      const record = await readJsonFile<SmokePersistRecord | null>(smokeFilePath, null);
      res.json({
        ok: true,
        exists: record !== null,
        file: '_smoke.json',
        record,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
