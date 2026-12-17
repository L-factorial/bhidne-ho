"""Original frontend contracts exercised against disposable native gateways."""
import asyncio
import io
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
from unittest.mock import patch

import httpx
import pytest
from psycopg_pool import AsyncConnectionPool

from app.auth.postgres import PostgresAuthService
from app.durable_games import bootstrap
import distributed_process_support
from distributed_process_support import cluster


@pytest.fixture
def previous_release(tmp_path, monkeypatch):
    """With a trusted release ref, exercise its client after upgrading a disposable v44 DB."""
    ref = os.getenv('PREVIOUS_CLIENT_REF')
    if not ref:
        return None
    for name in ('POSTGRES_TEST_BIN', 'REDIS_TEST_SERVER'):
        if not os.getenv(name):
            pytest.fail(f'{name} is required for previous-client acceptance')
    commit = subprocess.check_output(
        ['git', 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], text=True
    ).strip()
    archive = subprocess.check_output(['git', 'archive', commit, 'client/src', 'client/package.json', 'client/package-lock.json'])
    with tarfile.open(fileobj=io.BytesIO(archive)) as files:
        files.extractall(tmp_path, filter='data')
    client = Path(__file__).resolve().parents[1] / 'client'
    old_client = tmp_path / 'client'
    if (client / 'package-lock.json').read_bytes() == (old_client / 'package-lock.json').read_bytes() and (client / 'node_modules').is_dir():
        (old_client / 'node_modules').symlink_to(client / 'node_modules', target_is_directory=True)
    else:
        subprocess.run(['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], cwd=old_client, check=True)
    script = tmp_path / 'tests' / 'original-ui-acceptance.mts'
    script.parent.mkdir()
    shutil.copyfile(Path(__file__).with_name(script.name), script)
    print(f'Testing client {commit} against the working backend')
    account = {}

    async def upgrade(settings):
        baseline = tuple(m for m in bootstrap.MIGRATIONS if m[0] <= 44)
        with patch.object(bootstrap, 'MIGRATIONS', baseline):
            await bootstrap.initialize(settings)
        async with AsyncConnectionPool(settings.database, open=False) as pool:
            account['user'] = await PostgresAuthService(pool).sign_up(
                'existing_player', 'existing-player-test-password')
            await bootstrap.migrate_pool(pool)
            await bootstrap.verify_dataset(pool)
            print(f'Upgraded disposable schema 44 to {bootstrap.MIGRATIONS[-1][0]}')

    monkeypatch.setattr(distributed_process_support, 'initialize', upgrade)
    return script, account


async def test_original_ui_adapters_against_native_cluster(previous_release, cluster):
    script = Path(__file__).with_name('original-ui-acceptance.mts')
    if previous_release:
        script, account = previous_release
        user = account['user']
        async with httpx.AsyncClient(base_url=cluster.urls[0]) as client:
            me = await client.get('/auth/me', headers={'Authorization': 'Bearer ' + user.token})
            assert me.status_code == 200 and me.json()['user_id'] == user.user_id
            login = await client.post('/auth/signin', json={
                'username': user.username, 'password': 'existing-player-test-password'})
            assert login.status_code == 200 and login.json()['user_id'] == user.user_id
            print('Existing session and fresh sign-in passed')
    node = shutil.which('node')
    if not node:
        if previous_release:
            pytest.fail('Node 22+ is required for previous-client acceptance')
        pytest.skip('Node 22+ is required for original UI adapter acceptance.')
    process = await asyncio.create_subprocess_exec(
        node, '--experimental-strip-types', str(script),
        env={**os.environ, 'ORIGINAL_UI_TEST_URL': cluster.urls[1]},
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
    )
    try:
        output, _ = await asyncio.wait_for(process.communicate(), 600)
        assert process.returncode == 0, output.decode()[-8000:]
        assert output.count(b'PASS') == 7, output.decode()
        for line in output.decode().splitlines():
            if line.startswith(('TIMING', 'PASS')):
                print(line)
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
