import type { State } from '../core/types';
import type { Store } from '../data/store';

export function startApp(opts: {
  state: State;
  store: Store;
  cloud: boolean;
  email: string;
  onSignOut?: () => void;
}): void;
