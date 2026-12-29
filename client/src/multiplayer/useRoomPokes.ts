import { ui } from '../i18n/copy.ts';
import { useEffect, useRef } from 'react';
import { request } from './api';

export function useRoomPokes(roomId: string, userId: string, token: string, connected: boolean, players?: {player_id:number; user_id:string}[]) {
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, [roomId, userId, token, connected]);
  async function send(matchId: string, recipient: number | null, text: string) {
    if (!connected || !lifetime.current || lifetime.current.signal.aborted) throw new Error(ui("feedback.reconnect_before_sending_a_poke"));
    const recipientId = players?.find(player => player.player_id === recipient)?.user_id;
    await request(`/test-games/${encodeURIComponent(roomId)}/poke`, { user_id: userId, token },
      { match_id: matchId, recipient_player_id: recipient, ...(recipientId ? {recipient_user_id:recipientId} : {}), text }, lifetime.current.signal);
  }
  return { send };
}
