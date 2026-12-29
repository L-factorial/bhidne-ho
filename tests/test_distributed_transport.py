from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.auth.service import AuthenticationError
from app.durable_games.transport import create_router


class Auth:
    async def authenticate(self, token):
        if token != 'valid':
            raise AuthenticationError()
        return SimpleNamespace(user_id='user-00000000-0000-0000-0000-000000000001')


class Ingress:
    def __init__(self): self.calls = []
    async def submit(self, actor, target, body):
        self.calls.append((actor,target.kind,body))
        return dict(status='pending',command_id=body['command_id'])
    async def status(self, actor, lane, command):
        self.calls.append((actor,str(lane),command))
        return dict(status='pending',command_id=command)


class Gateway:
    def __init__(self): self.handles = {}; self.acks = []; self.removed = []
    async def subscribe(self, actor, client, lane, send, *, on_close, paused):
        assert paused
        handle = uuid4(); self.handles[handle]=(actor,client,lane,send);return handle
    def subscription_cursor(self, handle): return 4
    def activate(self, handle): assert handle in self.handles
    async def acknowledge(self, handle, seq):
        if seq > 4: raise ValueError('Not offered')
        self.acks.append((handle,seq));return seq
    def unsubscribe(self, handle): self.handles.pop(handle,None);self.removed.append(handle)


@pytest.fixture
def fixture():
    app=FastAPI(); ingress=Ingress(); gateway=Gateway()
    app.include_router(create_router(auth=Auth(),hosted=ingress,chat=ingress,social=ingress,gateway=gateway,allowed_origins={'https://game.test'}))
    with TestClient(app) as client:
        yield client,ingress,gateway


def test_actor_from_bearer_and_payload_impersonation_rejected(fixture):
    c,i,_=fixture
    body=dict(target=dict(kind='room',room_id='room'),body=dict(command_id='same',command='leave-room',payload={}))
    assert c.post('/distributed/commands',json=body).status_code==401
    result=c.post('/distributed/commands',json=body,headers={'Authorization':'Bearer valid'})
    assert result.status_code==200 and result.headers['cache-control']=='no-store'
    assert i.calls[0][0].endswith('0001')
    body['actor']='someone-else'
    assert c.post('/distributed/commands',json=body,headers={'Authorization':'Bearer valid'}).status_code==422
    assert len(i.calls)==1


def test_status_uses_authenticated_actor(fixture):
    c,i,_=fixture;lane=uuid4()
    assert c.get(f'/distributed/commands/{lane}/same',headers={'Authorization':'Bearer valid'}).json()['status']=='pending'
    assert i.calls[0][1:]==(str(lane),'same')


def test_socket_handshake_ack_and_disconnect_cleanup(fixture):
    c,_,g=fixture
    with c.websocket_connect('/distributed/delivery',headers={'origin':'https://game.test'}) as ws:
        ws.send_json(dict(type='AUTH',token='valid',client_id='phone'));assert ws.receive_json()=={'type':'READY'}
        ws.send_json(dict(type='SUBSCRIBE',subscription_id='mine',lane_id=str(uuid4())))
        assert ws.receive_json()['cursor']==4
        ws.send_json(dict(type='ACK',subscription_id='mine',scanned_sequence=4));assert ws.receive_json()['type']=='ACKED'
        ws.send_json(dict(type='PING'));assert ws.receive_json()['type']=='PONG'
    assert not g.handles and len(g.acks)==1


@pytest.mark.parametrize('frame',[dict(type='ACK',subscription_id='foreign',scanned_sequence=4),dict(type='ACK',subscription_id='mine',scanned_sequence=5)])
def test_unknown_or_unoffered_ack_closes_socket(fixture,frame):
    c,_,g=fixture
    with c.websocket_connect('/distributed/delivery') as ws:
        ws.send_json(dict(type='AUTH',token='valid',client_id='phone'));ws.receive_json()
        ws.send_json(dict(type='SUBSCRIBE',subscription_id='mine',lane_id=str(uuid4())));ws.receive_json()
        ws.send_json(frame)
        with pytest.raises(WebSocketDisconnect): ws.receive_json()
    assert not g.acks and not g.handles


def test_bad_origin_and_auth_never_subscribe(fixture):
    c,_,g=fixture
    with pytest.raises(WebSocketDisconnect):
        with c.websocket_connect('/distributed/delivery',headers={'origin':'https://evil.test'}): pass
    with c.websocket_connect('/distributed/delivery') as ws:
        ws.send_json(dict(type='AUTH',token='invalid',client_id='phone'))
        with pytest.raises(WebSocketDisconnect): ws.receive_json()
    assert not g.handles


@pytest.mark.parametrize('origin', [
    'https://prod.bhidne-ho.lfactorial.com',
    'https://api.prod.bhidne-ho.lfactorial.com',
])
def test_production_browser_and_native_origins_still_require_auth(origin):
    from pathlib import Path
    template = Path(__file__).parents[1] / 'deploy/provision/templates/runtime.env.j2'
    setting = next(line for line in template.read_text().splitlines()
                   if line.startswith('BHIDNE_DISTRIBUTED_ORIGINS='))
    assert setting == ('BHIDNE_DISTRIBUTED_ORIGINS={{ client_origin }},'
                       'https://api.prod.bhidne-ho.lfactorial.com')
    origins = {'https://prod.bhidne-ho.lfactorial.com',
               'https://api.prod.bhidne-ho.lfactorial.com'}
    app = FastAPI()
    ingress, gateway = Ingress(), Gateway()
    app.include_router(create_router(auth=Auth(), hosted=ingress, chat=ingress,
        social=ingress, gateway=gateway, allowed_origins=origins))
    with TestClient(app) as client:
        with client.websocket_connect('/distributed/delivery', headers={'origin': origin}) as ws:
            ws.send_json(dict(type='AUTH', token='valid', client_id='phone'))
            assert ws.receive_json() == {'type': 'READY'}
            ws.send_json(dict(type='PING'))
            assert ws.receive_json() == {'type': 'PONG'}
        with client.websocket_connect('/distributed/delivery', headers={'origin': origin}) as ws:
            ws.send_json(dict(type='AUTH', token='invalid', client_id='phone'))
            with pytest.raises(WebSocketDisconnect):
                ws.receive_json()
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect('/distributed/delivery', headers={
                'origin': 'https://api.prod.bhidne-ho.lfactorial.com.evil.test'}):
                pass
    assert not gateway.handles and not ingress.calls


def test_read_routes_bind_actor_selection_cursor_and_bounds():
    calls=[]
    class Reads:
        def __init__(self): self.hosted=self.chat=self.social=self
        async def room(self,room,actor,**kw): calls.append((actor,room,kw));return {'snapshot':{'private':'own'}}
        async def recipient(self,actor): calls.append((actor,'recipient'));return {'lane_id':str(uuid4())}
        async def streams(self,actor,**kw): calls.append((actor,'streams',kw));return {'items':[],'next_lane_id':None}
        async def page(self,actor,lane,**kw): calls.append((actor,'history',kw));return {'items':[],'next_sequence':None}
        async def unread_notifications(self,actor,**kw): calls.append((actor,'unread',kw));return {'items':[],'next_before':None}
        async def legacy_notifications(self,actor,**kw): calls.append((actor,'legacy',kw));return {'source':'legacy','items':[],'next_before':None}
    app=FastAPI();i=Ingress();app.include_router(create_router(auth=Auth(),hosted=i,chat=i,social=i,gateway=Gateway(),allowed_origins=set(),reads=Reads()))
    with TestClient(app) as c:
        headers={'Authorization':'Bearer valid'};table=uuid4()
        assert c.get('/distributed/rooms/r').status_code==401
        response=c.get(f'/distributed/rooms/r?table_id={table}',headers=headers)
        assert response.status_code==200 and response.headers['cache-control']=='no-store'
        assert str(calls[-1][2]['table_id'])==str(table)
        assert c.post('/distributed/streams/recipient',headers=headers).status_code==200
        assert c.get('/distributed/streams/social?limit=101',headers=headers).status_code==422
        assert c.get('/distributed/streams/social',headers=headers).status_code==200
        assert c.get(f'/distributed/history/chat/{uuid4()}?after=3',headers=headers).status_code==200
        assert calls[-1][2]['after']==3
        assert c.get('/distributed/ui/notifications').status_code==401
        assert c.get('/distributed/ui/notifications?before_at=bad',headers=headers).status_code==422
        assert c.get(f'/distributed/ui/notifications?before_at=2020-01-01Z&before_id={table}',headers=headers).status_code==200
        assert calls[-1][2]['before']==dict(at='2020-01-01Z',id=str(table))
        assert c.get('/distributed/legacy/notifications?before_at=bad',headers=headers).status_code==422
        assert c.get('/distributed/legacy/notifications',headers=headers).json()['source']=='legacy'
        assert all(row[0].endswith('0001') for row in calls)


def test_room_catalog_creation_binds_actor_and_preserves_original_request():
    calls=[]
    class Catalog:
        async def create(self,actor,body):
            calls.append((actor,body));return dict(command_id=body['command_id'],status='accepted',room_id='a'*32)
    app=FastAPI();i=Ingress();app.include_router(create_router(auth=Auth(),hosted=i,chat=i,social=i,gateway=Gateway(),allowed_origins=set(),catalog=Catalog()))
    with TestClient(app) as c:
        body=dict(command_id='same',name='Room',visibility='private',invitees=[])
        assert c.post('/distributed/rooms',json=body).status_code==401
        first=c.post('/distributed/rooms',json=body,headers={'Authorization':'Bearer valid'})
        second=c.post('/distributed/rooms',json=body,headers={'Authorization':'Bearer valid'})
        assert first.json()==second.json() and first.headers['cache-control']=='no-store'
        assert calls[0][0].endswith('0001') and calls[0][1]==body
        assert c.post('/distributed/rooms',json=dict(body,actor='foreign'),headers={'Authorization':'Bearer valid'}).status_code==422


@pytest.mark.parametrize('authorized', [True, False])
def test_socket_presence_uses_authenticated_actor_and_authorized_room(authorized):
    from app.durable_games.redis_presence import ConnectionPresence
    from app.durable_games.queries import QueryAccessDenied
    class Presence:
        def __init__(self): self.entries = {}; self.attached = []
        def attach(self, actor, *, room_id=None):
            entry = ConnectionPresence('boot', uuid4().hex, actor, room_id)
            self.entries[entry.connection_id] = entry
            self.attached.append(entry)
            return entry
        async def detach(self, entry): self.entries.pop(entry.connection_id, None)
    p, g, i = Presence(), Gateway(), Ingress()
    looked_up = []
    async def room(actor, lane):
        looked_up.append((actor, lane))
        if not authorized: raise QueryAccessDenied('no access')
        return 'authorized-room'
    app = FastAPI()
    app.include_router(create_router(auth=Auth(), hosted=i, chat=i, social=i, gateway=g,
        allowed_origins=set(), presence=p, presence_room=room))
    with TestClient(app) as c:
        with c.websocket_connect('/distributed/delivery') as ws:
            ws.send_json(dict(type='AUTH', token='invalid', client_id='phone'))
            with pytest.raises(WebSocketDisconnect): ws.receive_json()
        assert not p.attached
        with c.websocket_connect('/distributed/delivery') as ws:
            ws.send_json(dict(type='AUTH', token='valid', client_id='phone'))
            assert ws.receive_json()['type'] == 'READY'
            assert len(p.entries) == 1
            lane = str(uuid4())
            ws.send_json(dict(type='SUBSCRIBE', subscription_id='one', lane_id=lane))
            if not authorized:
                with pytest.raises(WebSocketDisconnect): ws.receive_json()
            else:
                assert ws.receive_json()['type'] == 'SUBSCRIBED'
                ws.send_json(dict(type='SUBSCRIBE', subscription_id='two', lane_id=str(uuid4())))
                assert ws.receive_json()['type'] == 'SUBSCRIBED'
                assert len(p.entries) == 2  # One user and one shared room registration.
                ws.send_json(dict(type='UNSUBSCRIBE', subscription_id='one'))
                ws.send_json(dict(type='PING')); ws.receive_json()
                assert len(p.entries) == 2
                ws.send_json(dict(type='UNSUBSCRIBE', subscription_id='two'))
                ws.send_json(dict(type='PING')); ws.receive_json()
                assert len(p.entries) == 1
        assert not p.entries and not g.handles
        assert all(e.user_id.endswith('0001') for e in p.attached)
        assert len(p.attached) == (2 if authorized else 1)


def test_original_ui_read_routes_are_authenticated_and_use_explicit_projections():
    class Views:
        def __init__(self): self.calls = []
        async def lobby(self, who, **kwargs):
            self.calls.append(('lobby', who, kwargs));return dict(items=[], next_room_id=None)
        async def activity(self, who, **kwargs):
            self.calls.append(('activity', who, kwargs));return dict(items=[], next_room_id=None)
        async def room(self, room, who, **kwargs):
            self.calls.append(('room', who, dict(room=room, **kwargs)));return dict(room_id=room, snapshot=None)
        async def game_view(self, room, who, **kwargs):
            self.calls.append(('game', who, dict(room=room, **kwargs)));return dict(room_id=room, status='empty')
        async def member_profiles(self, room, who, **kwargs):
            self.calls.append(('members', who, dict(room=room, **kwargs)));return dict(items=[], next_user_id=None)
    views = Views()
    app = FastAPI()
    ingress = Ingress()
    app.include_router(create_router(auth=Auth(), hosted=ingress, chat=ingress, social=ingress,
        gateway=Gateway(), allowed_origins={'https://game.test'}, reads=SimpleNamespace(hosted=views)))
    with TestClient(app) as client:
        routes = ['/ui/rooms', '/ui/rooms/room', '/ui/rooms/room/game', '/ui/rooms/room/members',
                  '/ui/memberships', '/ui/active-tables']
        for route in routes:
            assert client.get('/distributed' + route).status_code == 401
        assert views.calls == []
        for route in routes:
            response = client.get('/distributed' + route, headers={'Authorization': 'Bearer valid'})
            assert response.status_code == 200
            assert response.headers['cache-control'] == 'no-store'
        assert all(call[1] == 'user-00000000-0000-0000-0000-000000000001' for call in views.calls)
        assert views.calls[1][2] == dict(room='room', invitation_preview=True)
        assert views.calls[2][2] == dict(room='room', match_id=None)
        assert views.calls[4][2]['memberships'] is True
        assert 'memberships' not in views.calls[5][2]
        assert ingress.calls == []


def test_new_socket_negotiates_deltas_and_ephemeral_route_binds_actor():
    class ModernGateway(Gateway):
        store=SimpleNamespace(is_view_lane=True)
        async def subscribe(self,*args,deltas=False,**kwargs):
            assert deltas
            return await super().subscribe(*args,**kwargs)
    i,g=Ingress(),ModernGateway()
    app=FastAPI()
    app.include_router(create_router(auth=Auth(),hosted=i,chat=i,social=i,gateway=g,
        allowed_origins=set(),ephemeral=i))
    with TestClient(app) as c:
        body=dict(target=dict(kind='table',room_id='room',table_id=str(uuid4())),
            body=dict(command_id='live',command='send-chat',payload={'text':'Hello'}))
        assert c.post('/distributed/ephemeral',json=body).status_code==401
        response=c.post('/distributed/ephemeral',json=body,headers={'Authorization':'Bearer valid'})
        assert response.status_code==200 and response.headers['cache-control']=='no-store'
        assert i.calls[0][0].endswith('0001') and i.calls[0][1]=='table'
        with c.websocket_connect('/distributed/delivery') as ws:
            ws.send_json(dict(type='AUTH',token='valid',client_id='phone'))
            assert ws.receive_json()==dict(type='READY',capabilities=['view-delta-v1','ephemeral-v1'])
            ws.send_json(dict(type='SUBSCRIBE',subscription_id='one',lane_id=str(uuid4()),
                capabilities=['view-delta-v1','ephemeral-v1']))
            assert ws.receive_json()['type']=='SUBSCRIBED'
    assert not g.handles


def test_session_connection_signals_use_authorized_scopes_and_navigation_keeps_socket_alive():
    class Presence:
        def __init__(self):self.detached=[]
        def attach(self,actor,room_id=None):return (actor,room_id,uuid4())
        async def detach(self,entry):self.detached.append(entry)
    class Connections:
        def __init__(self):self.calls=[]
        async def subscribe(self,identity,actor,room,lane,alias):self.calls.append(('subscribe',identity,actor,room,alias))
        async def unsubscribe(self,identity,alias):self.calls.append(('unsubscribe',identity,alias))
        async def refresh(self,identity):self.calls.append(('refresh',identity))
        async def close(self,identity):self.calls.append(('close',identity))
    presence,leases=Presence(),Connections()
    app=FastAPI();ingress=Ingress();gateway=Gateway()
    public=uuid4()
    async def room(actor,lane):return '__public_lobby__' if lane==public else 'room'
    app.include_router(create_router(auth=Auth(),hosted=ingress,chat=ingress,social=ingress,gateway=gateway,
        allowed_origins=(),presence=presence,presence_room=room,session_connections=leases))
    with TestClient(app) as client:
        with client.websocket_connect('/distributed/delivery') as ws:
            ws.send_json(dict(type='AUTH',token='valid',client_id='phone'));ws.receive_json()
            ws.send_json(dict(type='SUBSCRIBE',subscription_id='lobby',lane_id=str(public)));ws.receive_json()
            assert not leases.calls
            ws.send_json(dict(type='SUBSCRIBE',subscription_id='table',lane_id=str(uuid4())));ws.receive_json()
            assert leases.calls[0][0]=='subscribe' and leases.calls[0][3:] == ('room','table')
            assert leases.calls[0][2].endswith('0001')
            ws.send_json(dict(type='UNSUBSCRIBE',subscription_id='table'))
            ws.send_json(dict(type='PING'));ws.receive_json()
            assert [c[0] for c in leases.calls]==['subscribe','unsubscribe','refresh']
        assert leases.calls[-1][0]=='close'
        assert len(presence.detached)==3  # Lobby, room, authenticated socket.


def test_lease_cleanup_failure_still_detaches_presence_handles():
    class Presence:
        def __init__(self):self.detached=[]
        def attach(self,actor,room_id=None):return uuid4()
        async def detach(self,entry):self.detached.append(entry)
    class Connections:
        async def close(self,identity):raise RuntimeError('Database unavailable')
    presence=Presence()
    app=FastAPI();ingress=Ingress();gateway=Gateway()
    async def room(actor,lane):return 'room'
    app.include_router(create_router(auth=Auth(),hosted=ingress,chat=ingress,social=ingress,gateway=gateway,
        allowed_origins=(),presence=presence,presence_room=room,session_connections=Connections()))
    with TestClient(app) as client:
        with client.websocket_connect('/distributed/delivery') as ws:
            ws.send_json(dict(type='AUTH',token='valid',client_id='phone'));ws.receive_json()
    assert len(presence.detached)==1


def test_room_creation_returns_actionable_rules_denial_without_exposing_other_denials():
    from app.moderation.policy import CommunityRulesRequired
    from app.durable_games.queries import QueryAccessDenied

    class Catalog:
        error = CommunityRulesRequired()

        async def create(self, actor, body):
            raise self.error

    catalog = Catalog()
    app = FastAPI()
    ingress = Ingress()
    app.include_router(create_router(auth=Auth(), hosted=ingress, chat=ingress,
        social=ingress, gateway=Gateway(), allowed_origins=set(), catalog=catalog))
    with TestClient(app) as client:
        def submit():
            return client.post('/distributed/rooms', headers={'Authorization': 'Bearer valid'},
                json=dict(command_id='rules-retry', name='Room', invitees=[]))
        response = submit()
        assert response.status_code == 403
        assert response.json()['detail'] == {
            'code': 'COMMUNITY_RULES_REQUIRED',
            'message': 'Open Profile and accept the community rules before sending invitations or using chat.',
        }
        catalog.error = QueryAccessDenied('Private account detail')
        assert submit().json() == {'detail': 'Access denied.'}


def test_pending_ledger_discovery_binds_actor_cursor_and_page_bounds():
    calls = []
    class LedgerReads:
        async def pending_rooms(self, actor, **options):
            calls.append((actor, options))
            return dict(items=[dict(room_id='member-room', name='Friday cards')], next_room_id=None)
    app = FastAPI()
    ingress = Ingress()
    app.include_router(create_router(auth=Auth(), hosted=ingress, chat=ingress, social=ingress,
        gateway=Gateway(), allowed_origins=set(), reads=SimpleNamespace(ledger=LedgerReads())))
    with TestClient(app) as client:
        path = '/distributed/ledger/rooms'
        headers = {'Authorization': 'Bearer valid'}
        assert client.get(path).status_code == 401
        assert calls == []
        response = client.get(path + '?after_room_id=Friday%20%26%20cards&limit=2', headers=headers)
        assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
        assert calls == [('user-00000000-0000-0000-0000-000000000001', dict(after_room_id='Friday & cards', limit=2))]
        assert response.json()['items'][0]['room_id'] == 'member-room'
        assert client.get(path + '?limit=101', headers=headers).status_code == 422
        assert client.get(path + '?after_room_id=' + 'a' * 129, headers=headers).status_code == 422
        assert len(calls) == 1 and ingress.calls == []


def test_live_poke_status_distinguishes_authorization_from_transient_failures():
    from app.durable_games.ephemeral import PokeRateLimited, PokeUnavailable
    from app.durable_games.pokes import PokeConflict
    from app.durable_games.queries import QueryAccessDenied

    class RejectedPoke:
        async def submit(self, actor, target, body):
            raise failure()

    app, ingress = FastAPI(), Ingress()
    app.include_router(create_router(auth=Auth(), hosted=ingress, chat=ingress, social=ingress,
                                     gateway=Gateway(), allowed_origins=set(), ephemeral=RejectedPoke()))
    body = dict(target=dict(kind='table', room_id='room', table_id=str(uuid4())),
                body=dict(command_id='poke', command='send-poke', payload={'text':'Hi'}))
    with TestClient(app) as client:
        for failure, status in [(PokeConflict, 409), (PokeRateLimited, 429),
                                (PokeUnavailable, 503), (QueryAccessDenied, 403)]:
            response = client.post('/distributed/ephemeral', json=body, headers={'Authorization':'Bearer valid'})
            assert response.status_code == status


def test_ack_after_send_disconnect_does_not_close_socket_twice(fixture, monkeypatch):
    from starlette.websockets import WebSocket
    client, _, gateway = fixture
    original = WebSocket.close
    closes = []

    async def close(socket, *args, **kwargs):
        closes.append(socket)
        return await original(socket, *args, **kwargs)

    async def disconnected(handle, seq):
        await current[0].close(code=1001)
        raise ValueError('Unconfirmed delivery')

    current = []
    accept = WebSocket.accept

    async def capture(socket, *args, **kwargs):
        current.append(socket)
        await accept(socket, *args, **kwargs)

    monkeypatch.setattr(WebSocket, 'accept', capture)
    monkeypatch.setattr(WebSocket, 'close', close)
    monkeypatch.setattr(gateway, 'acknowledge', disconnected)
    with client.websocket_connect('/distributed/delivery') as ws:
        ws.send_json(dict(type='AUTH',token='valid',client_id='phone'))
        ws.receive_json()
        ws.send_json(dict(type='SUBSCRIBE',subscription_id='mine',lane_id=str(uuid4())))
        ws.receive_json()
        ws.send_json(dict(type='ACK',subscription_id='mine',scanned_sequence=4))
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    assert len(closes) == 1 and not gateway.handles


def test_stream_revoked_during_ack_keeps_other_subscriptions_alive(fixture, monkeypatch):
    from app.durable_games.delivery import QueryError
    client, _, gateway = fixture
    subscribe = gateway.subscribe
    callbacks = {}

    async def capture(*args, **kwargs):
        handle = await subscribe(*args, **kwargs)
        callbacks[handle] = kwargs['on_close']
        return handle

    async def revoke(handle, seq):
        gateway.unsubscribe(handle)
        await callbacks[handle]('delivery_reconciliation_required')
        raise QueryError('Delivery subscription is closed.')

    monkeypatch.setattr(gateway, 'subscribe', capture)
    monkeypatch.setattr(gateway, 'acknowledge', revoke)
    with client.websocket_connect('/distributed/delivery') as ws:
        ws.send_json(dict(type='AUTH',token='valid',client_id='phone'))
        ws.receive_json()
        for alias in ('one', 'two'):
            ws.send_json(dict(type='SUBSCRIBE',subscription_id=alias,lane_id=str(uuid4())))
            ws.receive_json()
        ws.send_json(dict(type='ACK',subscription_id='one',scanned_sequence=4))
        assert ws.receive_json() == dict(type='STREAM_CLOSED',subscription_id='one')
        ws.send_json(dict(type='PING'))
        assert ws.receive_json()['type'] == 'PONG'
        assert len(gateway.handles) == 1
    assert not gateway.handles and not gateway.acks
