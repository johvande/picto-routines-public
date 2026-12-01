// Our additions to Better Auth's magic link plugin, as a small Better Auth plugin:
// - POST /magic-link/lookup: which address a pending link is for, without using it. The
//   finish page shows it before the parent presses the button. Own rate limit bucket.
// - Every link request first deletes expired rows from auth_verification, so a link nobody
//   used does not keep its email address around (PRV-05, data minimisation).
import { createHash } from 'node:crypto';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, createAuthMiddleware } from 'better-auth/api';
import { MAGIC_LINK_RATE_LIMIT } from './settings.js';

/** Same as Better Auth's `storeToken: "hashed"`: SHA-256, base64url without padding. */
const hashedIdentifier = (token: string) =>
  `magic-link:${createHash('sha256').update(token).digest('base64url')}`;

function pendingEmail(value: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const record = parsed as Record<string, unknown>;
    return record['type'] === 'magic-link' && typeof record['email'] === 'string'
      ? record['email']
      : undefined;
  } catch {
    return undefined;
  }
}

export const LOOKUP_PATH = '/magic-link/lookup';

export function pictoMagicLinkExtras(): BetterAuthPlugin {
  return {
    id: 'picto-magic-link-extras',
    endpoints: {
      pictoMagicLinkLookup: createAuthEndpoint(LOOKUP_PATH, { method: 'POST' }, async (ctx) => {
        const body: unknown = ctx.body;
        const token =
          typeof body === 'object' && body !== null
            ? (body as Record<string, unknown>)['token']
            : undefined;
        if (typeof token !== 'string' || token === '') throw new APIError('BAD_REQUEST');
        const pending = await ctx.context.internalAdapter.findVerificationValue(
          hashedIdentifier(token),
        );
        const email = pending ? pendingEmail(pending.value) : undefined;
        if (!pending || !email || new Date(pending.expiresAt).getTime() <= Date.now()) {
          throw new APIError('BAD_REQUEST');
        }
        return ctx.json({ email });
      }),
    },
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/sign-in/magic-link',
          handler: createAuthMiddleware(async (ctx) => {
            await ctx.context.adapter.deleteMany({
              model: 'verification',
              where: [{ field: 'expiresAt', operator: 'lt', value: new Date() }],
            });
          }),
        },
      ],
    },
    rateLimit: [{ pathMatcher: (path) => path === LOOKUP_PATH, ...MAGIC_LINK_RATE_LIMIT }],
  };
}
