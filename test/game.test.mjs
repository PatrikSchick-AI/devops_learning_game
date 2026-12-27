import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/game.js';
import { MISSIONS } from '../src/content/missions.js';
import { BRANCHES, SKILLS } from '../src/content/skills.js';
import { appOf, inventory, newWorld, serves, traffic } from '../src/engine/world.js';
import { act, at, finish, output, reach, solve, startOf } from './helpers.mjs';

const starsOf = (S) => Object.fromEntries(MISSIONS.map((m) => [m.id, S.stars[m.id]?.got.filter(Boolean).length ?? 0]));

test('celá hra jde dohrát řešeními z nápovědy a jdou získat všechny hvězdy i dovednosti', () => {
  for (const seed of [1, 2, 3, 77, 4242]) {
    const S = game.newGame(seed);
    for (const mission of MISSIONS) {
      game.run(S, 'start');
      for (let i = 0; i < 20 && game.currentStep(S); i += 1) {
        const step = solve(S);
        assert.ok(S.steps[`${mission.id}.${step.id}`], `${mission.id}.${step.id} nesplněno, seed ${seed}: ${step.nudge?.(S) ?? ''}`);
      }
      assert.equal(S.stage, 'done');
      assert.ok(game.run(S, 'spat').some(({ type }) => type === 'night'), 'noc jde pustit příkazem');
      game.run(S, 'dalsi');
    }
    assert.equal(S.stage, 'free');
    assert.deepEqual(starsOf(S), { m1: 3, m2: 3, m3: 3, m4: 3, boss: 3 });
    assert.equal(Object.keys(S.skills).length, 14);
    assert.ok(S.achievements.obsolete);
    assert.ok(S.money > 0);
  }
});

test('řešení funguje, ať hráč stojí na kterémkoliv stroji', () => {
  for (const place of ['vps-01', 'lb-01', 'notebook']) {
    const S = startOf('boss');
    for (let i = 0; i < 20 && game.currentStep(S); i += 1) {
      if (S.shell.length > 1) game.run(S, 'exit');
      if (place !== 'notebook') game.run(S, `ssh ${place}`);
      solve(S);
    }
    assert.equal(S.stage, 'done', place);
  }
});

test('jiná složka, jiné jméno služby a jiný postup vedou ke stejnému výsledku', () => {
  const S = startOf('m1');
  for (const line of ['ssh -o StrictHostKeyChecking=accept-new deploy@203.0.113.11', 'git clone https://git.example.com/krypta/server.git hra', 'cd hra', 'nohup bash start.sh > /dev/null 2>&1 &']) game.run(S, line);
  assert.equal(S.stage, 'done', 'mise 01 bez chmod a s nohup');
  game.nextMission(S);
  game.startMission(S);
  game.run(S, 'ssh vps-01');
  game.run(S, 'pgrep krypta');
  game.run(S, 'cat hra/logs/server.log');
  assert.equal(game.currentStep(S).id, 'service');
  const unit = ['[Service]', 'User=deploy', 'WorkingDirectory=/home/deploy/hra', 'ExecStart=/bin/bash start.sh', 'Restart=always', '[Install]', 'WantedBy=multi-user.target'];
  game.run(S, `printf '${unit.join('\\n')}\\n' | sudo tee /etc/systemd/system/rpg.service`);
  game.run(S, 'sudo systemctl enable --now rpg');
  assert.equal(game.currentStep(S)?.id, 'verify', output(S, 'systemctl status rpg'));
  for (const id of ['m2', 'm3', 'm4', 'boss']) finish(S, id);
  assert.equal(S.stage, 'done');
  assert.equal(appOf(S.hosts['vps-10']).cwd, '/home/deploy/hra');
  assert.equal(appOf(S.hosts['vps-10']).svc, 'rpg.service');
});

test('příkaz, který stav nezměnil, krok nesplní', () => {
  const idle = ['echo ssh vps-01', 'help', 'ls', 'echo hotovo', 'history', 'cat poznamky.txt', 'true'];
  for (const mission of MISSIONS) {
    const S = startOf(mission.id);
    for (let i = 0; i < 20 && game.currentStep(S); i += 1) {
      const step = game.currentStep(S);
      if (S.mode) game.interrupt(S);
      for (const line of idle) game.run(S, line);
      assert.equal(game.currentStep(S)?.id, step.id, `${mission.id}.${step.id}`);
      // Zopakovat text řešení jako echo taky nestačí.
      for (const action of step.solution(S)) if (action.cmd) game.run(S, `echo "${action.cmd.replace(/["$`]/g, '')}"`);
      assert.equal(game.currentStep(S)?.id, step.id, `echo řešení ${mission.id}.${step.id}`);
      solve(S);
    }
  }
});

test('noc bez automatizace: výpadky a ruční zásahy', () => {
  const S = game.newGame(5);
  finish(S, 'm1');
  const { report } = game.goToSleep(S);
  assert.ok(report.manual > 0 && report.outages > 0);
  assert.ok(report.availability < 50);
  assert.equal(serves(S.hosts['vps-01']), false, 'ráno je hra opravdu dole');
  assert.equal(S.day, 2);
});

test('noc s plnou automatizací: sedm událostí a ani jeden zásah', () => {
  for (let seed = 1; seed <= 25; seed += 1) {
    const S = game.newGame(seed);
    finish(S, 'boss');
    const { report } = game.goToSleep(S);
    assert.deepEqual([report.manual, report.outages, report.lost, report.availability, report.auto], [0, 0, 0, 100, 7], `seed ${seed}`);
  }
});

test('noc odhalí, co hráč rozbil', () => {
  const broken = startOf('boss');
  finish(broken, 'boss');
  game.run(broken, 'cd ~/ansible');
  game.run(broken, 'rm inventory.ini');
  const night = game.goToSleep(broken).report;
  assert.equal(night.manual, 10, 'playbook bez inventáře nenasadil záplatu nikam');
  assert.match(night.events.find((e) => e.title.startsWith('Vyšla')).text, /inventory/);

  const eater = startOf('boss');
  const worse = game.goToSleep(eater).report;
  assert.ok(worse.lost > 0, 'bez logrotate se zaplní i další disky');
  assert.ok(traffic(eater).failing > 400);
});

test('horší volby v misi 03 něco změní, ale krok nesplní', () => {
  const S = reach(startOf('m3'), 'choose');
  const money = S.money;
  assert.match(game.choose(S, 'bigger').result, /300/);
  assert.equal(S.hosts['vps-01'].capacity, 800);
  assert.equal(S.money, money - 160);
  assert.equal(traffic(S).queue, 50);
  assert.equal(game.choose(S, 'bigger').result, null, 'dvakrát koupit nejde');
  game.choose(S, 'limit');
  assert.equal(game.currentStep(S).id, 'choose');
  game.choose(S, 'second');
  assert.equal(game.currentStep(S).id, 'second');
  finish(S, 'm3');
  assert.equal(S.limit, undefined);
  assert.equal(traffic(S).queue, 0);
});

test('v první misi hra pozná špatné jméno i hru spuštěnou na notebooku', () => {
  const S = startOf('m1');
  assert.equal(game.currentStep(S).nudge(S), null);
  game.run(S, 'ssh 203.0.113.11');
  game.answer(S, 'yes');
  assert.match(game.currentStep(S).nudge(S), /hlásil jako dev/);
  game.run(S, 'git clone https://git.example.com/krypta/server.git && cd server && sh start.sh');
  assert.equal(game.currentStep(S).id, 'login');
  game.interrupt(S);
  game.run(S, 'ssh vps-01');
  assert.match(game.currentStep(S).nudge(S), /Kód máš na notebooku/);
});

test('postrčení řekne, co přesně chybí', () => {
  const S = reach(startOf('m2'), 'survive');
  assert.match(S.hosts['vps-01'].fs['/etc/systemd/system/krypta.service'].c, /WantedBy/);
  game.run(S, 'sudo systemctl enable krypta');
  assert.match(game.currentStep(S).nudge(S), /spadne sama/);
  const boss = reach(startOf('boss'), 'free');
  game.run(boss, 'rm ~/apps/server/logs/server.log');
  assert.match(game.currentStep(boss).nudge(boss), /pořád otevřený/);
});

test('uložený postup se načte beze ztráty, poškozený se odmítne', () => {
  const S = reach(startOf('m4'), 'playbook');
  const copy = game.restore(game.serialize(S));
  assert.deepEqual(JSON.parse(game.serialize(copy)), JSON.parse(game.serialize(S)));
  solve(copy);
  assert.equal(game.currentStep(copy).id, 'again', 'po načtení se dá pokračovat');
  for (const bad of ['', 'null', '{}', '[]', '{"v":1}', 'nesmysl', JSON.stringify({ ...S, v: 99 }), JSON.stringify({ ...S, mission: 'x' }), JSON.stringify({ ...S, shell: [{ host: 'nikde' }] })]) assert.equal(game.restore(bad), null, bad.slice(0, 30));
  // Každá část stavu, která chybí nebo je jiného druhu, by hru shodila až později a už by nešla zachránit.
  const saved = () => JSON.parse(game.serialize(S));
  for (const key of Object.keys(saved())) {
    for (const wrong of [undefined, 'x']) {
      if (typeof S[key] === typeof wrong) continue;
      assert.equal(game.restore(JSON.stringify({ ...saved(), [key]: wrong })), null, `${key}: ${wrong}`);
    }
  }
  assert.equal(game.restore(JSON.stringify({ ...saved(), term: [{ k: 'out', s: null }] })), null, 'výpis bez textu');
  const second = JSON.parse(game.serialize(reach(startOf('m3'), 'second')));
  delete second.hosts['vps-02'];
  assert.equal(game.restore(JSON.stringify(second)), null, 'mise 03 bez druhého serveru');
  const git = (change) => {
    const S = JSON.parse(game.serialize(at('m4', 'release')));
    change(S, S.hosts.notebook.git['/home/dev/krypta-server']);
    return game.restore(JSON.stringify(S));
  };
  assert.ok(git((S, repo) => { delete repo.modes; delete S.remote.commits[0].x; }), 'starší postup pole pro práva nemá');
  for (const change of [(S) => { S.remote.commits.at(-1).x = null; }, (S) => { S.remote.commits = []; }, (S) => { S.remote.commits[0].files.VERSION = 1; }, (S, repo) => { repo.base = 'jiny'; },
    (S, repo) => { repo.modes = { VERSION: 1 }; }, (S, repo) => { repo.ahead = [null]; }, (S, repo) => { repo.index = null; }]) assert.equal(git(change), null, String(change));
  for (const name of Object.keys(saved().hosts)) {
    const broken = saved();
    delete broken.hosts[name];
    assert.equal(game.restore(JSON.stringify(broken)), null, `bez serveru ${name}`);
  }
  for (const name of ['notebook', 'vps-01', 'vps-02']) {
    for (const key of Object.keys(newWorld().hosts['vps-01'])) {
      const broken = saved();
      if (!(key in broken.hosts[name])) continue;
      delete broken.hosts[name][key];
      assert.equal(game.restore(JSON.stringify(broken)), null, `${name} bez ${key}`);
    }
  }
});

test('inventář sbírá soubory hráče, ale ne klíče a logy', () => {
  const S = game.newGame(1);
  finish(S, 'boss');
  const files = inventory(S);
  for (const name of ['krypta.service', 'krypta.conf', 'deploy.sh', 'inventory.ini', 'site.yml']) assert.ok(files.find((file) => file.name === name)?.content.length > 20, name);
  assert.ok(!files.some(({ path }) => /\.ssh|logs\//.test(path)));
});

test('strom: 26 témat v 9 větvích, 14 k odemčení, každé se zdrojem', () => {
  assert.equal(BRANCHES.length, 9);
  assert.equal(SKILLS.length, 26);
  assert.equal(new Set(SKILLS.map((k) => k.id)).size, 26);
  assert.equal(SKILLS.filter((k) => k.unlock).length, 14);
  for (const skill of SKILLS) {
    assert.ok(BRANCHES.some((b) => b.id === skill.branch), skill.id);
    assert.ok(skill.what.length > 40 && skill.sources.length, skill.id);
    assert.ok(skill.sources.every(({ url }) => url.startsWith('https://')), skill.id);
    if (skill.unlock) assert.ok(skill.how && skill.pitfall, skill.id);
  }
  const S = game.newGame(1);
  assert.ok(SKILLS.every((k) => !k.unlock?.(S)), 'na začátku není odemčené nic');
});

test('mise: každý krok má pět stupňů nápovědy, každá mise tři hvězdy', () => {
  assert.equal(MISSIONS.length, 5);
  for (const mission of MISSIONS) {
    assert.equal(mission.stars.length, 3);
    for (const step of mission.steps) {
      assert.equal(step.hints.length, 4, step.id);
      assert.ok(step.hints.every((hint) => hint.length > 30), step.id);
      assert.equal(typeof step.solution, 'function', step.id);
      assert.ok(step.learned && step.goal, step.id);
    }
  }
  const S = startOf('m1');
  for (let i = 0; i < 9; i += 1) game.takeHint(S, 'login');
  assert.equal(S.hints['m1.login'], 5);
});

test('akce z řešení mají vysvětlení', () => {
  const S = game.newGame(1);
  for (const mission of MISSIONS) {
    game.startMission(S);
    while (game.currentStep(S)) {
      const step = game.currentStep(S);
      for (const action of step.solution(S)) {
        assert.ok(action.why?.length > 5, `${mission.id}.${step.id}`);
        if (game.currentStep(S) === step) act(S, action);
      }
    }
    game.nextMission(S);
  }
});
