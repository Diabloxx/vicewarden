// What every page shares: who is signed in, the live state and the recent log.
export const S = { me: null, state: null, info: null, panel: null, log: [], dirty: () => false, loadInfo: () => {} };
export const can = (p) => S.me.permissions.includes(p);
export const online = () => S.state?.api;
