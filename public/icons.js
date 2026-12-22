// Line icons, drawn for this panel on a 24 px grid.
import { svg } from '/ui.js';
const PATHS = {
  dashboard: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z', console: 'M4 5h16v14H4zM8 10l3 2.5L8 15M13 15h4', resources: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  power: 'M12 3v8M7 6.3a7.5 7.5 0 1 0 10 0', play: 'M7 4.5l12 7.5-12 7.5z', restart: 'M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 4v4.5H9', kickall: 'M9 5a3.2 3.2 0 1 0 0 6.4A3.2 3.2 0 0 0 9 5zM3 19c0-3 2.6-5 6-5s6 2 6 5M16.5 9l4.5 4.5M21 9l-4.500 4.500',
  announce: 'M4 10v4h3l9 4.500v-13L7 10zM19 9.500c1.300 1.500 1.300 3.500 0 5M7 14l1.500 5.500h2.500L9.700 15.300', users: 'M9 5a3.200 3.200 0 1 0 0 6.400A3.200 3.200 0 0 0 9 5zM3 19c0-3 2.600-5 6-5s6 2 6 5M15.500 5.300a3.200 3.200 0 0 1 0 5.900M17.500 14.300c2.100.7 3.500 2.400 3.500 4.700',
  down: 'M6 9.500l6 6 6-6', clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.300l3 1.700', trend: 'M3 17l6-6 4 4 8-8M15 7h6v6', memory: 'M4 7h16v9H4zM8 10v3M12 10v3M16 10v3M7 16v3M12 16v3M17 16v3', menu: 'M4 7h16M4 12h16M4 17h16',
};
export const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: PATHS[name] }));
