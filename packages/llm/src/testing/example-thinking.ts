import { readFileSync } from 'node:fs';
import { parseProvidersConfig } from '../config.js';

// The live tests build their own self-hosted adapter. They use the thinking setting of
// config/providers.example.json, the file `pnpm dev` runs on, so a live run measures what
// the app sends (QA1-3, ADR-0086).

const EXAMPLE = new URL('../../../../config/providers.example.json', import.meta.url);

export function exampleThinking(): { thinking?: boolean } {
  const { thinking } = parseProvidersConfig(JSON.parse(readFileSync(EXAMPLE, 'utf8'))).selfHosted;
  return thinking === undefined ? {} : { thinking };
}
