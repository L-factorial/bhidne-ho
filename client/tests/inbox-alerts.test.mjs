import test from 'node:test';
import assert from 'node:assert/strict';
import {InboxAlerts} from '../src/notifications/inboxAlerts.ts';

test('older pages and backfilled chats stay silent while concurrent arrivals remain eligible',()=>{
 const alerts=new InboxAlerts();
 const first={created_at:100},older={created_at:50},newer={created_at:101};
 assert.deepEqual(alerts.eligible('a',[first],true),[]);
 assert.deepEqual(alerts.eligible('a',[newer,first,older],false),[newer]);
 assert.deepEqual(alerts.eligible('a',[older],false),[]);
 assert.deepEqual(alerts.eligible('a',[{created_at:100}],false),[]);
 assert.deepEqual(alerts.eligible('b',[older],false),[older]);
 assert.deepEqual(alerts.eligible('b',[newer,first],true),[newer,first]);
});
