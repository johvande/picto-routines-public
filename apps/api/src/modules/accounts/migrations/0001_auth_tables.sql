-- Login tables of the accounts module (S-19, ADR-0083). Columns, types, keys and indexes
-- are exactly what Better Auth 1.7.14 generates for PostgreSQL with the magic link and
-- passkey plugins, the auth_* model names and the user fields locale and lastLoginAt
-- (checked by pg-auth.test.ts). The CHECK constraints are ours: they keep data the ADR does
-- not allow out of the database even if a library default changes (fail closed).
-- No other module reads these tables (BE-03).

CREATE TABLE "auth_user" (
  "id" text NOT NULL PRIMARY KEY,
  -- ADR-0083 point 6: the name field stays empty.
  "name" text NOT NULL CONSTRAINT "auth_user_name_empty" CHECK ("name" = ''),
  "email" text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL,
  "image" text CONSTRAINT "auth_user_no_image" CHECK ("image" IS NULL),
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "locale" text,
  -- ADR-0083 point 7: feeds the 12-month inactivity purge (PRV-05).
  "lastLoginAt" timestamptz
);

CREATE TABLE "auth_session" (
  "id" text NOT NULL PRIMARY KEY,
  "expiresAt" timestamptz NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz NOT NULL,
  -- A3: no IP address or user agent stored.
  "ipAddress" text CONSTRAINT "auth_session_no_ip_address" CHECK ("ipAddress" IS NULL),
  "userAgent" text CONSTRAINT "auth_session_no_user_agent" CHECK ("userAgent" IS NULL),
  "userId" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE
);

-- Better Auth needs the table; it stays empty without passwords and social login (point 4).
CREATE TABLE "auth_account" (
  "id" text NOT NULL PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope" text,
  "password" text CONSTRAINT "auth_account_no_password" CHECK ("password" IS NULL),
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz NOT NULL
);

-- Pending magic links (identifier holds a SHA-256 hash of the token) and passkey challenges.
CREATE TABLE "auth_verification" (
  "id" text NOT NULL PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- Passkey public keys; no private key ever reaches the server.
CREATE TABLE "auth_passkey" (
  "id" text NOT NULL PRIMARY KEY,
  "name" text,
  "publicKey" text NOT NULL,
  "userId" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE,
  "credentialID" text NOT NULL,
  "counter" integer NOT NULL,
  "deviceType" text NOT NULL,
  "backedUp" boolean NOT NULL,
  "transports" text,
  "createdAt" timestamptz,
  "aaguid" text
);

CREATE INDEX "auth_session_userId_idx" ON "auth_session" ("userId");
CREATE INDEX "auth_account_userId_idx" ON "auth_account" ("userId");
CREATE INDEX "auth_verification_identifier_idx" ON "auth_verification" ("identifier");
CREATE INDEX "auth_passkey_userId_idx" ON "auth_passkey" ("userId");
CREATE INDEX "auth_passkey_credentialID_idx" ON "auth_passkey" ("credentialID");
