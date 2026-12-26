const assert = require('node:assert/strict');

module.exports = async function checkOutline(locator) {
  const [frame, outline] = await locator.evaluate(node => [node.parentElement, node].map(element => {
    const style = getComputedStyle(element);
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height, corners: [
      style.borderTopLeftRadius, style.borderTopRightRadius,
      style.borderBottomLeftRadius, style.borderBottomRightRadius,
    ] };
  }));
  assert.deepEqual(outline, frame, 'outline should follow every corner of its container');
};
