import { MemorySymbolEmbeddingStore } from './embedding-store.js';
import { embeddingStoreContract } from './testing/embedding-store-contract.js';

embeddingStoreContract('in-memory', async () => new MemorySymbolEmbeddingStore());
