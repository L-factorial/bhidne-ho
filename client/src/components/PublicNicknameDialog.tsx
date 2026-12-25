import {Ionicons} from '@expo/vector-icons';
import {useState} from 'react';
import {Pressable} from 'react-native';
import {ui} from '../i18n/copy';
import {gameLabel} from '../i18n/display';
import {publicRequestId, type JoinFailure} from '../multiplayer/usePublicPlay';
import type {PublicGame} from '../multiplayer/publicGames';
import {fonts, radii, useTheme} from '../theme';
import {AppText as Text} from './AppText';
import {FormInput} from './FormInput';
import {RoomSheet} from './RoomSheet';

const maxNicknameLength = 20;

function suggestNickname(previous = '') {
  const pick = (items:string[]) => items[Math.floor(Math.random() * items.length)];
  const color = pick(['Golden', 'Silver', 'Green', 'Scarlet', 'Blue', 'Indigo', 'Amber', 'Ruby']);
  const animal = pick(['Panda', 'Yak', 'Tiger', 'Falcon', 'Otter', 'Fox', 'Owl', 'Deer']);
  const prefix = color + ' ' + animal + ' ';
  const number = Math.floor(10 + Math.random() * 90);
  return prefix + (previous === prefix + number ? (number === 99 ? 10 : number + 1) : number);
}

export function PublicNicknameDialog({initialName, game, busy, onJoin, onClose}: {
  initialName: string | null; game: PublicGame; busy: boolean; onClose: () => void;
  onJoin: (nickname:string, id:string) => Promise<JoinFailure|undefined>;
}) {
  const {colors:c} = useTheme();
  const [nickname, setNickname] = useState(() => initialName?.slice(0, maxNicknameLength) || suggestNickname());
  const [failure, setFailure] = useState<JoinFailure>();
  const [requestId, setRequestId] = useState(publicRequestId);
  const name = nickname.trim();
  const disabled = busy || name.length < 2 || name.length > maxNicknameLength;
  const change = (value:string) => {setNickname(value); setFailure(undefined); setRequestId(publicRequestId());};
  const submit = async () => {
    if (disabled) return;
    setFailure(undefined);
    setFailure(await onJoin(name, requestId));
  };
  return <RoomSheet visible testID="public-nickname" presentation="dialog" title={ui('rooms.public_nickname')}
    closeLabel={ui('common.cancel')} onClose={() => {if (!busy) onClose();}}>
    <Text style={{color:c.text}}>{ui('rooms.public_nickname_help',{game:gameLabel(game)})}</Text>
    <FormInput accessibilityLabel={ui('rooms.public_nickname')} value={nickname} editable={!busy}
      maxLength={maxNicknameLength} autoComplete="off" autoCorrect={false} selectTextOnFocus returnKeyType="done"
      onChangeText={change} onSubmitEditing={submit}
      style={{color:c.text,borderColor:c.border,borderWidth:1,borderRadius:radii.medium,padding:12,minHeight:50}}/>
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => change(suggestNickname(name))} style={{minHeight:44,flexDirection:'row',alignItems:'center',gap:8}}>
      <Ionicons name="shuffle-outline" size={22} color={c.accent} accessible={false}/>
      <Text style={{color:c.accent,fontFamily:fonts.medium}}>{ui('rooms.public_nickname_random')}</Text>
    </Pressable>
    <Text style={{color:c.textMuted}}>{ui('rooms.public_nickname_private')}</Text>
    {!!failure && <Text accessibilityRole="alert" style={{color:c.danger}}>
      {ui(failure)}
    </Text>}
    <Pressable accessibilityRole="button" disabled={disabled} onPress={submit}
      style={({pressed})=>({minHeight:48,padding:12,justifyContent:'center',borderRadius:radii.medium,
        backgroundColor:c.primary,opacity:disabled ? .5 : pressed ? .8 : 1})}>
      <Text style={{color:c.onPrimary,fontFamily:fonts.medium,textAlign:'center'}}>{ui('rooms.join_queue')}</Text>
    </Pressable>
  </RoomSheet>;
}
