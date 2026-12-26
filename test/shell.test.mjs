import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, run, complete, interrupt, prompt, answer, restore, serialize } from '../src/engine/game.js';
import { COMMANDS } from '../src/engine/commands.js';
import { output, startOf, tail } from './helpers.mjs';

const fresh = () => newGame(1);

test('uvozovky, proměnné, roury a návratové kódy se chovají jako v Bashi', () => {
  const S = fresh();
  const cases = [
    ['echo "a  b" c', 'a  b c\n'],
    ["echo '$HOME'", '$HOME\n'],
    ['echo "$HOME"', '/home/dev\n'],
    ['JMENO=svete; echo "ahoj $JMENO"', 'ahoj svete\n'],
    ['echo vps-{01..03}', 'vps-01 vps-02 vps-03\n'],
    ['echo "vps-{01..03}"', 'vps-{01..03}\n'],
    ['false && echo ne || echo ano', 'ano\n'],
    ['true || echo ne; echo $?', '0\n'],
    ['for i in 1 2 3; do echo "n$i"; done', 'n1\nn2\nn3\n'],
    ['if [ 3 -gt 2 ]; then echo vetsi; else echo mensi; fi', 'vetsi\n'],
    ['echo "je $(echo pet)"', 'je pet\n'],
    ['printf "b\\na\\n" | sort | head -n 1', 'a\n'],
    ['cat poznamky.txt | grep -c vps-01', '1\n'],
    ['seq -w 8 10', '08\n09\n10\n'],
    ['for i in 1 2\ndo\necho $i\ndone', '1\n2\n'],
  ];
  for (const [command, expected] of cases) assert.equal(output(S, command), expected, command);
});

test('přesměrování: >, >>, 2>, 2>&1 a zákaz zápisu do cizí složky', () => {
  const S = fresh();
  run(S, 'echo jedna > a.txt; echo dva >> a.txt');
  assert.equal(output(S, 'cat a.txt'), 'jedna\ndva\n');
  assert.equal(output(S, 'ls neni 2> /dev/null'), '');
  run(S, 'ls neni > vse.txt 2>&1');
  assert.match(output(S, 'cat vse.txt'), /No such file/);
  assert.match(output(S, 'echo x > /etc/passwd'), /Permission denied/);
});

test('set -e zastaví skript při chybě, bez něj skript běží dál', () => {
  const S = fresh();
  run(S, "printf 'set -e\\nfalse\\necho dal\\n' > s.sh");
  assert.equal(output(S, 'bash s.sh'), '');
  run(S, "printf 'false\\necho dal\\n' > s.sh");
  assert.equal(output(S, 'bash s.sh'), 'dal\n');
});

test('co simulátor neumí, to přizná chybou a nic neprovede', () => {
  const S = fresh();
  for (const command of ['while true; do echo x; done', 'cat << KONEC', 'echo $((1+2))', 'echo "neuzavreno']) {
    const text = output(S, command);
    assert.ok(text.length > 5 && !/^x$/m.test(text), `${command} → ${text}`);
  }
  assert.match(output(S, 'neexistuje'), /command not found/);
  assert.match(output(S, 'docker ps'), /další kapitole/);
});

test('nekonečná práce se utne a jména z prototypu nejsou příkazy ani proměnné', () => {
  const S = fresh();
  run(S, "echo 'bash ./r.sh; bash ./r.sh' > r.sh");
  assert.equal(output(S, 'bash r.sh').match(/běží moc dlouho/g).length, 1);
  assert.equal(output(S, 'echo dal'), 'dal\n', 'další příkaz už zase běží');
  for (const word of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.match(output(S, word), /command not found/, word);
  assert.equal(output(S, 'echo "[$constructor]"'), '[]\n');
});

test('text, soubor i výpis mají strop, takže hra nezamrzne ani nepřeteče úložiště', () => {
  const saved = serialize(startOf('boss'));
  for (const [line, answer] of [
    ['a=xxxxxxxxxx; for i in {1..60}; do a="$a$a"; done', /text je moc dlouhý/],
    ['for i in {1..100}; do cat ~/poznamky.txt >> v; cat v v > w; cp w v; done', /File too large/],
    ['echo {1..500}{1..500}{1..500}', /složené závorky/],
    ['for i in {1..500}; do cat ~/ansible/site.yml ~/ansible/site.yml ~/ansible/site.yml ~/ansible/site.yml; done', /běží moc dlouho/],
    ['mkdir d; rm -r d > d/f', /No such file/],
  ]) {
    const S = restore(saved);
    assert.match(output(S, line), answer, line);
    assert.ok(serialize(S).length < 500_000, line);
    assert.equal(output(S, 'echo dal'), 'dal\n');
  }
});

test('každý příkaz z nápovědy existuje a přežije spuštění bez parametrů i s nesmyslem', () => {
  const saved = serialize(startOf('boss'));
  for (const name of Object.keys(COMMANDS)) {
    for (const args of ['', ' neexistuje', ' -x', ' --help', ' a b c d']) {
      const S = restore(saved);
      if (!COMMANDS[name].on || COMMANDS[name].on('vps-01')) run(S, `ssh vps-01 '${name}${args}'`);
      assert.doesNotThrow(() => run(S, name + args), name + args);
    }
  }
});

test('tabulátor doplňuje příkazy, soubory i jména serverů', () => {
  const S = fresh();
  assert.equal(complete(S, 'cat poz').line, 'cat poznamky.txt ');
  assert.equal(complete(S, 'ssh v').line, 'ssh vps-01 ');
  assert.equal(complete(S, 'hist').line, 'history ');
  assert.deepEqual(complete(S, 'cat nic'), { line: 'cat nic', options: [] });
  assert.ok(complete(S, 'c').options.includes('curl'));
});

test('ssh: otisk klíče, odmítnutí, špatný uživatel a návrat zpátky', () => {
  const S = fresh();
  run(S, 'ssh vps-01');
  assert.equal(S.mode.type, 'hostkey');
  answer(S, 'no');
  assert.match(tail(S), /Host key verification failed/);
  assert.equal(prompt(S).host, 'notebook');
  run(S, 'ssh vps-01');
  answer(S, 'jo');
  assert.equal(S.mode.type, 'hostkey', 'na nesmysl se ptá znovu');
  answer(S, 'yes');
  assert.equal(prompt(S).host, 'vps-01');
  run(S, 'exit');
  assert.match(output(S, 'ssh root@vps-01'), /Permission denied \(publickey\)/);
  assert.match(output(S, 'ssh deploy@203.0.113.99'), /timed out|not known/);
  assert.equal(output(S, 'ssh vps-01 hostname'), 'vps-01\n');
  assert.equal(prompt(S).host, 'notebook');
});

test('Ctrl+C ukončí program na popředí, na dotaz odpoví ne', () => {
  const S = fresh();
  run(S, 'ssh vps-01');
  interrupt(S);
  assert.equal(S.mode, null);
  assert.equal(prompt(S).host, 'notebook');
});
