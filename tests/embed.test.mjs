// The game runs inside the site's player (hsargames.com /play/), an iframe whose window is not focused while it boots.
// Start-up's focusFirst() then focuses a button, which fires the window 'focus' event synchronously, before the module
// has finished running: every handler it reaches must use only state that already exists (release check 2026-12-01:
// onForeground() read 'tabSync' before initialization).
export const tests = [
  {
    name: 'embedded in an unfocused iframe (the site player): no script errors during start-up',
    viewports: ['desktop'],
    async run(t) {
      const errors = [];
      const onErr = (e) => errors.push(e.message);
      t.page.on('pageerror', onErr);
      const src = await t.page.evaluate(() => location.href.split('#')[0]);
      await t.page.evaluate((u) => new Promise((res) => {
        document.body.innerHTML = '';
        const f = document.createElement('iframe');
        f.style.cssText = 'width:1280px;height:720px;border:0';
        f.addEventListener('load', () => res());
        document.body.appendChild(f);
        f.src = u; // not focused first: start-up's own focusFirst() then focuses the window, as in the site's player
      }), src);
      const frame = t.page.frames().find((fr) => fr !== t.page.mainFrame());
      await frame.waitForFunction(() => !!window.__game, null, { timeout: 30000 });
      await frame.evaluate(() => window.focus());
      await t.page.waitForTimeout(500);
      t.page.off('pageerror', onErr);
      t.equal(errors.join(' | '), '', 'no uncaught script error in the embedded game');
    },
  },
];
