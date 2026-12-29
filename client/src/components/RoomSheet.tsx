import {AppText as Text} from './AppText';
import { GameModal as Modal } from './GameModal';
import { ui } from '../i18n/copy.ts';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { gamePanelFinish, fonts, radii, space, typography, useTheme } from '../theme';
import { FormScrollView } from './FormInput';
import { KeyboardFrame } from './KeyboardFrame';
import { KeyboardFocusBoundary } from './KeyboardFocusBoundary';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {Keyboard, Platform, Pressable, useWindowDimensions, View} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function RoomSheet({ visible, title, onClose, onDismiss, children, scrollable = true, scrollEnabled = true, footer, testID = 'room-sheet', closeLabel = ui("common.close_room_panel"), contentHandlesBottomInset = false, presentation = 'sheet', tableStyle = false, headerActions, isolateKeyboard = false, containedBy, centerTitle = false }: {centerTitle?:boolean; containedBy?:RefObject<View|null>; isolateKeyboard?: boolean; headerActions?: ReactNode; tableStyle?: boolean; visible: boolean; title: string; onClose: () => void; onDismiss?: () => void; children: ReactNode; scrollable?: boolean; scrollEnabled?: boolean; footer?: ReactNode; testID?: string; closeLabel?: string; contentHandlesBottomInset?: boolean; presentation?: 'sheet' | 'dialog' }) {
  const uiLanguage = useUiLanguage();
  const { colors: c } = useTheme();
  const {width,height} = useWindowDimensions();
  const boundaryRoot=useRef<View>(null);
  const [bounds,setBounds]=useState<{left:number;top:number;width:number;height:number}|null>(null);
  const measureBoundary=useCallback(()=>{
    if(!containedBy?.current||!boundaryRoot.current)return;
    containedBy.current.measureInWindow((x,y,w,h)=>{boundaryRoot.current?.measureInWindow((rx,ry)=>{if(w>32&&h>32)setBounds({left:x-rx+16,top:y-ry+16,width:w-32,height:h-32});});});
  },[containedBy]);
  useEffect(()=>{if(!visible||!containedBy)return;const frame=requestAnimationFrame(measureBoundary);return()=>cancelAnimationFrame(frame);},[visible,width,height,measureBoundary,containedBy]);
  const wide = width >= 900;
  const horizontalPadding = width < 380 ? 12 : space.xl;
  const insets = useSafeAreaInsets();
  const panel = useRef<View>(null);
  const closeButton = useRef<View>(null);
  const focusClose = useCallback(() => {
    if (Platform.OS !== 'web') return;
    const container = panel.current as unknown as HTMLElement | null;
    // Scope focus to this sheet; another sheet may still be mounted underneath.
    if (!container?.contains(document.activeElement)) (closeButton.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
  }, [uiLanguage]);
  const dialog = presentation === 'dialog';
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const previous = document.activeElement as HTMLElement | null;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); Keyboard.dismiss(); onClose(); } };
    globalThis.addEventListener('keyup', escape, true);
    return () => { globalThis.removeEventListener('keyup', escape, true); previous?.focus?.(); };
  }, [visible]);
  const close = () => { Keyboard.dismiss(); onClose(); };
  return <Modal transparent visible={visible} animationType={Platform.OS === 'web' ? 'none' : 'fade'} onRequestClose={close} onShow={()=>{measureBoundary();focusClose();}} onDismiss={onDismiss}>
    <KeyboardFocusBoundary enabled={isolateKeyboard} visible={visible} label={title} onClose={close}>
    <View ref={boundaryRoot} onLayout={measureBoundary} style={{flex:1}}><KeyboardFrame style={[{ flex: 1, backgroundColor: containedBy?'transparent':c.overlay, justifyContent: wide ? 'center' : 'flex-end', alignItems: 'center', padding: wide ? 24 : 0, paddingTop: Math.max(24, insets.top), paddingLeft: Math.max(wide?24:0,insets.left), paddingRight: Math.max(wide?24:0,insets.right) }, dialog && { justifyContent: 'center', paddingLeft: Math.max(horizontalPadding,insets.left), paddingRight: Math.max(horizontalPadding,insets.right), paddingTop: Math.max(16, insets.top), paddingBottom: Math.max(16, insets.bottom) }]}>
      <View ref={panel} testID={testID} accessibilityViewIsModal style={[{ ...gamePanelFinish(c), width: '100%', maxWidth: wide ? 640 : undefined, maxHeight: '90%', height: scrollable ? undefined : '90%', minHeight: 0, backgroundColor: c.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, borderBottomLeftRadius: wide ? 20 : 0, borderBottomRightRadius: wide ? 20 : 0, paddingBottom: footer || contentHandlesBottomInset ? 0 : Math.max(16, insets.bottom) }, dialog && { maxWidth: 480, maxHeight: '100%', borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomLeftRadius: 18, borderBottomRightRadius: 18, overflow: 'hidden' }, containedBy && {position:'absolute',maxWidth:undefined,maxHeight:undefined,borderRadius:12,overflow:'hidden',opacity:bounds?1:0,...bounds}]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight:centerTitle?60:undefined, paddingHorizontal: horizontalPadding, paddingTop: 12, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, backgroundColor: c.tableHeader, borderBottomWidth: 1, borderColor: c.tableTrim }}>
          <Text accessibilityRole="header" style={{ flex: 1, textAlign:centerTitle?'center':undefined, marginHorizontal:centerTitle?36:undefined, fontFamily: fonts.medium, color: tableStyle ? c.onTableHeader : c.text, fontSize: typography.pageTitle }}>{title}</Text>
          {headerActions}
          <Pressable ref={closeButton} testID="room-sheet-close" accessibilityRole="button" accessibilityLabel={closeLabel} onPress={close} style={{ position:centerTitle?'absolute':undefined, right:centerTitle?horizontalPadding:undefined, top:centerTitle?6:undefined, minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: tableStyle ? c.onTableHeader : c.text, fontSize: 24 }}>×</Text></Pressable>
        </View>
        {scrollable ? <FormScrollView scrollEnabled={scrollEnabled} style={{ flexShrink: 1, minHeight: 0 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: width < 380 ? 12 : 20, gap: 12 }}>{children}</FormScrollView>
          : <View style={{ flex: 1, minHeight: 0 }}>{children}</View>}
        {footer}
      </View>
    </KeyboardFrame></View>
    </KeyboardFocusBoundary>
  </Modal>;
}
