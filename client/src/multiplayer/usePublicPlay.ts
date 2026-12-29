import {useCallback, useEffect, useRef, useState} from 'react';
import {useVisibleActivity} from '../components/useVisibleActivity';
import type {RoomSnapshot} from '../screens/LiveGameTable';
import {ApiError, sharedRequest} from './api';
import type {PublicGame} from './publicGames';
import type {Session} from './session';

export type PublicHatterikaTable = import('../hatterika/table').Table & {
  me: string; rating?: number; rating_change?: number; public_misses: number;
};
type PublicState = {
  hatterika?: PublicHatterikaTable;
  status: 'idle'|'queued'|'offered'|'confirmed'|'cooldown'|'starting'|'playing'|'finished'|'abandoned';
  action_confirmed?: boolean;
  can_cancel_start?: boolean;
  seated_elsewhere?: boolean;
  waiting?: Partial<Record<PublicGame, number>>;
  nickname?: string; game?: PublicGame; request_id?: string; offer_id?: string; seconds?: number;
  size?: number; confirmed?: number; position?: number; match_id?: string; snapshot?: RoomSnapshot;
};

export type JoinFailure = 'rooms.public_nickname_invalid' | 'rooms.public_join_conflict' |
  'common.session_ended' | 'rooms.public_join_denied' | 'rooms.public_join_busy' | 'rooms.public_join_unknown';

export function publicRequestId() {
  // Non-secret retry identifier. Authentication comes from the session.
  return globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, x => {
    const n = Math.floor(Math.random()*16);
    return (x === 'x' ? n : (n & 3) | 8).toString(16);
  });
}

export function usePublicPlay(session: Session, viewing: boolean) {
  const foreground = useVisibleActivity(true);
  const [state, update] = useState<PublicState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [rejected, setRejected] = useState(false);
  const pendingMove=useRef<{match_id:string;command_id:string}|null>(null);
  const pendingReady = useRef<string | undefined>(undefined);
  const rejectedMove = useRef<string | undefined>(undefined);
  const [expires, setExpires] = useState(0);
  const running = useRef<{controller: AbortController; write: boolean} | null>(null);
  const send = useCallback(async (operation = '', body?: object): Promise<JoinFailure | undefined> => {
    if (running.current?.write || (running.current && !operation)) return;
    running.current?.controller.abort();
    const controller = new AbortController();
    running.current = {controller, write: !!operation};
    if (operation) { setBusy(true); setRejected(false); pendingReady.current=undefined; pendingMove.current=null; rejectedMove.current=undefined; }
    const path = '/distributed/public-play';
    const pollPath=()=>pendingMove.current
      ? path+'?check_command='+encodeURIComponent(pendingMove.current.command_id) : path;
    const apply = (result: PublicState) => {
      if (!result?.status) throw Error();
      update(result);
      setExpires(Date.now() + (result.seconds ?? 0)*1000);
      setError(false);
      if(pendingMove.current){
        if(result.status!=='playing' || result.match_id!==pendingMove.current.match_id || result.action_confirmed===true){
          pendingMove.current=null;
          setRejected(false);
        }else if(result.action_confirmed===false){
          // A late commit can still be observed on a later poll.
          setRejected(true);
        }else setError(true);
      }
      if (rejectedMove.current && (result.status !== 'playing' || result.match_id !== rejectedMove.current)) {
        rejectedMove.current=undefined;
        setRejected(false);
      }
      // An idle snapshot confirms that a lost leave/decline/exit reply is resolved.
      if(result.status==='idle' || (pendingReady.current && (result.status !== 'offered' || result.offer_id !== pendingReady.current))){
        pendingReady.current=undefined;
        setRejected(false);
      }
    };
    try {
      const result = await sharedRequest<PublicState>(operation ? path + '/' + operation : pollPath(),
        session, body, controller.signal);
      if (controller.signal.aborted) return;
      apply(result);
      if (operation === 'join' && result.status === 'idle') return 'rooms.public_join_busy';
    } catch (reason) {
      if (controller.signal.aborted) return;
      if(operation==='action' && body && 'match_id' in body && 'command_id' in body &&
          typeof body.match_id==='string' && typeof body.command_id==='string' &&
          (!(reason instanceof ApiError) || reason.status>=500 || reason.status===408)){
        pendingMove.current={match_id:body.match_id,command_id:body.command_id};
        try {
          const latest=await sharedRequest<PublicState>(pollPath(),session,undefined,controller.signal);
          if(!controller.signal.aborted)apply(latest);
        } catch {
          if(!controller.signal.aborted)setError(true);
        }
        return;
      }
      if (operation === 'join') {
        const status = reason instanceof ApiError ? reason.status : undefined;
        if (status === 422) return 'rooms.public_nickname_invalid';
        if (status === 401) return 'common.session_ended';
        if (status === 403) return 'rooms.public_join_denied';
        if (status === 429) return 'rooms.public_join_busy';
        // A lost reply can follow a committed join. Check once without submitting another join request.
        try {
          const latest = await sharedRequest<PublicState>(path, session, undefined, controller.signal);
          if (controller.signal.aborted) return;
          apply(latest);
          if (latest.status !== 'idle') return;
        } catch (refreshError) {
          if (controller.signal.aborted) return;
          if (refreshError instanceof ApiError && refreshError.status === 401) return 'common.session_ended';
          return 'rooms.public_join_unknown';
        }
        return status === 409 ? 'rooms.public_join_conflict' : 'rooms.public_join_busy';
      }
      if (['accept','leave','decline','exit'].includes(operation)) {
        if (operation==='accept' && body && 'id' in body && typeof body.id==='string') pendingReady.current=body.id;
        try {
          const latest=await sharedRequest<PublicState>(path,session,undefined,controller.signal);
          if(controller.signal.aborted)return;
          apply(latest);
          if(latest.status==='idle'||(operation==='accept'&&!pendingReady.current))return;
        } catch {
          if(controller.signal.aborted)return;
          // A later poll can still confirm the departure.
        }
      }
      if (operation==='action' && body && 'match_id' in body && typeof body.match_id==='string') {
        rejectedMove.current=body.match_id;
      }
      if (operation) setRejected(true);
      else setError(true);
    } finally {
      if (running.current?.controller === controller) {
        running.current = null;
        setBusy(false);
      }
    }
  }, [session.token]);
  useEffect(() => () => {
    running.current?.controller.abort();
    running.current = null;
    pendingMove.current=null;
  }, [send]);
  const delay = state?.status === 'playing' && viewing ? 1000 :
    state?.status === 'idle' || !state ? (viewing ? 5000 : 15000) : 2000;
  useEffect(() => {
    if (!foreground) return;
    void send();
    const timer = setInterval(() => void send(), delay);
    return () => clearInterval(timer);
  }, [foreground, delay, viewing, send]);
  return {state, busy, error, rejected, expires, send};
}
