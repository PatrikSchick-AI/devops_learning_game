// Vyrobí zkouska_noci.json: skutečné noční reporty z terminálové hry pro zkouska_hra.gd.
// Po změně src/engine/night.js spusť znovu: node godot/hra/zkouska_noci.mjs
import { writeFileSync } from 'node:fs';
import { finish, startOf } from '../../test/helpers.mjs';
import { goToSleep } from '../../src/engine/game.js';

const noc = (S, uprav) => {
  uprav?.(S);
  return goToSleep(S).report;
};
const po = (mise) => {
  const S = startOf(mise);
  finish(S, mise);
  return S;
};
const noci = {
  po_prvni_misi: noc(po('m1')), // hra visí na přihlášení a spadne s ním
  po_druhe_misi: noc(po('m2')), // zvedne se sama
  v_treti_misi: noc(startOf('m3')), // hra je slavná a špička se nevejde
  jen_zaplata: noc(po('m4'), (S) => { delete S.facts.nightly; }), // nic nespadlo, jen čeká ruční nasazení
  rozbita_zaplata: noc(po('boss'), (S) => { // noční playbook hru shodí na všech serverech
    const playbook = S.hosts.notebook.fs[S.facts.nightly.path];
    playbook.c = playbook.c.replace('  tasks:', '  tasks:\n    - copy: {content: bind = 127.0.0.1, dest: /home/deploy/apps/server/config.ini}');
  }),
  po_bossu: noc(po('boss')), // přišlo všechno a nikdo nevstával
};
writeFileSync(new URL('zkouska_noci.json', import.meta.url), `${JSON.stringify(noci, null, 1)}\n`);
