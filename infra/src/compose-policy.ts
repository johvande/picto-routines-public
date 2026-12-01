// Policy checks for docker compose files (S-03): pinned images, loopback-only
// ports and no calls to outside APIs. Static checks on the parsed YAML; they do
// not need a container runtime.

export interface ComposeService {
  image?: unknown;
  build?: unknown;
  profiles?: unknown;
  environment?: unknown;
  command?: unknown;
  entrypoint?: unknown;
  healthcheck?: unknown;
  ports?: unknown;
  network_mode?: unknown;
  extra_hosts?: unknown;
  dns?: unknown;
}

export interface ComposeFile {
  services: Record<string, ComposeService>;
}

export interface Violation {
  service: string;
  field: string;
  value: string;
  reason: string;
}

export class ComposeFileError extends Error {
  override name = 'ComposeFileError';
}

export function parseComposeFile(raw: unknown): ComposeFile {
  if (!isRecord(raw) || !isRecord(raw['services'])) {
    throw new ComposeFileError('compose file has no services map');
  }
  const services: Record<string, ComposeService> = {};
  for (const [name, service] of Object.entries(raw['services'])) {
    if (!isRecord(service)) throw new ComposeFileError(`service ${name} is not a map`);
    services[name] = service;
  }
  return { services };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

// Stands in for `${VAR}` interpolation. Not a local host: a host that comes from
// the environment could point anywhere, so it counts as outside.
const INTERPOLATED = 'interpolated-value';

// Env keys whose value names a host or endpoint the service talks to.
const ENDPOINT_KEY = /(HOST|HOSTS|ENDPOINT|URL|URI|BASE|ADDR|ADDRESS|SERVER|PROXY)$/i;

// Commands that fetch models, packages or code from the internet at runtime.
const DOWNLOAD_COMMAND =
  /\b(ollama\s+pull|ollama\s+run|snapshot_download|hf_hub_download|huggingface-cli|hf\s+download|pip\s+install|uv\s+pip|npm\s+install|apt-get|apk\s+add|git\s+clone)\b/;

// Services built from these images must switch off their outside calls.
const REQUIRED_ENV: { image: RegExp; env: Record<string, string> }[] = [
  {
    image: /speaches/,
    env: {
      HF_HUB_OFFLINE: '1',
      HF_HUB_DISABLE_TELEMETRY: '1',
      ENABLE_UI: 'false',
      GRADIO_ANALYTICS_ENABLED: 'False',
    },
  },
  {
    image: /^(minio\/minio|pgsty\/silo):/,
    env: { MINIO_UPDATE: 'off', MINIO_CALLHOME_ENABLE: 'off' },
  },
];

const FLOATING_TAGS = new Set(['latest', 'main', 'master', 'nightly', 'edge', 'stable', 'dev']);

/** Services whose image is missing, unpinned or floating. */
export function findUnpinnedImages(compose: ComposeFile): Violation[] {
  const violations: Violation[] = [];
  for (const [service, def] of Object.entries(compose.services)) {
    const image = def.image;
    if (def.build !== undefined) {
      violations.push({ service, field: 'build', value: '', reason: 'builds an image locally' });
    }
    if (typeof image !== 'string') {
      violations.push({ service, field: 'image', value: '', reason: 'no image' });
      continue;
    }
    const tag = imageTag(image);
    if (tag === undefined) {
      violations.push({ service, field: 'image', value: image, reason: 'no version tag' });
    } else if (FLOATING_TAGS.has(tag.toLowerCase()) || /^latest-/.test(tag)) {
      violations.push({ service, field: 'image', value: image, reason: 'floating tag' });
    }
  }
  return violations;
}

/** Published ports that are reachable from outside the machine. */
export function findPublicPorts(compose: ComposeFile): Violation[] {
  const violations: Violation[] = [];
  for (const [service, def] of Object.entries(compose.services)) {
    for (const port of asArray(def.ports)) {
      const loopback = isRecord(port)
        ? port['host_ip'] === '127.0.0.1'
        : String(port).startsWith('127.0.0.1:');
      if (!loopback) {
        violations.push({
          service,
          field: 'ports',
          value: JSON.stringify(port),
          reason: 'port not bound to 127.0.0.1',
        });
      }
    }
  }
  return violations;
}

/** Everything in the file that would make a service call an outside API. */
export function findOutsideCalls(compose: ComposeFile): Violation[] {
  const local = new Set([...LOCAL_HOSTS, ...Object.keys(compose.services)]);
  const violations: Violation[] = [];

  for (const [service, def] of Object.entries(compose.services)) {
    const env = environmentOf(def.environment);
    const add = (field: string, value: string, reason: string) =>
      violations.push({ service, field, value, reason });

    for (const [key, value] of Object.entries(env)) {
      const field = `environment.${key}`;
      for (const host of urlHosts(value)) {
        if (!local.has(host)) add(field, value, `URL to outside host ${host}`);
      }
      if (ENDPOINT_KEY.test(key) && !value.includes('://')) {
        for (const host of bareHosts(value)) {
          if (!local.has(host)) add(field, value, `endpoint on outside host ${host}`);
        }
      }
    }

    for (const field of ['command', 'entrypoint', 'healthcheck'] as const) {
      const raw =
        field === 'healthcheck' && isRecord(def.healthcheck) ? def.healthcheck['test'] : def[field];
      const text = commandText(raw);
      if (text === '') continue;
      for (const host of urlHosts(text)) {
        if (!local.has(host)) add(field, text, `URL to outside host ${host}`);
      }
      const download = DOWNLOAD_COMMAND.exec(text);
      if (download) add(field, text, `downloads at runtime (${download[0]})`);
    }

    if (def.network_mode === 'host') add('network_mode', 'host', 'shares the host network');
    for (const field of ['extra_hosts', 'dns'] as const) {
      if (def[field] !== undefined)
        add(field, JSON.stringify(def[field]), 'custom name resolution');
    }

    const image = typeof def.image === 'string' ? def.image : '';
    for (const rule of REQUIRED_ENV.filter((r) => r.image.test(image))) {
      for (const [key, expected] of Object.entries(rule.env)) {
        if (env[key] !== expected) {
          add(`environment.${key}`, env[key] ?? '', `must be ${expected} to stop outside calls`);
        }
      }
    }
  }
  return violations;
}

function imageTag(image: string): string | undefined {
  const withoutDigest = image.split('@')[0] ?? '';
  const lastSegment = withoutDigest.split('/').pop() ?? '';
  const colon = lastSegment.indexOf(':');
  return colon === -1 ? undefined : lastSegment.slice(colon + 1) || undefined;
}

function environmentOf(raw: unknown): Record<string, string> {
  const env: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const text = String(entry);
      const eq = text.indexOf('=');
      if (eq === -1) env[text] = '';
      else env[text.slice(0, eq)] = stripInterpolation(text.slice(eq + 1));
    }
  } else if (isRecord(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      env[key] = value === null || value === undefined ? '' : stripInterpolation(String(value));
    }
  }
  return env;
}

function commandText(raw: unknown): string {
  if (typeof raw === 'string') return stripInterpolation(raw);
  if (Array.isArray(raw)) return stripInterpolation(raw.map(String).join(' '));
  return '';
}

// `${VAR:?message}` is filled in from infra/compose/.env. Replace it so the
// message text is not read as a host; credentials in a URL's userinfo stay fine.
function stripInterpolation(value: string): string {
  return value.replace(/\$\{[^}]*\}/g, INTERPOLATED);
}

function urlHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const match of text.matchAll(
    /[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]*@)?(\[[^\]]+\]|[^/:\s'"?#]+)/gi,
  )) {
    if (match[1]) hosts.push(match[1].toLowerCase());
  }
  return hosts;
}

function bareHosts(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .filter((part) => part !== '')
    .map((part) =>
      part.startsWith('[') ? part.slice(0, part.indexOf(']') + 1) : (part.split(':')[0] ?? ''),
    )
    .filter((host) => /[a-z]/i.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host))
    .map((host) => host.toLowerCase());
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
