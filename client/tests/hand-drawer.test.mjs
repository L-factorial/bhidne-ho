import test from 'node:test';
import assert from 'node:assert/strict';
import { handDrawerControls } from '../src/multiplayer/handDrawer.ts';

for (const initial of [false, true]) {
  test('only the player changes the tray when initially ' + (initial ? 'expanded' : 'collapsed'), () => {
    let expanded = initial;
    const summary = { open: false, close() { this.open = false; } };
    const tray = () => handDrawerControls(expanded, value => { expanded = value; }, summary);
    assert.equal(tray().open, initial);
    tray().toggle();
    assert.equal(tray().open, !initial);
    summary.open = true;
    assert.equal(tray().open, false);
    summary.close();
    assert.equal(tray().open, !initial);
    summary.open = true;
    tray().toggle();
    assert.equal(summary.open, false);
    assert.equal(tray().open, true);
    tray().toggle();
    assert.equal(tray().open, false);
  });
}
