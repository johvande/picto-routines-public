// The staging nginx site (infra/docker/web-entrypoint.sh): run the script into a temp folder
// and read the config it writes. The access log must name the path only, never the query
// string: the step card searches the picker with the step label (`?q=…`), and labels never
// go in logs (CLAUDE.md 9, docs/privacy-requirements.md 4).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../docker/web-entrypoint.sh', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'picto-nginx-'));
mkdirSync(join(dir, 'conf.d'));
execFileSync('sh', [script], {
  env: { PATH: process.env['PATH'] ?? '', PICTO_NGINX_DIR: dir, STAGING_BASIC_AUTH: 'off' },
});
const site = readFileSync(join(dir, 'conf.d', 'default.conf'), 'utf8');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Every `log_format` directive, up to its closing semicolon. */
const logFormats = [...site.matchAll(/^\s*log_format\s[^;]*;/gm)].map((m) => m[0]);

describe('staging nginx access log', () => {
  it('has a log format without the query string', () => {
    expect(logFormats).toHaveLength(1);
    const [format = ''] = logFormats;
    expect(format).toMatch(/^log_format picto_noquery /);
    expect(format).toContain('$request_method $uri $server_protocol');
    // $request (the request line), $request_uri, $args, $query_string and the referer carry
    // the query; $request_method does not.
    expect(format).not.toMatch(/\$request(?![_a-z])/);
    for (const variable of ['$request_uri', '$args', '$query_string', '$http_referer', '$arg_']) {
      expect(format).not.toContain(variable);
    }
  });

  it('logs every request of the server with that format', () => {
    const server = site.slice(site.indexOf('server {'));
    const logs = [...site.matchAll(/^\s*access_log\s[^;]*;/gm)].map((m) => m[0].trim());
    expect(logs).toEqual(['access_log /dev/stdout picto_noquery;']);
    expect(server).toContain('access_log /dev/stdout picto_noquery;');
  });

  it('keeps the error log at crit, where nginx writes no request line', () => {
    const server = site.slice(site.indexOf('server {'));
    const errorLogs = [...site.matchAll(/^\s*error_log\s[^;]*;/gm)].map((m) => m[0].trim());
    expect(errorLogs).toEqual(['error_log /dev/stderr crit;']);
    expect(server).toContain('error_log /dev/stderr crit;');
    expect(site).not.toMatch(/error_log\s[^;]*\b(debug|info|notice|warn|error)\s*;/);
  });

  it('writes the auth, proxy and site files with the image paths in them', () => {
    expect(readFileSync(join(dir, 'picto-auth.conf'), 'utf8')).toBe('# basic auth off\n');
    expect(readFileSync(join(dir, 'picto-proxy.conf'), 'utf8')).toContain('proxy_http_version');
    expect(site).toContain('include /etc/nginx/picto-proxy.conf;');
    expect(site).toContain('include /etc/nginx/picto-auth.conf;');
  });
});

// Security headers (docs/security-review.md, H-2). nginx drops the server's add_header lines in
// any location that has its own, so every location with an add_header must include a header file.
describe('staging nginx security headers', () => {
  const headers = readFileSync(join(dir, 'picto-headers.conf'), 'utf8');
  const apiHeaders = readFileSync(join(dir, 'picto-api-headers.conf'), 'utf8');
  const server = site.slice(site.indexOf('server {'));
  /** Each location block, from `location` to the next one (blocks are not nested). */
  const locations = server.split(/\n(?=\s*location\s)/).slice(1);

  it('gives the app a CSP that allows this origin only, and no inline script', () => {
    const csp = /Content-Security-Policy "([^"]+)"/.exec(headers)?.[1] ?? '';
    const directives = new Map(
      csp.split(';').map((d) => {
        const [name = '', ...values] = d.trim().split(/\s+/);
        return [name, values] as const;
      }),
    );
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('script-src')).toEqual(["'self'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp).not.toMatch(/unsafe-eval|https?:|\*/);
  });

  it('sends the other app headers, and HSTS on the API answers', () => {
    for (const header of [
      'Cross-Origin-Opener-Policy "same-origin"',
      'Permissions-Policy "camera=(), geolocation=(), microphone=(self)',
      'X-Content-Type-Options "nosniff"',
      'X-Frame-Options "DENY"',
      'Referrer-Policy "no-referrer"',
      'include /etc/nginx/picto-api-headers.conf;',
    ]) {
      expect(headers).toContain(header);
    }
    // The API sets nosniff, frame and referrer itself (apps/api/src/app.ts); not twice.
    expect(apiHeaders.trim()).toBe(
      'add_header Strict-Transport-Security "max-age=31536000" always;',
    );
  });

  it('includes a header file in the server and in every location that adds headers', () => {
    expect(server.split(/\n\s*location\s/)[0]).toContain('include /etc/nginx/picto-headers.conf;');
    expect(locations.length).toBeGreaterThan(5);
    for (const block of locations) {
      if (!block.includes('add_header') && !block.includes('proxy_pass')) continue;
      expect(block).toMatch(/include \/etc\/nginx\/picto-(api-)?headers\.conf;/);
    }
  });

  it('gives /v1 and /health the API headers, without the app CSP', () => {
    for (const block of locations.filter((b) => b.includes('proxy_pass'))) {
      expect(block).toContain('include /etc/nginx/picto-api-headers.conf;');
      expect(block).not.toContain('picto-headers.conf');
    }
  });
});

// Rate limits per client address (SEC-4).
describe('staging nginx rate limits', () => {
  const v1 = site.slice(site.indexOf('location /v1/ {'));
  const v1Block = v1.slice(0, v1.indexOf('\n  }'));

  it('defines one zone for all requests and one for changes, keyed by the client address', () => {
    expect(site).toContain('limit_req_zone $picto_client_ip zone=picto_api:10m rate=10r/s;');
    expect(site).toContain('limit_req_zone $picto_change_key zone=picto_changes:10m rate=60r/m;');
    // Reads have an empty key, which nginx does not count.
    const map = site.slice(site.indexOf('map $request_method $picto_change_key {'));
    expect(map.slice(0, map.indexOf('}'))).toMatch(/GET "";\s*HEAD "";\s*OPTIONS "";/);
  });

  it('applies both on /v1 and answers 429', () => {
    expect(v1Block).toContain('limit_req zone=picto_api burst=50 nodelay;');
    expect(v1Block).toContain('limit_req zone=picto_changes burst=30 nodelay;');
    expect(v1Block).toContain('limit_req_status 429;');
  });
});
