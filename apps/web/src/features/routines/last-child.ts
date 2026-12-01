// The last child the parent chose, kept in this browser only so the type screen can open on
// it. One child ID, never sent anywhere; forgotten at logout and account deletion
// (privacy-requirements, data inventory).
import type { Child } from '../children/children-api';

export const LAST_CHILD_KEY = 'picto.lastChild';

export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The browser's localStorage, or undefined when there is none or access throws. */
function deviceStore(): KeyValueStore | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readLastChild(
  store: KeyValueStore | undefined = deviceStore(),
): string | undefined {
  try {
    return store?.getItem(LAST_CHILD_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberChild(
  childId: string,
  store: KeyValueStore | undefined = deviceStore(),
): void {
  try {
    store?.setItem(LAST_CHILD_KEY, childId);
  } catch {
    // Private mode or full storage: the type screen simply opens on the first child.
  }
}

export function forgetLastChild(store: KeyValueStore | undefined = deviceStore()): void {
  try {
    store?.removeItem(LAST_CHILD_KEY);
  } catch {
    // Nothing more to do; the value cannot be reached either.
  }
}

/** The address wins, then the child kept on this device, then the first child. */
export function chooseChild(
  children: readonly Child[],
  fromAddress: string | undefined,
  stored: string | undefined,
): string | undefined {
  const has = (id: string | undefined) => id !== undefined && children.some((c) => c.id === id);
  if (has(fromAddress)) return fromAddress;
  if (has(stored)) return stored;
  return children[0]?.id;
}
