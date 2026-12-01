// Templates and their versions (ADR-0041: templates are versioned, routines pin one). A
// changed drawing gets a new version folder and new golden files; old versions stay.
// 1.1.0 (S-18): card frames drawn inside their box, so nothing prints in the safe margin.
// 1.2.0: optional "how to use your cards" page at the end (layout.options.howToPage).

/** Versions that can draw the how-to page; older ones ignore the option. */
export const HOW_TO_FROM = new Set(['1.2.0']);
import { RenderError } from './errors.js';

export const TEMPLATES = {
  'vertical-strip': {
    current: '1.2.0',
    versions: {
      '1.0.0': 'templates/vertical-strip/1.0.0/main.typ',
      '1.1.0': 'templates/vertical-strip/1.1.0/main.typ',
      '1.2.0': 'templates/vertical-strip/1.2.0/main.typ',
    },
  },
  'horizontal-row': {
    current: '1.2.0',
    versions: {
      '1.0.0': 'templates/horizontal-row/1.0.0/main.typ',
      '1.1.0': 'templates/horizontal-row/1.1.0/main.typ',
      '1.2.0': 'templates/horizontal-row/1.2.0/main.typ',
    },
  },
  'cut-out-cards': {
    current: '1.2.0',
    versions: {
      '1.0.0': 'templates/cut-out-cards/1.0.0/main.typ',
      '1.1.0': 'templates/cut-out-cards/1.1.0/main.typ',
      '1.2.0': 'templates/cut-out-cards/1.2.0/main.typ',
    },
  },
  'now-next': {
    current: '1.2.0',
    versions: {
      '1.0.0': 'templates/now-next/1.0.0/main.typ',
      '1.1.0': 'templates/now-next/1.1.0/main.typ',
      '1.2.0': 'templates/now-next/1.2.0/main.typ',
    },
  },
} as const;

export type TemplateId = keyof typeof TEMPLATES;

export interface TemplateChoice {
  id: TemplateId;
  version: string;
  mainPath: string;
}

export function templateFor(layout: {
  template: string;
  templateVersion?: string;
}): TemplateChoice {
  const { template, templateVersion } = layout;
  if (!(template in TEMPLATES)) {
    throw new RenderError('template-not-available', `Template ${template} is not available yet`);
  }
  const id = template as TemplateId;
  const entry = TEMPLATES[id];
  const version = templateVersion ?? entry.current;
  const mainPath = (entry.versions as Record<string, string>)[version];
  if (!mainPath) {
    throw new RenderError('template-version', `Template ${template} has no version ${version}`);
  }
  return { id, version, mainPath };
}
