const assert = require('node:assert/strict');

exports.openRoomHatterika = async page => {
  await page.getByTestId('room-hero').waitFor();
  const create = page.getByRole('button', { name: 'Create game', exact: true });
  await create.waitFor();
  assert.equal(await page.getByTestId('hatterika-open').count(), 0);
  assert.equal(await page.getByText('Hatterika!', { exact: true }).count(), 0);
  await create.click();
  const choices = page.getByTestId('create-game-choices');
  await choices.waitFor();
  assert.equal(await choices.getByRole('tab').count(), 4);
  await choices.getByRole('tab', { name: 'Hatterika!' }).click();
  await page.getByRole('button', { name: 'Open table', exact: true }).click();
};
