import Fastify, { type FastifyInstance } from 'fastify';
import { checkDependencies, type DependencyChecker } from './health/dependencies.js';
import {
  registerAccountUnavailable,
  registerAiSettingsUnavailable,
  registerAuthUnavailable,
  registerChildrenUnavailable,
  registerPdfRoutes,
  registerPdfsUnavailable,
  registerPhotoRoutes,
  registerPhotosUnavailable,
  registerPrivacySettingsUnavailable,
  type Accounts,
  type PdfRoutesOptions,
  type PhotoRoutesOptions,
} from './modules/accounts/index.js';
import {
  registerRoutineRoutes,
  registerRoutinesUnavailable,
  type RoutineRoutesOptions,
} from './modules/routines/index.js';
import {
  registerSttRoutes,
  registerSttUnavailable,
  type SttRoutesOptions,
} from './modules/stt/index.js';
import {
  registerCreditsRoutes,
  registerSymbolPickerRoutes,
  type CreditsSource,
  type SymbolPickerSource,
} from './modules/symbols/index.js';

export interface AppOptions {
  /** Login (accounts module); without it the /v1/auth routes answer 503. */
  accounts?: Accounts;
  dependencyCheckers?: readonly DependencyChecker[];
  healthTimeoutMs?: number;
  /** Credits page data; without it GET /v1/credits answers 503. */
  credits?: CreditsSource;
  /** Symbol picker data (S-23); without it GET /v1/symbols/picker answers 503. */
  symbolPicker?: SymbolPickerSource;
  /** Voice upload (S-27); without it POST /v1/stt/transcriptions answers 503. */
  stt?: SttRoutesOptions;
  /**
   * Routine drafts, symbol picks (S-22) and edits (S-23); without them the routes answer 503.
   * server.ts builds them with composeRoutines (compose-routines.ts).
   */
  routines?: RoutineRoutesOptions;
  /**
   * Parent photos (S-26): upload, list, delete and the signed file URL. Without them (no login
   * or no private bucket) the photo routes answer 503.
   */
  photos?: PhotoRoutesOptions;
  /**
   * Stored PDFs (S-25): list, delete and the signed file URL. Without them (no login or no
   * private bucket) the stored PDF routes answer 503.
   */
  pdfs?: PdfRoutesOptions;
  /**
   * Trust X-Forwarded-* from the staging reverse proxy (PICTO_TRUST_PROXY=1). Off unless the
   * process sets it: the API port is not published, so only that proxy can set the headers.
   */
  trustProxy?: boolean;
}

/** Sent with every API answer unless the route set the header itself. */
export const API_SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
} as const;

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: false, trustProxy: options.trustProxy === true });
  const checkers = options.dependencyCheckers ?? [];

  // Security headers on every answer (docs/security-review.md, H-1). The API sends JSON and
  // files, never pages, so it needs no CSP of its own; the web server sets that for the app.
  // A route's own value wins (the photo and PDF routes set nosniff themselves).
  app.addHook('onSend', (_request, reply, payload, done) => {
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
      if (!reply.hasHeader(name)) void reply.header(name, value);
    }
    done(null, payload);
  });

  app.get('/health', () => ({ status: 'ok' }));

  // 200 when every dependency is up, 503 otherwise.
  app.get('/health/dependencies', async (_req, reply) => {
    const report = await checkDependencies(checkers, { timeoutMs: options.healthTimeoutMs });
    return reply.code(report.status === 'ok' ? 200 : 503).send(report);
  });

  registerCreditsRoutes(app, options.credits);
  registerSymbolPickerRoutes(app, options.symbolPicker);
  if (options.accounts) options.accounts.registerRoutes(app);
  else {
    registerAuthUnavailable(app);
    registerChildrenUnavailable(app);
    registerPrivacySettingsUnavailable(app);
    registerAiSettingsUnavailable(app);
    registerAccountUnavailable(app);
  }
  if (options.stt) registerSttRoutes(app, options.stt);
  else registerSttUnavailable(app);
  if (options.routines) registerRoutineRoutes(app, options.routines);
  else registerRoutinesUnavailable(app);
  if (options.photos) registerPhotoRoutes(app, options.photos);
  else registerPhotosUnavailable(app);
  if (options.pdfs) registerPdfRoutes(app, options.pdfs);
  else registerPdfsUnavailable(app);

  return app;
}
