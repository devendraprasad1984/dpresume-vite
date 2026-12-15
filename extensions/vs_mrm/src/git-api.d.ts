// The parts of VS Code's built-in Git extension API (extension id `vscode.git`, `getAPI(1)`) that this
// extension uses. Kept minimal on purpose; see extensions/git/src/api/git.d.ts in the VS Code repo.

import { Event, Uri } from 'vscode';

export interface RepositoryState {
  readonly onDidChange: Event<void>;
}

export interface Repository {
  readonly rootUri: Uri;
  readonly state: RepositoryState;
  readonly kind?: 'repository' | 'submodule' | 'worktree';
  status(): Promise<void>;
  fetch(options?: { remote?: string; ref?: string; all?: boolean; prune?: boolean; depth?: number }): Promise<void>;
}

export interface API {
  readonly state: 'uninitialized' | 'initialized';
  readonly onDidChangeState: Event<'uninitialized' | 'initialized'>;
  readonly git: { readonly path: string };
  readonly repositories: Repository[];
  readonly onDidOpenRepository: Event<Repository>;
  readonly onDidCloseRepository: Event<Repository>;
}

export interface GitExtension {
  readonly enabled: boolean;
  getAPI(version: 1): API;
}
