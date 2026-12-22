// The first-start guide: choose where SixM runs, install it, let players in.
import { act, button, field, fill, get, h, post, select, toast, values } from '/ui.js';

const STAGES = ['Your account', 'Platform', 'Server', 'Let players in'];
export const progress = (at) => h('ol', { class: 'steps', 'aria-label': 'Setup steps' }, STAGES.map((s, i) => h('li', { 'aria-current': i === at ? 'step' : undefined, class: i < at ? 'past' : '' }, s)));
const code = (text) => h('div', { class: 'code-line' }, h('code', {}, text), button('Copy', () => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('The browser blocked copying. Select the text instead.', true)), 'small'));
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const REPO = 'https://github.com/Diabloxx/sixm-txadmin';
const link = (href, text) => h('a', { href, target: '_blank', rel: 'noreferrer' }, text);

/** Shows the guide in root and calls done() when it is finished or skipped. */
export function showGuide(root, brand, done) {
  let g, choice = '', timer;
  const options = { name: 'Unscripted RP', description: '', maxPlayers: 32, port: 30122, publicAddress: '' };
  const page = (at, ...children) => { clearTimeout(timer); fill(root, h('div', { class: 'guide' }, h('header', { class: 'head' }, brand(), progress(at)), h('section', { class: 'panel' }, children))); scrollTo(0, 0); };
  const leave = () => post('guide/finish').then(done, (err) => toast(err.message, true));

  async function begin() {
    try { g = await get('guide'); } catch (err) { return page(1, h('p', { class: 'empty' }, err.message), button('Try again', begin)); }
    if (g.installed) return players();
    if (g.job.state !== 'idle') return working();
    const usable = g.found.findIndex((f) => !f.problem);
    choice = usable >= 0 ? `found:${usable}` : g.platform === 'win32' ? 'windows' : 'linux';
    platform();
  }

  // ---- platform --------------------------------------------------------------------------------
  function platform() {
    const windows = g.platform === 'win32';
    const cards = [
      ['linux', 'Linux', 'The panel downloads and runs SixM for you. No root needed. The server runs while the panel runs.', !windows],
      ['service', 'Linux service', 'SixM and the panel start with the machine, and SixM updates itself. Needs one command with sudo.', !windows],
      ['windows', 'Windows', 'The panel downloads and runs SixM for you. The server runs while the panel runs.', windows],
      ['pterodactyl', 'Pterodactyl', 'For a game panel you already have. SixM has its own egg for it.', false],
    ];
    const next = h('button', { type: 'submit', class: 'primary' }, 'Continue');
    const option = (id, name, tag, text, disabled) => h('label', { class: `choice ${disabled ? 'off' : ''}` }, h('input', { type: 'radio', name: 'platform', value: id, checked: id === choice, disabled, onchange: () => { choice = id; } }), h('span', {}, h('strong', {}, name), tag && h('span', { class: 'small tag' }, tag), h('span', { class: 'muted small block wrap' }, text)));
    const found = g.found.map((f, i) => option(`found:${i}`, f.name || (f.service ? 'SixM service' : 'SixM server'), [f.version && `SixM ${f.version}`, f.running && 'running'].filter(Boolean).join(', '), f.problem || (f.service ? `Linux service in ${f.serverDir}` : `${f.serverDir}, world in ${f.data}`), !!f.problem));
    const go = () => (choice.startsWith('found:') ? joining(g.found[Number(choice.slice(6))]) : ({ linux: details, windows: details, service: details, folder, pterodactyl })[choice]());
    page(1, h('h1', {}, g.found.length ? 'SixM is already on this machine' : 'Where will the SixM server run?'), h('p', { class: 'muted' }, `This panel is on ${g.system}. The panel and the server have to be on the same machine.`),
      g.problem && h('div', { class: 'note bad' }, g.problem),
      h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); go(); } },
        found.length > 0 && h('fieldset', { class: 'choices' }, h('legend', {}, 'Join the panel to it'), found),
h('fieldset', { class: 'choices' }, h('legend', {}, found.length ? 'Or set up something else' : 'Install a new server'), cards.map(([id, name, text, here]) => option(id, name, here && 'This machine', text)), option('folder', 'Join a server in another folder', '', 'For a SixM server that is already on this machine but not listed here.')),
        h('p', { class: 'hint' }, 'SixM has no Docker image and no ARM version yet.'),
        h('div', { class: 'row end' }, next)));
  }
  const back = (to = platform) => button('Back', to);

  // ---- join a server that is already here --------------------------------------------------------
  function folder() {
    const form = h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      let f;
      if (await act(form, async () => { f = await post('guide/look', values(form)); if (f.problem) throw new Error(f.problem); })) joining(f);
    } }, field('SixM folder', h('input', { name: 'folder', required: true, autocapitalize: 'none', placeholder: g.platform === 'win32' ? 'C:\\SixM\\server' : '/home/you/sixm/server' }), 'The folder with start.sh or start.ps1 in it, or the one around it.'),
    field('Data folder', h('input', { name: 'data', autocapitalize: 'none', placeholder: 'Optional' }), 'Where server.toml is. Leave it empty for sixm-data next to the SixM folder.'),
    h('div', { class: 'row end' }, back(), h('button', { type: 'submit', class: 'primary' }, 'Find it')));
    page(1, h('h1', {}, 'Join a server in another folder'), form);
  }
  function joining(f) {
    if (f.service) return existing();
    const form = h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      if (await act(form, () => post('guide/join', { serverDir: f.serverDir, data: f.data, ...values(form) }))) working();
    } }, field('Public address', h('input', { name: 'publicAddress', maxlength: 253, placeholder: 'Optional', autocapitalize: 'none' }), 'Your public IP address or domain, for the join details. Leave it empty to detect it.'),
    h('div', { class: 'row end' }, back(begin), h('button', { type: 'submit', class: 'primary' }, 'Join and start')));
    page(2, h('h1', {}, `Join ${f.name || 'this server'}`), h('dl', { class: 'facts' }, h('dt', {}, 'SixM'), h('dd', { class: 'mono wrap' }, `${f.version} in ${f.serverDir}`), h('dt', {}, 'World'), h('dd', { class: 'mono wrap' }, f.data), h('dt', {}, 'Game port'), h('dd', { class: 'mono' }, String(f.port))),
      f.running && h('div', { class: 'note warn' }, 'It is running now. Stop it where you started it first, for example with Ctrl+C in its window.'),
      h('ul', { class: 'list' }, h('li', {}, 'Characters, money, settings and resources stay as they are.'), h('li', {}, 'The panel turns on SixM\'s management API in server.toml and keeps a copy of the old file.'), h('li', {}, 'From then on the panel runs the server: it starts and stops with the panel. Do not start it by hand as well.')), form);
  }

  function pterodactyl() {
    page(1, h('h1', {}, 'SixM on Pterodactyl'), h('p', {}, 'Pterodactyl starts and stops the server itself, so this panel cannot manage it. To use Pterodactyl instead:'),
      h('ol', { class: 'list' }, h('li', {}, 'Download the ', link('https://downloads.sixm.win/server/egg-sixm.json', 'SixM egg'), '.'), h('li', {}, 'In the admin area, open Nests, create a nest, choose Import Egg and select the file.'), h('li', {}, 'Create a server with the "SixM Freeroam" egg: one port, 1024 MB memory, 1024 MB disk and the Ubuntu 24.04 image.'), h('li', {}, 'Start it when the install has finished.')),
      h('p', {}, link('https://github.com/PlaySixM/docs/blob/main/hosting/pterodactyl.md', 'SixM\'s Pterodactyl guide')), h('div', { class: 'row end' }, back()));
  }
  function elsewhere() {
    const windows = choice === 'windows';
    page(1, h('h1', {}, windows ? 'Set it up on your Windows machine' : 'Set it up on your Linux machine'), h('p', {}, `This panel runs on ${g.system}, so it cannot install SixM for ${windows ? 'Windows' : 'Linux'}. On the machine that will host the server:`),
      h('ol', { class: 'list' }, h('li', {}, 'Install ', link('https://nodejs.org/', 'Node.js'), ' 22.13 or newer.'), h('li', {}, 'Download this panel from ', link(REPO, 'its GitHub page'), ' and extract it.'),
        h('li', {}, windows ? 'Double-click start-panel.cmd.' : choice === 'service' ? 'Run sudo ./install.sh in its folder.' : 'Run ./start-panel.sh in its folder.'), h('li', {}, 'Open the address it shows. This guide starts again there.')),
      h('div', { class: 'row end' }, back()));
  }

  // ---- server ----------------------------------------------------------------------------------
  function details() {
    const windows = g.platform === 'win32';
    if ((choice === 'windows') !== windows) return elsewhere();
    const service = choice === 'service';
    if (service && g.found.some((f) => f.service)) return existing();
    const form = h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      const v = values(form);
      Object.assign(options, v, { maxPlayers: Number(v.maxPlayers), port: Number(v.port) });
      if (service) return command();
      if (await act(form, () => post('guide/install', options))) working();
    } },
    field('Server name', h('input', { name: 'name', required: true, maxlength: 64, pattern: '[^"\\\\]*', title: 'No quotes or backslashes', value: options.name }), 'Shown in the launcher and in game. You can change it later.'),
    field('Description', h('input', { name: 'description', maxlength: 240, pattern: '[^"\\\\]*', title: 'No quotes or backslashes', value: options.description, placeholder: 'Optional' })),
    h('div', { class: 'cols' }, field('Player slots', h('input', { name: 'maxPlayers', type: 'number', min: 1, max: 64, required: true, value: options.maxPlayers }), 'Up to 64.'), field('Game port (TCP)', h('input', { name: 'port', type: 'number', min: 1024, max: 65535, required: true, value: options.port }), 'Players connect to this port.')),
    field('Public address', h('input', { name: 'publicAddress', maxlength: 253, value: options.publicAddress, placeholder: 'Optional', autocapitalize: 'none' }), 'Your public IP address or domain. Leave it empty if you do not know it yet.'),
    h('div', { class: 'row end' }, back(), h('button', { type: 'submit', class: 'primary', disabled: !service && !!g.problem }, service ? 'Continue' : 'Install SixM')));
    page(2, h('h1', {}, 'Your server'), g.problem && h('div', { class: 'note bad' }, g.problem), !service && h('p', { class: 'muted' }, `SixM is downloaded from downloads.sixm.win (about 10 MB) and kept in the panel's data folder.`), form);
  }
  function existing() {
    page(2, h('h1', {}, 'Join the SixM service'), h('p', {}, 'Your SixM server runs as a Linux service, so the panel has to run as one too. The world and settings stay as they are. In a terminal on this machine:'),
      h('ol', { class: 'list' }, h('li', {}, 'Stop this panel with Ctrl+C.'), h('li', {}, 'Run this. It restarts the game server once.', code(`cd ${quote(g.folder)} && sudo ./install.sh`)), h('li', {}, 'Open this page again and sign in. Your account moves along.')),
      h('div', { class: 'row end' }, back()));
  }
  function command() {
    const o = options, args = [`--name ${quote(o.name)}`, o.description && `--description ${quote(o.description)}`, `--max-players ${o.maxPlayers}`, `--game-port ${o.port}`, o.publicAddress && `--public-address ${quote(o.publicAddress)}`].filter(Boolean).join(' ');
    page(2, h('h1', {}, 'Install it as a service'), h('p', {}, 'The browser cannot use sudo, so this part happens in a terminal on this machine:'),
      h('ol', { class: 'list' }, h('li', {}, 'Stop this panel with Ctrl+C.'), h('li', {}, 'Run this. It installs SixM with SixM\'s own installer, then the panel.', code(`cd ${quote(g.folder)} && sudo ./install.sh --install-sixm ${args}`)), h('li', {}, 'Open this page again and sign in. Your account moves along.')),
      h('div', { class: 'row end' }, back(details)));
  }
  async function working() {
    let r;
    try { r = await get('guide'); } catch (err) { toast(err.message, true); timer = setTimeout(working, 3000); return; }
    g = r;
    if (g.job.state === 'done') return players();
    const at = g.steps.findIndex(([id]) => id === g.job.step), broken = g.job.state === 'failed';
    page(2, h('h1', {}, broken ? 'The setup stopped' : 'Setting up your server'),
      h('ul', { class: 'work', 'aria-live': 'polite' }, g.steps.map(([, label], i) => h('li', {}, h('span', { class: `status ${i < at ? 'good' : i > at ? '' : broken ? 'bad' : 'warn'}` }, label), h('span', { class: 'muted small' }, i < at ? 'Done' : i > at ? '' : broken ? 'Failed' : 'Working')))),
      broken && h('div', { class: 'note bad wrap' }, g.job.error),
      broken && h('div', { class: 'row end' }, g.installed && button('Open the panel', leave), !g.installed && button('Change and try again', () => post('guide/reset').then(g.job.join ? begin : () => { choice = g.platform === 'win32' ? 'windows' : 'linux'; details(); }), 'primary')));
    if (!broken) timer = setTimeout(working, 700);
  }

  // ---- let players in --------------------------------------------------------------------------
  async function players() {
    let info = null;
    // The server writes its join details a moment after it is up.
    for (let i = 0; i < 12 && !info?.join.key; i++) { if (i) await new Promise((r) => setTimeout(r, 700)); info = await get('info').catch(() => null); }
    const port = info?.settings.port || options.port, j = info?.join;
    const firewall = g.platform === 'win32'
      ? ['Allow it in Windows Firewall. In PowerShell, run as administrator:', code(`New-NetFirewallRule -DisplayName 'SixM server (TCP ${port})' -Direction Inbound -Protocol TCP -LocalPort ${port} -Action Allow`)]
      : g.mode === 'systemd' ? ['SixM\'s installer opened it in ufw or firewalld, if one of them is active.'] : ['If a firewall is active on this machine, allow it. With ufw:', code(`sudo ufw allow ${port}/tcp`)];
    const form = h('form', { class: 'row nowrap', onsubmit: (e) => { e.preventDefault(); act(form, () => post('operators/set', { id: values(form).id.trim(), role: 'owner' }), 'You are the owner in game'); } }, h('input', { name: 'id', required: true, placeholder: 'sxm_0123456789', 'aria-label': 'Your SixM account id' }), h('button', { type: 'submit' }, 'Make me owner'));
    page(3, h('h1', {}, `${info?.settings.name || 'Your server'} is set up`),
      h('h2', {}, `1. Open TCP port ${port}`), h('div', { class: 'stack tight' }, firewall, h('p', { class: 'muted' }, 'At home, also forward the port to this machine in your router. At a hosting provider, allow it in their firewall.')),
      h('h2', {}, '2. Join your server'), j?.key ? h('div', { class: 'stack tight' }, h('p', { class: 'muted' }, 'In the SixM launcher choose Servers, then Add server, and enter:'), h('dl', { class: 'facts' }, h('dt', {}, 'Address'), h('dd', { class: 'mono wrap' }, j.address), h('dt', {}, 'Port'), h('dd', { class: 'mono' }, j.port), h('dt', {}, 'TLS key'), h('dd', { class: 'mono wrap' }, j.key))) : h('p', { class: 'muted' }, 'The join details appear on the Overview page once the server is up.'),
      h('h2', {}, '3. Become the owner in game'), h('div', { class: 'stack tight' }, h('p', { class: 'muted' }, 'Enter your SixM account id. After you have joined once, you also find it under Players.'), form),
      h('div', { class: 'row end' }, button('Open the panel', leave, 'primary')));
  }
  begin();
}
