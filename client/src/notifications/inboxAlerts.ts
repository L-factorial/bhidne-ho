// The paged inbox is newest first. Unread history can enter the visible list
// on "Load more" or when newer messages are acknowledged.
export class InboxAlerts {
  private session?: string;
  private baseline?: number;

  eligible<T extends {created_at:number}>(session:string, rows:T[], hasOlder:boolean):T[] {
    if(this.session!==session){
      this.session=session;
      // Only the first successful response can establish a silent baseline.
      // A later burst of arrivals may itself make a previously short inbox paged.
      this.baseline=hasOlder ? rows[0]?.created_at : undefined;
    }
    const baseline=this.baseline;
    return baseline===undefined ? rows : rows.filter(row=>row.created_at>baseline);
  }
}
