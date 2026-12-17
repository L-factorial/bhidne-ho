import { HandAreaOutline } from './HandAreaOutline';
import type { GameAttention } from '../notifications/gameAttention';
import { HandAreaBar } from './HandAreaBar';
import { useSocialHandAnchor } from './TableSocial';
import { useState, type ReactNode, type RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { HandSnap } from '../multiplayer/marriageWorkspace';
import { useTheme } from '../theme';

export function MarriageHandSheet({ toolbarHeight, mobile, anchor, snap, onSnap, instruction, attention, header, footer, children, cardCount, cue, preview = false, draggingCard = false, onCollapsedHeight, onOccupiedHeight, statusText }: {
  toolbarHeight: number; statusText?:string; preview?: boolean;
  onOccupiedHeight?: (height:number)=>void;
  onCollapsedHeight?: (height: number) => void;
  draggingCard?: boolean;
  cue?: GameAttention|null; cardCount: number; anchor: RefObject<View | null>;
  mobile: boolean; snap: HandSnap; onSnap: (snap: HandSnap) => void;
  instruction: string; attention: boolean; header: ReactNode; footer?: ReactNode; children: ReactNode;
}) {
  const socialAnchor = useSocialHandAnchor(anchor);
  const { colors } = useTheme();
  const [headerHeight, setHeaderHeight] = useState(80);
  const open = snap !== 'collapsed';
  const controls = <View style={{minHeight:open?undefined:90,justifyContent:'center',flexShrink:0}} onLayout={event => { const height = event.nativeEvent.layout.height; setHeaderHeight(height); onCollapsedHeight?.(mobile ? Math.max(90, height) : height); }}>
    <HandAreaBar compact compactLabel={statusText} cardsTitle={preview} cue={cue} open={open} onToggle={() => onSnap(open?'collapsed':'expanded')} count={cardCount} attention={attention} instruction={instruction}/>
  </View>;
  // RoomGameControl already keeps this whole sheet inside the device safe area.
  // This footer takes layout space; it never floats over the final row of cards.
  const actionFooter = footer ? <View testID="marriage-hand-footer" style={{ flexShrink: 0,
    borderTopWidth: 1, borderColor: colors.tableTrim, padding: 10, paddingBottom: 12, gap: 6 }}>{footer}</View> : null;
  if (!mobile) return <View testID="marriage-desktop-hand" onLayout={event=>{socialAnchor.onLayout();onOccupiedHeight?.(event.nativeEvent.layout.height);}} ref={anchor} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 30, borderTopLeftRadius:20, borderTopRightRadius:20, overflow:'hidden', backgroundColor: colors.surface, top: open ? toolbarHeight : undefined, minHeight: 0 }}>{controls}<View style={{display:open?'flex':'none',minHeight:0,flex:open?1:undefined,flexShrink:1}} accessibilityElementsHidden={!open} importantForAccessibility={open?'auto':'no-hide-descendants'}>{header}
    <ScrollView scrollEnabled={!draggingCard} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingBottom: 16 }}>{children}</ScrollView>{actionFooter}</View><HandAreaOutline active={!!cue} /></View>;
  return <View onLayout={event=>{socialAnchor.onLayout();onOccupiedHeight?.(event.nativeEvent.layout.height);}} ref={anchor} testID="marriage-mobile-hand" style={{ position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 30,
    top: open ? toolbarHeight : undefined, height: open ? undefined : Math.max(90, headerHeight),
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden' }}>
    {open && <View style={{ alignSelf: 'center', marginTop: 5, width: 36, height: 3, borderRadius: 2, backgroundColor: colors.tableTrim }} />}
    {controls}
    <View style={{ flex: 1, minHeight: 0, display: open ? 'flex' : 'none' }} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
      {header}
      <ScrollView scrollEnabled={!draggingCard} testID="marriage-hand-content" style={{ flex: 1, minHeight: 0 }} nestedScrollEnabled contentContainerStyle={{ paddingBottom: 16 }}>{children}</ScrollView>
      {actionFooter}
    </View>
    <HandAreaOutline active={!!cue} />
  </View>;
}
