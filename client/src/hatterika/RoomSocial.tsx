import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { TableSocialPresentation, TableSocialProvider } from '../components/TableSocial';
import { request } from '../multiplayer/api';
import { newCommandId } from '../multiplayer/DurableCommandClient';
import { TableSocialChannel, type TableMessage } from '../multiplayer/TableSocialChannel';
import type { Session } from '../multiplayer/session';
import type { RoomEvent, RoomTable } from './table';

export function RoomSocial({
  room,
  session,
  table,
  connected,
  children,
}: {
  room: string;
  session: Session;
  table: RoomTable;
  connected: boolean;
  children: ReactNode;
}) {
  // One channel for the lifetime of this match. Use the existing game poll for incoming events.
  const events = useRef(table.social ?? []);
  const [channel] = useState(() => {
    const channel = new TableSocialChannel();
    channel.transport = async (type, match, payload, signal) => {
      const ack = {
        type: 'TABLE_SOCIAL_ACK',
        status: 'accepted',
        command_id: newCommandId(),
        room_id: room,
        match_id: match,
      } as const;
      if (type === 'TABLE_CHAT_HISTORY') {
        return {
          ...ack,
          messages: events.current.filter((e): e is TableMessage => e.type === 'TABLE_CHAT_MESSAGE'),
        };
      }
      const kind = type === 'TABLE_CHAT_SEND' ? 'chat' : 'poke';
      const sent = await request<RoomEvent>(
        '/hatterika/' + encodeURIComponent(room) + '/social',
        session,
        { match, event: { ...payload, kind } },
        signal
      );
      if (sent.type === 'TABLE_CHAT_MESSAGE') return { ...ack, message: sent };
      channel.receive(sent);
      return ack;
    };
    return channel;
  });
  const previous = useRef(events.current);
  useLayoutEffect(() => {
    events.current = table.social ?? [];
  }, [table.social]);
  useEffect(() => {
    const seen = new Set(previous.current.map((e) => e.id));
    for (const event of events.current) {
      if (!seen.has(event.id)) channel.receive(event);
    }
    previous.current = events.current;
  }, [channel, table.social]);
  const players = table.players.flatMap((p, index) =>
    p.bot
      ? []
      : [
          {
            player_id: index + 1,
            user_id: p.id,
            display_name: p.name,
            avatar_url: p.avatar ?? undefined,
          },
        ]
  );
  return (
    <TableSocialProvider
      session={session}
      userId={session.user_id}
      connected={connected}
      pokes={[]}
      channel={channel}
      handControlsOnly
      snapshot={{
        room_id: room,
        match_id: table.match,
        players,
        status: table.finished ? 'finished' : 'playing',
        your_player_id: players.find((p) => p.user_id === session.user_id)?.player_id,
      }}
    >
      <TableSocialPresentation>{children}</TableSocialPresentation>
    </TableSocialProvider>
  );
}
