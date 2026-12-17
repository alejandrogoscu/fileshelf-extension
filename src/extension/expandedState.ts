import type * as vscode from 'vscode';
import { z } from 'zod';
import { nodeId, type ExpandedState, type ShelfNode } from './shelfTree';

const STORAGE_KEY = 'fileShelf.expanded';

const storedIdsSchema = z.array(z.string());

/** What is needed of `workspaceState`; a `vscode.Memento` fits. */
type Storage = {
  get(key: string): unknown;
  update(key: string, value: unknown): Thenable<void>;
};

type ExpansionEvents = Pick<vscode.TreeView<ShelfNode>, 'onDidExpandElement' | 'onDidCollapseElement'>;

/**
 * Which folders of the shelf are open, kept in the workspace state so they
 * stay open after a reload. Node ids are stable across sessions.
 */
export class PersistentExpandedState implements ExpandedState, vscode.Disposable {
  private readonly ids: Set<string>;
  private readonly storage: Storage;
  private readonly subscriptions: vscode.Disposable[];

  constructor(args: { memento: Storage; view: ExpansionEvents }) {
    this.storage = args.memento;
    const stored = storedIdsSchema.safeParse(this.storage.get(STORAGE_KEY));
    this.ids = new Set(stored.success ? stored.data : []);
    this.subscriptions = [
      args.view.onDidExpandElement(({ element }) => this.set(nodeId(element), true)),
      args.view.onDidCollapseElement(({ element }) => this.set(nodeId(element), false)),
    ];
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }

  private set(id: string, expanded: boolean): void {
    if (expanded === this.ids.has(id)) return;
    if (expanded) this.ids.add(id);
    else this.ids.delete(id);
    void this.storage.update(STORAGE_KEY, [...this.ids]);
  }
}
