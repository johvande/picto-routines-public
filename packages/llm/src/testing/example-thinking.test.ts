import { describe, expect, it } from 'vitest';
import { exampleThinking } from './example-thinking.js';

describe('exampleThinking', () => {
  it('gives the live tests the example config setting: thinking off (ADR-0086)', () => {
    expect(exampleThinking()).toEqual({ thinking: false });
  });
});
