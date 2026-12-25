exports.skipPracticeDeclaration = async page => {
  const detector = page.getByTestId('marriage-tunnela-detector');
  const collapsed = page.getByTestId('hand-attention-collapsed');
  if (await collapsed.isVisible()) await collapsed.click();
  const choose = detector.getByRole('button');
  const preview = (await choose.getAttribute('aria-label')).includes('detected');
  await choose.click();
  if (preview) await page.getByRole('button', { name: 'Skip showing Tunella' }).click();
  await detector.waitFor({ state: 'detached' });
  const expanded = page.getByTestId('hand-attention-expanded');
  if (await expanded.isVisible()) await expanded.click();
};
