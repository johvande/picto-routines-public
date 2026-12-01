// Passkey ceremonies with the browser's own WebAuthn JSON helpers (no extra library).
// Passkeys are optional (ADR-0083 point 3): every failure here leaves the magic link.

export interface PasskeyBrowser {
  create(options: CredentialCreationOptions): Promise<unknown>;
  get(options: CredentialRequestOptions): Promise<unknown>;
  parseCreationOptions(json: unknown): PublicKeyCredentialCreationOptions;
  parseRequestOptions(json: unknown): PublicKeyCredentialRequestOptions;
}

interface PublicKeyCredentialJsonStatics {
  parseCreationOptionsFromJSON?: (json: unknown) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (json: unknown) => PublicKeyCredentialRequestOptions;
}

/** The browser's passkey support, or undefined when it lacks the WebAuthn JSON helpers. */
export function browserPasskeys(): PasskeyBrowser | undefined {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return undefined;
  const statics = window.PublicKeyCredential as unknown as PublicKeyCredentialJsonStatics;
  const { parseCreationOptionsFromJSON, parseRequestOptionsFromJSON } = statics;
  if (!parseCreationOptionsFromJSON || !parseRequestOptionsFromJSON) return undefined;
  return {
    create: (options) => navigator.credentials.create(options),
    get: (options) => navigator.credentials.get(options),
    parseCreationOptions: (json) => parseCreationOptionsFromJSON(json),
    parseRequestOptions: (json) => parseRequestOptionsFromJSON(json),
  };
}

function credentialJson(credential: unknown): unknown {
  if (typeof credential !== 'object' || credential === null) return undefined;
  const toJSON = (credential as { toJSON?: () => unknown }).toJSON;
  return typeof toJSON === 'function' ? toJSON.call(credential) : undefined;
}

async function ceremony(
  fetchImpl: typeof fetch,
  optionsPath: string,
  verifyPath: string,
  run: (json: unknown) => Promise<unknown>,
): Promise<boolean> {
  try {
    const optionsRes = await fetchImpl(optionsPath, { headers: { accept: 'application/json' } });
    if (!optionsRes.ok) return false;
    const response = credentialJson(await run(await optionsRes.json()));
    if (response === undefined) return false;
    const verifyRes = await fetchImpl(verifyPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ response }),
    });
    return verifyRes.ok;
  } catch {
    // Cancelled dialog, no authenticator, network error: the magic link still works.
    return false;
  }
}

/** Adds a passkey for the logged-in parent. */
export function addPasskey(browser: PasskeyBrowser, fetchImpl: typeof fetch = fetch) {
  return ceremony(
    fetchImpl,
    '/v1/auth/passkey/generate-register-options',
    '/v1/auth/passkey/verify-registration',
    (json) => browser.create({ publicKey: browser.parseCreationOptions(json) }),
  );
}

/** Logs in with a passkey; the API sets the session cookie. */
export function signInWithPasskey(browser: PasskeyBrowser, fetchImpl: typeof fetch = fetch) {
  return ceremony(
    fetchImpl,
    '/v1/auth/passkey/generate-authenticate-options',
    '/v1/auth/passkey/verify-authentication',
    (json) => browser.get({ publicKey: browser.parseRequestOptions(json) }),
  );
}
