// Síť kurzů Sítě a TCP/IP: výpisy proti skutečným nástrojům z Ubuntu 24.04, cesty paketů, firewall a uložený svět.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as course from '../src/engine/course.js';
import { output, start, termText, type } from './kurz-lekce.mjs';

/** Co se mezi stroji a mezi pokusy liší samo od sebe: časy, náhodné porty a čísla, jména karet v laboratoři a pořadí v ss. */
function plain(text) {
  const same = text.replace(/^Command may disrupt .*\(y\|n\)\? y?\n?/m, '').replace(/ qdisc \w+| link-netns \w+| tentative|@if\d+|^\d+: (?=\w+(?:@if\d+)?: <)|^pipe \d+\n/gm, '')
    .replace(/[\d.]+ ?ms\b|[\d.]+ milliseconds/g, 'T').replace(/^rtt .*$/m, 'rtt').replace(/pid=\d+,fd=\d+/g, 'pid').replace(/^\d\d:\d\d:\d\d\.\d{6}/gm, 'čas')
    .replace(/(198\.51\.100\.7|192\.168\.1\.20)([.:])\d{5}\b/g, '$1$2port').replace(/\b(TS val|ecr|id) [1-9]\d*/g, '$1 N').replace(/\b(seq|ack) \d{6,}/g, '$1 N').replace(/\d+ packets received by filter/, '')
    .replace(/\bseq \d+:\d+|(?<=length )\d+(?=: HTTP)|(?<=\b(?:seq|ack) )\d{2,5}\b/g, 'n').replace(/Port\s+Process/g, 'PortProcess').replace(/[ \t]+/g, ' ').replace(/ $/gm, '').trim();
  return /^(State |Recv-Q)/.test(same) ? [...new Set(same.split('\n'))].filter((row) => !/127\.0\.0\.5[34]/.test(row)).sort().join('\n') : same;
}

test('ip, ping, tracepath, curl, nc, ss, tcpdump a ufw vypíšou totéž co skutečné nástroje z Ubuntu 24.04', () => {
  const { S } = start('port-a-program');
  S.hosts['vps-01'].daemons.hra.stuck = ['198.51.100.7:51026'];
  let compared = 0;
  // Záznam: „@ stroj“ přepne, „$“ je běžný uživatel, „#“ správce a „%“ zavolá z druhého okna, zatímco v prvním běží tcpdump.
  for (const part of gunzipSync(fs.readFileSync(new URL('fixtures/lan-ubuntu-24.04.txt.gz', import.meta.url))).toString().split(/^(?=[@#$] )/m)) {
    const [head, ...rest] = part.split('\n');
    const line = `${head.startsWith('#') ? 'sudo ' : ''}${head.slice(2)}`;
    if (head.startsWith('@')) {
      while (S.shell.length > 1) type(S, 'exit');
      S.lan.past = S.lan.past.filter(({ peer }) => !peer.endsWith(':22')); // v záznamu se mezi stroji přepínalo bez SSH
      for (const host of head.slice(2).split(' z ').reverse()) if (host !== 'notebook') type(S, `ssh ${host}`);
      continue;
    }
    const call = rest[0]?.startsWith('%') ? rest.shift().slice(2) : null;
    S.term.length = 0; // terminál drží jen konec historie a záznam je delší
    let got = output(S, line);
    if (S.mode?.type === 'ask') got += output(S, 'y');
    if (call) {
      const before = termText(S).length;
      course.switchWindow(S, 1);
      type(S, call);
      course.switchWindow(S, 0);
      got += termText(S).slice(before);
    }
    assert.equal(plain(got), plain(rest.join('\n')), `${head} (${S.shell.at(-1).host})`);
    compared += 1;
  }
  assert.equal(compared, 323);
});
