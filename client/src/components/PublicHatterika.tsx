import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useState } from 'react';
import { ui } from '../i18n/copy';
import { publicRequestId, type PublicHatterikaTable } from '../multiplayer/usePublicPlay';
import { HatterikaGame } from '../screens/HatterikaRoom';
import { signed } from '../hatterika/table';

import { ThemeContext } from '../theme';
import { useTableTheme } from '../TableThemeProvider';
import { AppText as Text } from './AppText';
import { GameModalContent, GameModalRoot } from './GameModal';
import { ExitDialog } from './TableExitActions';

export function PublicHatterika({
  table,
  busy,
  error,
  send,
}: {
  table: PublicHatterikaTable;
  busy: boolean;
  error: string;
  send: (op: string, body: object) => void;
}) {
  const insets = useSafeAreaInsets();
  const { theme } = useTableTheme();
  const [confirm, setConfirm] = useState(false);
  const exit = () => send('exit', { match_id: table.match });
  const back = () => (table.finished ? exit() : setConfirm(true));
  const status =
    table.rating !== undefined
      ? ui('rooms.rating') + ' ' + table.rating + ' (' + signed(table.rating_change ?? 0) + ')'
      : table.remaining_ms !== undefined
      ? '⏱ ' + Math.ceil(table.remaining_ms / 1000)
      : undefined;
  return (
    <GameModalRoot visible onRequestClose={back}>
      <ThemeContext.Provider value={theme}>
        <GameModalContent>
          <View style={{flex:1,backgroundColor:theme.colors.background,paddingTop:insets.top,
            paddingBottom:insets.bottom,paddingLeft:insets.left,paddingRight:insets.right}}>
          {table.public_misses > 0 && !table.finished && (
            <Text style={{ color: theme.colors.danger, textAlign: 'center' }}>
              {ui('rooms.public_missed_callbreak', { misses: table.public_misses })}
            </Text>
          )}
          <HatterikaGame
            mode="public"
            table={table}
            me={table.me}
            busy={busy}
            error={error}
            close={back}
            path={ui('rooms.public_play')}
            status={status}
            send={async (kind, card) => {
              if (kind === 'bid')
                send('action', {
                  match_id: table.match,
                  command_id: publicRequestId(),
                  expected_revision: table.rounds.length,
                  command: 'BID',
                  payload: { card },
                });
              return undefined;
            }}
          />
          </View>
          {confirm && !table.finished && <ExitDialog title={ui('rooms.public_leave')} confirm={ui('rooms.public_leave')}
            detail={ui('hatterika.forfeit')} busy={busy} onClose={() => setConfirm(false)} onConfirm={exit} />}
        </GameModalContent>
      </ThemeContext.Provider>
    </GameModalRoot>
  );
}
