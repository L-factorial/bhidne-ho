import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '../multiplayer/api';
import type { Session } from '../multiplayer/session';

export type Player = {
  id: string;
  name: string;
  bot: boolean;
  avatar: string | null;
  locked: boolean;
  points: number;
  last: number;
  total: number;
  winner: boolean;
};
export type Reveal = { card: number; value: number; recipient: string | null; bids: Record<string, number> };
export type Table = {
  version: string;
  match: string;
  games: number;
  host: boolean;
  seated: boolean;
  finished: boolean;
  card: number | null;
  carry: number;
  hand: number[];
  bid: number | null;
  rounds: Reveal[];
  players: Player[];
};
export type Change = 'start' | 'join' | 'leave' | 'bot' | 'remove_bot' | 'end';
export const signed = (n: number) => (n > 0 ? '+' + n : String(n));

// Only the open table polls. A read started before a mutation must never
// replace its result, even if it returns after the mutation completes.
export function useGame(room: string, session: Session) {
  const path = '/hatterika/' + encodeURIComponent(room);
  const [table, setTable] = useState<Table>();
  const [error, setError] = useState<'refresh' | 'changed'>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const generation = useRef(0);
  const { user_id, token } = session;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const id = generation.current;
      try {
        if (!writing.current) {
          const result = await request<Table>(path, { user_id, token }, undefined, controller.signal);
          if (id === generation.current) {
            setTable(result);
            setError((prev) => (prev === 'refresh' ? undefined : prev));
          }
        }
      } catch {
        if (id === generation.current) setError('refresh');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 1200);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
      generation.current++;
    };
  }, [path, user_id, token]);
  const send = useCallback(
    async (kind: Change | 'bid', card?: number) => {
      if (!table || writing.current) return;
      const body =
        kind === 'bid'
          ? { kind, card, match: table.match, round: table.rounds.length + 1 }
          : { kind, version: table.version };
      const id = ++generation.current;
      writing.current = true;
      setBusy(true);
      setError(undefined);
      try {
        const result = await request<Table>(path, { user_id, token }, body);
        if (id === generation.current) setTable(result);
        return true;
      } catch {
        if (id === generation.current) setError('changed');
        return false;
      } finally {
        writing.current = false;
        setBusy(false);
      }
    },
    [table, path, user_id, token]
  );
  return { table, send, busy, error };
}
