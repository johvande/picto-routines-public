// In-memory SymbolChoiceStore for tests (S-10). Like the real store in the API accounts
// module, it answers and writes only for a child that belongs to the given account, keeps
// one row per child and concept and per account and concept, and writes a child choice
// with its account default in one step.
import type {
  AccountDefaultKey,
  StoredSymbolChoice,
  SymbolChoiceKey,
  SymbolChoiceStore,
} from '../memory.js';

type ChildRow = SymbolChoiceKey & StoredSymbolChoice;
type AccountRow = AccountDefaultKey & StoredSymbolChoice;

export class ChildNotOwnedError extends Error {
  override name = 'ChildNotOwnedError';
  constructor() {
    super('child-not-found');
  }
}

const stored = (row: StoredSymbolChoice): StoredSymbolChoice => ({
  setId: row.setId,
  symbolId: row.symbolId,
});

export class MemorySymbolChoiceStore implements SymbolChoiceStore {
  private readonly children = new Map<string, string>();
  private readonly child: ChildRow[] = [];
  private readonly account: AccountRow[] = [];

  addChild(accountId: string, childId: string): void {
    this.children.set(childId, accountId);
  }

  rows(): { child: ChildRow[]; account: AccountRow[] } {
    return {
      child: this.child.map((r) => ({ ...r })),
      account: this.account.map((r) => ({ ...r })),
    };
  }

  private owns(accountId: string, childId: string) {
    return this.children.get(childId) === accountId;
  }

  private putChild(choice: ChildRow) {
    const i = this.child.findIndex(
      (r) => r.childId === choice.childId && r.conceptId === choice.conceptId,
    );
    if (i >= 0) this.child.splice(i, 1);
    this.child.push({ ...choice });
  }

  private putAccount(choice: AccountRow) {
    const i = this.account.findIndex(
      (r) => r.accountId === choice.accountId && r.conceptId === choice.conceptId,
    );
    if (i >= 0) this.account.splice(i, 1);
    this.account.push({ ...choice });
  }

  findChoices(key: SymbolChoiceKey) {
    const same = (r: AccountRow) => r.accountId === key.accountId && r.conceptId === key.conceptId;
    const child = this.owns(key.accountId, key.childId)
      ? this.child.find((r) => same(r) && r.childId === key.childId)
      : undefined;
    const account = this.account.find(same);
    return Promise.resolve({
      ...(child ? { child: stored(child) } : {}),
      ...(account ? { account: stored(account) } : {}),
    });
  }

  saveChildChoice(choice: ChildRow) {
    if (!this.owns(choice.accountId, choice.childId)) {
      return Promise.reject(new ChildNotOwnedError());
    }
    this.putChild(choice);
    return Promise.resolve();
  }

  saveAccountDefault(choice: AccountRow) {
    this.putAccount(choice);
    return Promise.resolve();
  }

  saveChildChoiceAndAccountDefault(choice: ChildRow) {
    if (!this.owns(choice.accountId, choice.childId)) {
      return Promise.reject(new ChildNotOwnedError());
    }
    this.putChild(choice);
    this.putAccount({
      accountId: choice.accountId,
      conceptId: choice.conceptId,
      setId: choice.setId,
      symbolId: choice.symbolId,
    });
    return Promise.resolve();
  }
}
