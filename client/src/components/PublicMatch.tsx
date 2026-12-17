import {useState} from 'react';
import {Pressable, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ui} from '../i18n/copy';
import {captureGamePayload} from '../multiplayer/GameCommandClient';
import {publicRequestId} from '../multiplayer/usePublicPlay';
import {LiveGameTable, type RoomSnapshot} from '../screens/LiveGameTable';
import {MarriageTable} from '../screens/MarriageTable';
import {useTheme} from '../theme';
import {AppText as Text} from './AppText';
import {GameModalContent, GameModalRoot} from './GameModal';
import {RoomSheet} from './RoomSheet';

export function PublicMatch({snapshot, busy, error, send}: {
  snapshot: RoomSnapshot; busy: boolean; error: string; send: (operation:string, body:object)=>void;
}) {
  const {colors:c} = useTheme();
  const insets = useSafeAreaInsets();
  const [confirm, setConfirm] = useState(false);
  const finished = snapshot.status === 'finished';
  const exit = () => send('exit', {match_id:snapshot.match_id});
  const back = () => finished ? exit() : setConfirm(true);
  const marriage = snapshot.game_type === 'marriage';
  const noop = () => {};
  const props = {
    snapshot: {...snapshot, public_play:true}, busy, error, onBack:back, onNewGame:back,
    onStart:noop, onSave:noop, onTableAction:noop, onNextDeal:noop,
    social:{connected:true, phrases:[], save:async()=>{}, send:async()=>{}},
    onAction:(command:string,payload:object={}) => send('action', {
      match_id:snapshot.match_id, expected_revision:snapshot.game?.revision, command_id:publicRequestId(),
      command, payload:captureGamePayload(snapshot, command, payload),
    }),
  };
  return <GameModalRoot visible onRequestClose={back}>
    <GameModalContent>
      <View style={{flex:1, backgroundColor:c.background, paddingTop:insets.top, paddingBottom:insets.bottom,
        paddingLeft:insets.left, paddingRight:insets.right}}>
        <View accessibilityViewIsModal style={{flex:1, overflow:'hidden'}}>
          {snapshot.game_type==='marriage' ? <MarriageTable {...props}/> : <LiveGameTable {...props}/>}
        </View>
      </View>
      <RoomSheet visible={confirm} title={ui('rooms.public_leave')} closeLabel={ui('common.cancel')} onClose={()=>setConfirm(false)}>
        <Text style={{color:c.text}}>{ui(marriage ? 'rooms.public_leave_marriage' : 'rooms.public_leave_callbreak')}</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={exit} style={{paddingVertical:18}}>
          <Text style={{color:c.danger}}>{ui('rooms.public_leave')}</Text>
        </Pressable>
      </RoomSheet>
    </GameModalContent>
  </GameModalRoot>;
}
