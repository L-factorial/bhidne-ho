import { useCallback, useEffect, useRef, useState } from 'react';
import type { TableMessage } from '../multiplayer/TableSocialChannel';
import type { TableReaction } from '../multiplayer/tableReactions';
import { ApiError, request } from '../multiplayer/api';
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
  released?: boolean;
  seated_elsewhere?: boolean;
  remaining_ms?: number;
  finished: boolean;
  ledger_amount?: number;
  card: number | null;
  carry: number;
  hand: number[];
  bid: number | null;
  rounds: Reveal[];
  players: Player[];
};
export type RoomEvent = TableMessage | TableReaction;
export type RoomTable = Table & { social?: RoomEvent[]; social_tag?: string };
export type Change = 'start' | 'join' | 'leave' | 'bot' | 'remove_bot' | 'end';
export const signed = (n: number) => (n > 0 ? '+' + n : String(n));

export type RoomListing = { room_id: string; name: string; seated: boolean; leave_version?: string };

export function useReservedTable(session: Session, enabled: boolean) {
  const [seat, setSeat] = useState<RoomListing>();
  useEffect(() => {
    setSeat(undefined);
    if (!enabled) return;
    const controller = new AbortController();
    void request<RoomListing[]>('/hatterika', session, undefined, controller.signal)
      .then(rows => {
        if (!controller.signal.aborted) setSeat(rows.find(row => row.seated));
      })
      .catch(() => { /* The lobby also refreshes reservations periodically. */ });
    return () => controller.abort();
  }, [session.token, enabled]);
  return seat;
}

export async function createRoomTable(room: string, session: Session, invitees: string[]) {
  const path = '/hatterika/' + encodeURIComponent(room);
  const table = await request<RoomTable>(path, session);
  if (table.seated && !table.released && !invitees.length) return;
  const kind = table.seated && !table.released ? 'invite' : 'join';
  await request(path, session, { kind, version: table.version, invitees });
}

// Only the open table polls. A read started before a mutation must never
// replace its result, even if it returns after the mutation completes.
export function useGame(room: string, session: Session) {
  const path = '/hatterika/' + encodeURIComponent(room);
  const [table, setTable] = useState<RoomTable>();
  const [error, setError] = useState<'refresh' | 'changed' | 'occupied' | 'other_seated'>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const generation = useRef(0);
  const { user_id, token } = session;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let cached: Pick<RoomTable, 'social_tag' | 'social'> = {};
    async function poll() {
      const id = generation.current;
      try {
        if (!writing.current) {
          const url = cached.social_tag ? path + '?social_tag=' + cached.social_tag : path;
          const result = await request<RoomTable>(url, { user_id, token }, undefined, controller.signal);
          if (id === generation.current) {
            if (result.social_tag && result.social_tag === cached.social_tag) result.social = cached.social;
            cached = { social_tag: result.social_tag, social: result.social };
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
        const result = await request<RoomTable>(path, { user_id, token }, body);
        if (id === generation.current) setTable(result);
        return true;
      } catch (reason) {
        const code = reason instanceof ApiError ? reason.detail?.code : undefined;
        if (id === generation.current) setError(code === 'PLAYER_ALREADY_AT_TABLE' ? 'occupied'
          : code === 'OTHER_PLAYER_SEATED' ? 'other_seated' : 'changed');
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
