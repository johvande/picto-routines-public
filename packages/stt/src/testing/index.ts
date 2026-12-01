// Test helpers for STT. Never import from product code. The no-network guard is a vitest
// setup file (vitest.config.ts), not an export here, because importing it patches globals.
export { createFakeCorrector, type FakeCorrector } from './fake-corrector.js';
export { createFakeSttProvider, type FakeSttProvider, type FakeSttStep } from './fake-provider.js';
export { createMemoryAudioStore, type MemoryAudioStore } from './memory-audio-store.js';
export {
  recordedMultipartFetch,
  type RecordedSttCall,
  type SttFixtureReply,
} from './recorded-multipart.js';
