from contextlib import asynccontextmanager
import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.auth.service import InMemoryAuthService
from app.auth.postgres import PostgresAuthService
from app.hatterika import http as hatterika
from app.database import Database
from app.durable_games import DurableCommandRuntime, InMemoryGameStore, PostgresGameStore
from app.games.echo import EchoCommandTarget, EchoGameEngine
from app.runtime.game_registry import GameRegistry
from app.multiplayer.connection_manager import ConnectionManager
from app.multiplayer.lifecycle import RoomLifecycle
from app.multiplayer.presence import PresenceService
from app.multiplayer.room_service import RoomService
from app.multiplayer.room_catalog import PostgresRoomCatalog
from app.multiplayer.room_chat import RoomChatService
from app.multiplayer.table_social import TableSocialService
from app.multiplayer.participation import GameParticipation
from app.multiplayer.room_pokes import RoomPokeService
from app.multiplayer.player_phrases import PlayerPhraseService, PostgresPlayerPhraseService
from app.multiplayer.player_profiles import PlayerProfileService, PostgresPlayerProfileService
from app.runtime.game_runtime import GameRuntime
from app.transport import game_actions, http, room_pokes, websocket, player_profiles, room_chat
from app.test_games.service import TestGameService
from app.test_games.http import router as test_game_router
from app.social_auth.config import SocialAuthConfig
from app.social_auth.http import router as social_auth_router
from app.social_auth.service import SocialAuthService
from app.social_auth.store import InMemorySocialIdentityStore, PostgresSocialIdentityStore
from app.social_auth.verifiers import configured_verifiers
from app.social_auth.browser import BrowserSocialAuth
from app.social_auth.browser_store import MemoryBrowserAttempts, PostgresBrowserAttempts
from app.social_auth.browser_http import router as browser_social_router
from app.players.http import router as players_router
from app.players.service import PlayerSocialService
from app.players.store import InMemoryPlayerStore, PostgresPlayerStore
from app.ledger import LedgerService, InMemoryLedgerStore, PostgresLedgerStore
from app.ledger.http import router as ledger_router, pending_router as pending_ledger_router


def create_app(*, runtime_mode="legacy", distributed_server=None) -> FastAPI:
    # Application selection is distinct from the legacy engine's durable/memory
    # setting. No environment flag can accidentally enable an incomplete cutover.
    if runtime_mode == "distributed-integration":
        from app.durable_games.application import create_integration_app
        return create_integration_app(distributed_server)
    if runtime_mode != "legacy" or distributed_server is not None:
        raise ValueError("Production distributed activation is unavailable; use an explicit integration assembly.")
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        database_url = os.environ.get("BHIDNE_HO_DATABASE_URL") or os.environ.get("DATABASE_URL")
        game_runtime_mode = os.environ.get("BHIDNE_HO_GAME_RUNTIME_MODE", "durable").strip().lower()
        if game_runtime_mode not in {"durable", "memory"}:
            raise RuntimeError("BHIDNE_HO_GAME_RUNTIME_MODE must be 'durable' or 'memory'.")
        if game_runtime_mode == "durable" and not database_url:
            raise RuntimeError(
                "Durable game runtime requires PostgreSQL. Configure BHIDNE_HO_DATABASE_URL, "
                "or explicitly set BHIDNE_HO_GAME_RUNTIME_MODE=memory for emergency rollback."
            )
        app.state.game_runtime_mode = game_runtime_mode
        app.state.guest_login_enabled = os.environ.get("BHIDNE_HO_GUEST_LOGIN_ENABLED") == "1"
        from app.auth.recovery_delivery import RecoveryConfig, RecoveryRuntime
        recovery_config = RecoveryConfig.from_environment()
        if recovery_config and not database_url:
            raise ValueError('Email recovery requires PostgreSQL.')
        database = Database(database_url) if database_url else None
        if database:
            await database.open()
        guests = PostgresAuthService(database.pool) if database else InMemoryAuthService()
        app.state.recovery = RecoveryRuntime(database.pool if database else None, guests, recovery_config)
        rooms = RoomService(PostgresRoomCatalog(database.pool) if database else None)
        connections = ConnectionManager(rooms)
        app.state.guests = guests
        app.state.auth = guests
        app.state.rooms = rooms
        app.state.presence = PresenceService(rooms)
        app.state.connections = connections
        app.state.database = database
        game_store = (PostgresGameStore(database.pool)
                      if game_runtime_mode == "durable" else InMemoryGameStore())
        app.state.durable_game_runtime = DurableCommandRuntime(game_store)
        app.state.player_profiles = PostgresPlayerProfileService(database.pool) if database else PlayerProfileService()
        app.state.players = PlayerSocialService(
            PostgresPlayerStore(database.pool) if database else InMemoryPlayerStore(app.state.player_profiles),
        )
        app.state.ledger = LedgerService(
            PostgresLedgerStore(database.pool) if database else InMemoryLedgerStore(),
            rooms, app.state.player_profiles, notices=app.state.players.store if not database else None,
        )
        app.state.hatterika = hatterika.Tables(database.pool if database else None, ledger_store=app.state.ledger.store)
        social_store = (PostgresSocialIdentityStore(database.pool, guests, app.state.player_profiles)
                        if database else InMemorySocialIdentityStore(guests, app.state.player_profiles))
        app.state.browser_social_auth = BrowserSocialAuth.from_environment(
            PostgresBrowserAttempts(database.pool) if database else MemoryBrowserAttempts(), social_store)
        from app.account_deletion.runtime import DeletionRuntime
        # The mutable in-memory game runtime has no cross-process erasure boundary.
        # Expose the page/API capability, but activate destructive work only in the
        # distributed assembly with durable checkpoints and room fencing.
        app.state.deletion = DeletionRuntime(database.pool if database else None,app.state.recovery,app.state.browser_social_auth,enabled=False)
        app.state.social_auth = SocialAuthService(
            configured_verifiers(SocialAuthConfig.from_environment()), social_store,
        )
        app.state.player_phrases = PostgresPlayerPhraseService(database.pool) if database else PlayerPhraseService()
        app.state.room_pokes = RoomPokeService(rooms, connections, app.state.player_profiles)
        registry = GameRegistry()
        app.state.game_registry = registry

        def provision_room(room_id: str) -> None:
            # Composition root selects the engine; transport only invokes this hook.
            if registry.get_engine(room_id) is None:
                engine = EchoGameEngine()
                registry.register(room_id, engine, command_target=EchoCommandTarget(engine))

        app.state.provision_room = provision_room
        app.state.runtime = GameRuntime(connections, registry)
        app.state.test_games = TestGameService(rooms, connections, command_runtime=app.state.runtime.commands,
            profiles=app.state.player_profiles, round_summary_seconds=8, ledger=app.state.ledger,
            durable_runtime=app.state.durable_game_runtime, runtime_mode=game_runtime_mode,
            players=app.state.players)
        app.state.hatterika.host = app.state.test_games
        app.state.test_games.hatterika = app.state.hatterika
        app.state.table_social = TableSocialService(app.state.test_games, rooms, connections, app.state.player_profiles, app.state.room_pokes)
        app.state.lifecycle = RoomLifecycle(rooms, connections, app.state.test_games, app.state.players)
        app.state.participation = GameParticipation(app.state.test_games)
        app.state.room_chat = RoomChatService(rooms, app.state.player_profiles, app.state.participation)
        try:
            await app.state.recovery.start()
            async with app.state.hatterika.timers():
                yield
        finally:
            await app.state.recovery.stop()
            await app.state.test_games.close()
            registry.clear()
            if database:
                await database.close()
        # Uvicorn closes active sockets before lifespan teardown.

    app = FastAPI(title="Bhidne Ho", lifespan=lifespan)
    from app.auth.recovery_http import RecoveryNoStore
    app.add_middleware(RecoveryNoStore)
    # Hosted static frontend origins are explicitly configured; local Expo remains supported.
    origins = [f"http://{host}:{port}" for host in ("localhost", "127.0.0.1") for port in (8081, 8083)]
    cors_origins = os.environ.get("BHIDNE_HO_CORS_ORIGINS") or os.environ.get("BHIDNE_CORS_ORIGINS", "")
    origins.extend(origin.strip().rstrip("/") for origin in cors_origins.split(",") if origin.strip())
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["GET", "POST", "DELETE", "PATCH"],
        allow_headers=["Authorization", "Content-Type"],
    )
    from app.auth.recovery_http import router as recovery_router
    from app.moderation.public_policy import router as public_policy_router
    from app.push.http import router as push_router
    app.include_router(push_router)
    app.include_router(public_policy_router)
    app.include_router(recovery_router)
    from app.account_deletion.http import router as deletion_router
    app.include_router(deletion_router)
    from app.player_blocks.http import router as block_router
    app.include_router(block_router)
    from app.moderation.http import router as moderation_router
    app.include_router(moderation_router)
    app.include_router(http.router)
    app.include_router(browser_social_router)
    app.include_router(social_auth_router)
    app.include_router(players_router)
    app.include_router(websocket.router)
    app.include_router(game_actions.router)
    app.include_router(room_pokes.router)
    app.include_router(room_chat.router)
    app.include_router(player_profiles.router)
    app.include_router(hatterika.router)
    app.include_router(test_game_router)
    app.include_router(ledger_router)
    app.include_router(pending_ledger_router)
    static = Path(__file__).parent / "test_ui"
    app.mount("/test-ui", StaticFiles(directory=static), name="test-ui")

    web_dir = os.environ.get("BHIDNE_WEB_DIR")
    if web_dir:
        web = Path(web_dir)
        if not (web / "index.html").is_file():
            raise RuntimeError("BHIDNE_WEB_DIR must contain the exported frontend index.html")
        @app.get('/privacy', include_in_schema=False)
        @app.get('/support', include_in_schema=False)
        @app.get('/terms', include_in_schema=False)
        @app.get('/community-rules', include_in_schema=False)
        @app.get('/verify-email/', include_in_schema=False)
        @app.get('/delete-account', include_in_schema=False)
        async def delete_account_page():
            return FileResponse(web / 'index.html', headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
        # API and WebSocket routes must precede this catch-all static mount.
        app.mount("/", StaticFiles(directory=web, html=True), name="web")
    else:
        @app.get("/", include_in_schema=False)
        async def test_console():
            return FileResponse(static / "index.html")

    return app


app = create_app()
