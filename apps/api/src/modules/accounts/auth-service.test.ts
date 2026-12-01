import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { LoginRequiredError, createFakeAuthService, type AuthService } from './index.js';

const parent = {
  id: 'user-1',
  email: 'ouder@example.org',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  lastLoginAt: null,
};

// How another module guards a route: requireLogin throws a 401 error Fastify understands.
function appWith(service: AuthService) {
  const app = Fastify();
  app.get('/v1/routines', async (request, reply) => {
    const user = await service.requireLogin(request, reply);
    return { owner: user.id };
  });
  return app;
}

describe('AuthService.requireLogin', () => {
  it('lets a logged-in parent through', async () => {
    const res = await appWith(createFakeAuthService(parent)).inject('/v1/routines');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ owner: 'user-1' });
  });

  it('answers 401 without a login', async () => {
    const res = await appWith(createFakeAuthService(null)).inject('/v1/routines');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'login-required' });
  });

  it('throws LoginRequiredError with status 401', async () => {
    const error = await createFakeAuthService(null)
      .requireLogin({} as never)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LoginRequiredError);
    expect((error as LoginRequiredError).statusCode).toBe(401);
  });
});
