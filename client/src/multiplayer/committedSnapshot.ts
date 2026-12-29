type Revisioned = {table_id?:string;table_revision?:number;durable_game_id?:string|null;game?:{revision:number}|null};
// An HTTP recovery read can finish after a newer WebSocket-driven read.
export function committedSnapshot<T extends Revisioned>(current:T|null,next:T):T {
  if(current && current.table_id===next.table_id &&
    ((current.table_revision??0)>(next.table_revision??0) ||
      (current.durable_game_id===next.durable_game_id &&
       (current.game?.revision??0)>(next.game?.revision??0))))return current;
  return next;
}

// Only a newer revision of the table already being viewed can replace its
// match. An invitation targeting a different match must stay match-specific.
type TableView = Revisioned & {match_id?:string;status?:string};
export function followsRematch(current:TableView|null, selected:string|undefined, next:TableView){
  return !!current?.table_id && current.status!=='ended' && !!selected && current.match_id===selected
    && !!next.match_id && next.match_id!==selected && next.table_id===current.table_id
    && current.table_revision!==undefined && next.table_revision!==undefined
    && next.table_revision>current.table_revision;
}
