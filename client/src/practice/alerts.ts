import type { Invitation } from '../multiplayer/invitations';
import type { PublicGame } from '../multiplayer/publicGames';

export type PracticeAlert =
  | { id: string; kind: 'offer'; game: PublicGame; expires: number }
  | { id: string; kind: 'started'; game?: string }
  | { id: string; kind: 'invite'; target: Invitation; name: string; from?: string }
  | { id: string; kind: 'chat' | 'friend'; from: string };

type PublicUpdate = {
  status: string;
  game?: PublicGame;
  offer_id?: string;
  match_id?: string;
  snapshot?: { game_type?: string };
};

// One feed per authenticated lobby. The existing polls own network access.
// The bell's first successful refresh establishes the unread baseline.
export class PracticeAlerts {
  private previous?: Set<string>;
  private pending: PracticeAlert[] = [];
  private match?: PracticeAlert;
  private dismissed?: string;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.pending = [];
    };
  };
  current = () => this.match ?? this.pending[0] ?? null;
  private notify() {
    for (const listener of this.listeners) listener();
  }

  inbox(items: PracticeAlert[]) {
    const ids = new Set(items.map((item) => item.id));
    const previous = this.previous;
    this.previous = ids;
    if (!previous || !this.listeners.size) return;
    const waiting = this.pending.filter((item) => ids.has(item.id));
    const fresh = items.filter((item) => !previous.has(item.id));
    // Keep the current invitation stable. New invitations preempt a social toast.
    this.pending = [...waiting, ...fresh].filter((item) => item.kind === 'invite');
    const social = [...fresh, ...waiting].find((item) => item.kind === 'friend' || item.kind === 'chat');
    if (social) this.pending.push(social);
    this.notify();
  }

  publicState(state: PublicUpdate | undefined, expires: number) {
    let next: PracticeAlert | undefined;
    if (state?.status === 'offered' && state.game && state.offer_id) {
      next = { kind: 'offer', id: 'offer:' + state.offer_id, game: state.game, expires };
    } else if (state?.status === 'playing' && state.match_id) {
      next = { kind: 'started', id: 'playing:' + state.match_id, game: state.snapshot?.game_type ?? state.game };
    }
    this.match = next?.id === this.dismissed ? undefined : next;
    this.notify();
  }

  dismiss(id: string) {
    if (this.match?.id === id) {
      this.dismissed = id;
      this.match = undefined;
    }
    this.pending = this.pending.filter((item) => item.id !== id);
    this.notify();
  }
}
