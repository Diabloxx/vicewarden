// Updates of ViceWarden itself.
import { S } from '/store.js';
import { ask, button, fill, get, h, post, toast } from '/ui.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function checkPanel() {
  try {
    S.info.panel = await post('panel/check');
    if (S.info.panel.latest) return updatePanel();
    toast(`ViceWarden ${S.info.panel.current} is the newest version`);
  } catch (err) { toast(err.message, true); }
}
export function updatePanel() {
  const p = S.info.panel;
  if (p.setup) return ask({ title: `Update to ${p.latest}`, confirm: 'OK', text: 'This server needs one last update by hand. In the panel folder on the server, run git pull and then sudo ./install.sh. After that, this button does it.', submit: async () => '' });
  if (p.waiting) return toast('The update is installed. Stop the panel and start it again.');
  ask({
    title: `Update ViceWarden to ${p.latest}`, confirm: 'Update',
    text: `You run ${p.current}. ${p.service ? 'Only the panel restarts, for a few seconds. The game server keeps running.' : p.restarts ? 'The panel and the game server restart, because this panel runs the game server itself.' : 'The panel cannot restart itself the way it was started. Stop it and start it again afterwards.'} You sign in again after the update.`,
    submit: async () => { const r = await post('panel/update'); r.restarting ? follow(p) : toast('Update installed. Stop the panel and start it again.'); },
  });
}
/** The panel goes away while it updates. Once it is back, the sign-in is gone and the page loads anew. */
async function follow(p) {
  const box = h('div', { class: 'stack' }, h('h2', {}, `Updating to ${p.latest}`), h('p', { class: 'muted' }, 'The page reloads when the panel is back. This takes up to a minute.'));
  const dialog = h('dialog', { oncancel: (e) => e.preventDefault() }, box), started = Date.now();
  document.body.append(dialog);
  dialog.showModal();
  S.updating = true;
  let seen = false, problem = '';
  while (!problem) {
    await sleep(1500);
    try {
      const now = await get('panel');
      if (now.current !== p.current) return location.reload();
      seen ||= now.running;
      if (!now.running && now.error && (seen || Date.now() - started > 5000)) problem = now.error;
    } catch { /* restarting; without a sign-in the page reloads by itself */ }
    if (Date.now() - started > 240e3) problem = 'The panel did not come back in time. Look at its log on the server.';
  }
  S.updating = false;
  S.loadInfo();
  fill(box, h('h2', {}, 'The update did not work'), h('p', { class: 'wrap' }, problem), h('p', { class: 'muted' }, `ViceWarden ${p.current} is still running.`), h('div', { class: 'row end' }, button('Close', () => dialog.remove())));
}
