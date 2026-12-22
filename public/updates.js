// Updates of SixM and of ViceWarden itself.
import { S, can } from '/store.js';
import { ask, button, field, fill, get, h, plural, post, select, toast } from '/ui.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function checkUpdates() {
  const [sixm, panel] = await Promise.allSettled([can('server.control') && post('server/check'), can('panel.update') && post('panel/check')]);
  if (panel.value) S.panel = panel.value;
  await S.loadInfo();
  for (const r of [sixm, panel]) if (r.status === 'rejected') toast(r.reason.message, true);
  if (sixm.value?.latest && !sixm.value.pinned) return updateSixm();
  if (panel.value?.latest) return updatePanel();
  const newest = [sixm.value && !sixm.value.pinned && `SixM ${sixm.value.current}`, panel.value && `ViceWarden ${panel.value.current}`].filter(Boolean);
  if (newest.length) toast(`${newest.join(' and ')} ${newest.length > 1 ? 'are the newest versions' : 'is the newest version'}`);
}
export const WARNINGS = [[0, 'Now'], [1, 'In 1 minute'], [5, 'In 5 minutes'], [10, 'In 10 minutes'], [15, 'In 15 minutes'], [30, 'In 30 minutes'], [60, 'In 1 hour']];
export function updateSixm() {
  const v = S.info.versions, players = S.state?.api ? S.state.players.length : 0;
  ask({
    title: `Update SixM to ${v.latest}`, confirm: 'Update',
    text: `You run ${v.current}. The world is backed up first, and the server restarts, which takes about a minute. ${players ? `${plural(players, 'player')} online. They see the countdown in game.` : 'Nobody is online.'}`,
    fields: players ? [field('When', select({ name: 'minutes' }, WARNINGS, 5))] : [],
    submit: async (f) => {
      try { const r = await post('server/update', { minutes: Number(f.minutes || 0) }); return r.now ? `SixM ${r.version} is installed` : 'Countdown started'; } finally { S.loadInfo(); }
    },
  });
}
export function updatePanel() {
  const p = S.panel;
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
