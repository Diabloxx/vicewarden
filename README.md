# ViceWarden

A web panel for [SixM](https://sixm.win) servers on Linux and Windows, in the spirit of txAdmin. It is a community project,
not made by or affiliated with SixM or txAdmin.

- **Setup guide:** installs a [SixM server](https://github.com/PlaySixM/server) for you, or joins the panel to one that is
  already on the machine
- **Dashboard:** players over time, why players left, uptime, memory, CPU and tick time
- **Server control:** start, stop, restart with an in-game countdown, kick everyone, announce, and daily restarts you can skip once
- **Live console** with saved commands, and a **server log** of joins, leaves and refusals
- **Players:** every account with its characters, money and vehicles, plus a history of kicks and bans
- **Player drops:** expected and unexpected leaves by hour or day
- **Allowlist, admins and in-game staff**
- **Resources:** start, stop, restart, and edit their files
- **Config editor** for `server.toml` and `gameplay.toml`, which are checked before they are kept
- **Backups** of the world, by hand or daily, with restore
- **Diagnostics, panel log and action log**

## Start

You need [Node.js](https://nodejs.org/) 22.13 or newer. There are no npm packages to install.

| | Run |
|---|---|
| Linux | `./start-panel.sh` |
| Windows | Double-click `start-panel.cmd` |

Open one of the addresses it prints and enter the setup PIN from the terminal. The guide then asks where SixM should run:

| Choice | What happens |
|---|---|
| **A SixM server that is already here** | The guide lists the ones it finds, and you can enter a folder. The world, settings and resources stay as they are. |
| **Linux** or **Windows** | The panel downloads SixM from downloads.sixm.win, checks it, creates the world and runs it. |
| **Linux service** | SixM and the panel both start with the machine. See below. |
| **Pterodactyl** | Uses SixM's own egg. Pterodactyl runs the server then, so this panel cannot manage it. |

SixM has no Docker image and no ARM version yet. It needs Windows x64 with the
[Visual C++ runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe), or Linux x64 with glibc 2.39 or newer (Ubuntu 24.04,
Debian 13).

A server that the panel runs starts and stops with the panel. It comes back by itself after a crash.

## Linux service

For a server that should always be on, or when SixM was installed with its own Linux installer (`/srv/sixm`):

```bash
sudo ./install.sh
```

This installs the panel next to the SixM service and turns on SixM's management API on `127.0.0.1`. **That restarts the game
server once.** If the server does not come back up, the installer restores the old settings. If SixM is not installed yet, it
offers to run SixM's installer first. Accounts you made while trying the panel from this folder move along.

| Option | Default | |
|---|---|---|
| `--name "..."` | `Unscripted RP` on the first run | Server name to set |
| `--bind <address>` | `private` | One address to listen on, or `private`. See below |
| `--port <port>` | `40150` | Port the panel listens on |
| `--install-sixm` | | Installs SixM too, without asking. Takes `--description`, `--max-players`, `--game-port` and `--public-address` |
| `--uninstall [--purge]` | | Removes the panel; `--purge` also deletes its accounts and history |


## Updates

**SixM:** the dashboard shows a notice when there is a new SixM server, with an **Update** button. You can also look yourself: your
name at the top right, then **Check for updates**. If someone is playing, choose how long they are warned in game. The world is
backed up, the download is checked, and the server restarts on the new version. On a service install a small root service runs
SixM's own `sixm update`; the panel can start it, but not choose what it installs.

**ViceWarden:** the panel asks GitHub every 15 minutes whether there is a new release, and shows the same kind of notice to those who may update it.

While an update waits, every other page has an **Update available** button at the top that leads to the notice.

| Install | What the button does |
|---|---|
| **Linux service** | Restarts only the panel. The game server keeps running. If the new version does not start, the old one comes back. |
| **Start script** (Linux and Windows) | Restarts the panel and the game server, so it waits until nobody is online. |

Accounts, history and settings stay. A ViceWarden download is only used when it matches the checksum GitHub has for it. On a service install, a
separate root service downloads and installs the release. The panel can start that service, but not choose what it installs. This
does mean that whoever can publish releases in this repository can run code on servers that update, so protect that account.

You can still update by hand: `git pull`, then `sudo ./install.sh` for a service install.

## Reach it from other machines

The panel answers on this machine, the local network and VPNs such as Tailscale: `http://<address of the server>:40150`. It
refuses connections from public addresses. If another device cannot open it, allow the port in the server's firewall for your
local network only, for example `sudo ufw allow from 192.168.0.0/16 to any port 40150 proto tcp` (use the range of your own network).

The panel speaks plain HTTP. Do not forward its port on your router. For access over the internet, use Tailscale or another
VPN, or an HTTPS reverse proxy or Cloudflare Tunnel on the server that points to `http://127.0.0.1:40150`. A proxy has to pass
the original `Host` header on and set `X-Forwarded-Proto: https`. Add an access rule in front if you can.

To listen on one address only, use `sudo ./install.sh --bind <address>` or `PANEL_BIND=<address> ./start-panel.sh`. With
`127.0.0.1` only this machine can reach the panel. An address you choose here is open to everyone who can reach it.

## Admins and permissions

On the **Admins** page every admin has a role, and a box for each permission. Pick a role to tick its boxes, then change any of them:
the role becomes **Custom**.

| Role | What it starts with |
|---|---|
| **Moderator** | Kick, ban, announce |
| **Admin** | Also start, stop, restart and update SixM, resources, logs, allowlist, make backups |
| **Owner** | Everything, also permissions that later versions add |

Everyone can see the server, its players and the history. The permissions under **Full trust** (console, config editor, resource files, restoring
and downloading backups, in-game staff, admins) let someone take over the whole server. An admin who may manage admins
can only give permissions they have, and cannot change someone who has more. The panel always keeps one owner.

These are separate from in-game staff, which you set on the Admins page.

## How it works

| Job | SixM run by the panel | SixM as a Linux service |
|---|---|---|
| Status, players, bans, resources, commands | SixM's management API on `127.0.0.1` | the same |
| In-game staff | The server's console, because roles set through the API are stored as website entries that the sixm.win dashboard may overwrite | the same, through `/run/sixm/console` |
| Start, stop, restart, update | SixM's own start script and stop file | systemd, allowed for exactly those actions by a polkit rule |
| Log | The server's output | `journalctl -u sixm.service` |
| Player list | Read-only from `state/gameplay.db` | the same |
| Panel data | `data/panel` in this folder | `/var/lib/vicewarden` |

Settings from the environment: `PANEL_PORT`, `PANEL_BIND`, and `PANEL_HOME` for the data folder.

Good to know:

- SixM only reports that a connection was lost, so a crashed game and a bad network look the same under Player drops.
- SixM cannot message a single player, so there are no warnings, only kicks and bans.
- World backups hold the database only. Also keep a private copy of the whole `sixm-data` folder, which includes `state/tls`, the
  server's identity.
- A restart countdown is forgotten if the panel itself restarts before it ends.
- Forgot every owner password? Stop the panel, delete `users.json` from the panel data, and start it again. It makes a new setup
  PIN, in `setup-pin` next to it. All panel accounts have to be made again.

## Development

`npm test` runs the unit tests. `npm run test:install` downloads SixM, installs it in a temporary folder and takes it through
start, stop, backup, restore, a crash and an update from an older SixM. `npm run test:update` updates a copy of the panel with the button. GitHub Actions runs
all of them on Linux and Windows, and also installs and updates the Linux service.

To release a version, raise `version` in `package.json` and push to `main`. When every test passes, GitHub Actions publishes the
release, and panels offer it within 20 minutes.
