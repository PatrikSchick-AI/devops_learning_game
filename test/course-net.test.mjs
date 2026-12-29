// Kurzy Sítě a TCP/IP: jiné správné cesty, zkratky, které se nesmí počítat, rady po běžných chybách a uložený svět.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as course from '../src/engine/course.js';
import { createPlayer } from './kurz-hrac.mjs';
import { atStep, atTask, output, screenOf, start, termText, type } from './kurz-lekce.mjs';

const LESSONS = course.COURSES.filter(({ id }) => ['networking', 'tcp-ip'].includes(id)).flatMap(({ lessons }) => lessons);
const met = (S) => (S.course.finished ? 'hotovo' : course.view(S).step.goals.map((goal) => (goal.met ? '+' : '-')).join(''));
const sed = (unit, from, to) => `sudo sed -i 's/${from}/${to}/' /etc/krypta/${unit}.conf`;
const restart = (unit) => `sudo systemctl restart ${unit}`;
const okno = (n) => (S) => { course.switchWindow(S, n - 1); };
/** Napíše řádky, funkce pustí nad světem. */
const play = (S, lines) => { for (const line of lines) if (typeof line === 'function') line(S); else type(S, line); return S; };

test('každý úkol jde splnit i jinak než podle ukázaného postupu', async () => {
  const ways = {
    'adresa-a-sit': ['exit', "ssh vps-02 'sudo ip a del 10.0.1.12/24 dev eth1; sudo ip a add 10.0.0.12/24 dev eth1'"],
    'vnitrni-a-verejne': [`${sed('zebricek', '127.0.0.1', '10.0.0.12')} && ${restart('zebricek')}`, 'exit', "echo 'server=203.0.113.11:8080   # pro Kubu' > kuba.conf"],
    // Trasa jen k jednomu stroji a brána smazaná a přidaná.
    'cesta-ven': ['ssh vps-02', 'sudo ip route del default', 'sudo ip r add default via 203.0.113.1 dev eth0', 'sudo ip route add 10.0.50.10 via 10.0.0.1'],
    // Nejdřív smazat chybnou adresu, pak teprve přidat správnou.
    'co-ping-nedokazuje': ['ssh vps-01', 'sudo ip addr del 10.0.10.11/24 dev eth1', 'sudo ip addr add 10.0.0.11/24 dev eth1', 'sudo ip route replace 10.0.50.0/24 via 10.0.0.1 dev eth1', "ssh vps-02 'sudo ip route replace default via 203.0.113.1'", 'sudo systemctl restart web'],
    // Databázi před světem zavře firewall místo adresy.
    'port-a-program': ['exit', 'ssh vps-02', sed('hra', '127.0.0.1', '203.0.113.12'), restart('hra'), sed('chat', '8080', '9000'), restart('chat'), ...['OpenSSH', '8080', '9000/tcp', 'from 10.0.0.11 to any port 5432'].map((rule) => `sudo ufw allow ${rule}`), 'sudo ufw enable', 'y'],
    // Přestěhuje se program, na který hlídač volá.
    'podani-ruky': [okno(1), sed('stav', '9100', '9000'), restart('stav')],
    'odmitnuti-a-ticho': ['sudo ufw allow http', 'sudo ufw allow 8080', sed('databaze', '0.0.0.0', '10.0.0.11'), restart('databaze')],
    'stavy-spojeni': [restart('hra'), 'sudo ufw allow from 10.0.0.12 to any port 9100', sed('statistiky', '5433', '5432'), restart('statistiky'), 'ssh vps-02', sed('hra', '127.0.0.1', '203.0.113.12'), restart('hra'), sed('databaze', '0.0.0.0', '10.0.0.12'), restart('databaze'), 'sudo ufw allow 8080'],
  };
  assert.deepEqual(Object.keys(ways), LESSONS.map(({ id }) => id));
  const more = [
    ['odmitnuti-a-ticho', ['sudo ufw allow in http', 'sudo ufw allow in on eth0 to any port 8080', 'sudo ufw delete allow 5432', 'sudo ufw allow from 10.0.0.12 to 10.0.0.11 port 5432 proto tcp']],
    // Oba porty v jednom pravidle.
    ['odmitnuti-a-ticho', ['sudo ufw allow 80,8080/tcp', 'sudo ufw allow in on eth1 to any port 5432', 'sudo ufw delete allow 5432']],
    ['odmitnuti-a-ticho', ['sudo ufw allow proto tcp from any to any port 80,8080', 'sudo ufw delete allow 5432', 'sudo ufw allow from 10.0.0.0/24 to any port 5432 proto tcp']],
  ];
  for (const [id, lines] of [...Object.entries(ways), ...more]) {
    const { S } = (await atTask(id)).box;
    play(S, lines);
    assert.ok(S.course.finished, `${id}: ${met(S)}\n${termText(S).slice(-1500)}`);
    assert.deepEqual(S.course.results[id], { helped: false });
  }
});

test('na začátku úkolu platí jen to, co má vydržet, a zkratka cíl nesplní', async () => {
  const LOCAL = 'ssh -N -L 8080:127.0.0.1:8080 vps-02';
  const cases = {
    'adresa-a-sit': ['--', ['exit', 'ssh vps-02', 'sudo ip addr add 10.0.0.12 dev eth1'], '--', ['sudo ip addr del 10.0.0.12/32 dev eth1', 'sudo ip addr add 10.0.0.12/24 dev eth0'], '--', ['sudo ip addr del 10.0.0.12/24 dev eth0', 'sudo ip addr add 10.0.0.12/24 dev eth1'], '+-'],
    // Komentář a dva řádky se stejným klíčem nic neříkají, jiná adresa taky ne.
    // Na portu 80 odpovídá web, ne databáze.
    'vnitrni-a-verejne': ['--', [sed('zebricek', '127.0.0.1:5432', '10.0.0.12:80'), restart('zebricek')], '--', [sed('zebricek', '10.0.0.12:80', '10.0.0.12:5432')], '--', [restart('zebricek'), 'exit', "echo '# server = 203.0.113.11:8080' >> kuba.conf"], '+-', ["echo 'server = 203.0.113.11:8080' >> kuba.conf"], '+-', ["echo 'server = 203.0.113.11:80801' > kuba.conf"], '+-'],
    'cesta-ven': ['--', ["ssh vps-02 'sudo ip route replace default via 10.0.0.1'"], '-+', ["ssh vps-02 'sudo ip route replace default via 203.0.113.1'"], '+-'],
    'co-ping-nedokazuje': ['---', ['ssh vps-01', 'sudo ip addr add 10.0.0.11 dev eth1'], '---', ['sudo ip addr del 10.0.0.11/32 dev eth1', 'sudo ip addr add 10.0.0.11/24 dev eth1'], '---', ['sudo ip addr del 10.0.0.11/24 dev eth1', 'sudo ip addr add 10.0.0.10/24 dev eth1', 'sudo ip route add 10.0.50.0/24 via 10.0.0.1'], '---'],
    // Tunel z notebooku není hra dostupná z internetu a cizí program na portu 8080 není hra.
    'port-a-program': ['---', ['exit', LOCAL], '---', ['^C', 'ssh vps-02', sed('hra', '8080', '8081'), restart('hra'), restart('chat')], '--+', [sed('databaze', '0.0.0.0', '127.0.0.1'), restart('databaze')], '--+'],
    // Hlídač připojený k jinému programu a stav otevřený do světa.
    'podani-ruky': ['-+', [okno(1), "ssh vps-02 \"sudo sed -i 's/9000/80/' /etc/krypta/hlidac.conf; sudo systemctl restart hlidac\""], '-+', [sed('stav', '10.0.0.11', '0.0.0.0'), restart('stav')], '--', ['sudo systemctl stop stav'], '--'],
    // Pro všechny znamená pro všechny: ani pravidlo jen pro notebook, ani databáze schovaná jen před ním.
    'odmitnuti-a-ticho': ['--+', ['sudo ufw allow 80,8080/tcp', 'sudo ufw allow from 10.0.0.0/2 to any port 5432 proto tcp', 'sudo ufw delete allow 5432'], '+-+', ['sudo ufw delete allow 80,8080/tcp', 'sudo ufw allow from 192.0.0.0/3 to any port 80,8080 proto tcp'], '--+', ['sudo ufw delete allow from 192.0.0.0/3 to any port 80,8080 proto tcp', 'sudo ufw delete allow from 10.0.0.0/2 to any port 5432 proto tcp', 'sudo ufw allow 5432'], '--+', ['sudo ufw disable'], '+--', ['sudo ufw enable', 'y', 'sudo ufw allow proto tcp from 198.51.100.7 to any port 80,8080'], '--+', ['sudo ufw delete allow 5432', 'sudo ufw deny from 198.51.100.7 to any port 5432', 'sudo ufw allow 5432'], '--+', ['sudo ufw delete allow 22/tcp'], '---', ['sudo ufw allow 22', 'sudo ufw delete allow 5432', 'sudo ufw allow 5432/tcp'], '--+'],
    'stavy-spojeni': ['----', ['sudo ufw disable'], '----', ['sudo ufw enable', 'y', 'sudo systemctl stop hra'], '----', ['sudo systemctl start hra'], '---+', ['sudo ufw delete allow 8080/tcp'], '---+'],
  };
  assert.deepEqual(Object.keys(cases), LESSONS.map(({ id }) => id));
  for (const [id, [first, ...rest]] of Object.entries(cases)) {
    const { S } = (await atTask(id)).box;
    assert.equal(met(S), first, id);
    for (let i = 0; i < rest.length; i += 2) {
      play(S, rest[i].map((line) => (line === '^C' ? course.interrupt : line)));
      assert.equal(met(S), rest[i + 1], `${id}: ${rest[i].at(-1)}\n${termText(S).slice(-600)}`);
    }
  }
});

test('po běžné chybě rada pojmenuje, co se stalo, a řekne, jak dál', async () => {
  // [lekce, krok nebo null pro úkol, příkazy, rada]
  const conf = (unit, ...rows) => (S) => type(S, `sudo nano /etc/krypta/${unit}.conf`, [`${rows.join('\n')}\n`]);
  const cases = [
    // Rada ke službě vychází z dnešního souboru, ne z toho, co je v logu.
    ['port-a-program', null, ['exit', 'ssh vps-02', 'sudo systemctl restart chat', conf('chat', 'bind = 0.0.0.0', 'port = 8081'), 'sudo systemctl start chat', 'systemctl status chat'], null],
    ['vnitrni-a-verejne', 'nastaveni', ['ssh vps-01', conf('statistiky', 'cil = 10.0.0.12'), restart('statistiky')], /neběží: `.*cil musí být adresa:port`/],
    ['vnitrni-a-verejne', 'nastaveni', ['ssh vps-01', conf('statistiky', 'cil = 10.0.0.12'), restart('statistiky'), conf('statistiky', 'cil = 10.0.0.12:5432')], /neběží\. Spusť ji: `sudo systemctl start statistiky`/],
    ['vnitrni-a-verejne', 'nastaveni', ['ssh vps-01', conf('statistiky', 'cil = 10.0.0.12:80'), restart('statistiky'), 'systemctl status statistiky'], /ještě není řádek `cil = 10\.0\.0\.12:5432`/],
    ['vnitrni-a-verejne', 'nastaveni', ['ssh vps-01', conf('statistiky', 'cil = 10.0.0.12:5432', 'cil = 203.0.113.12:5432'), restart('statistiky')], /`cil` víckrát a platí ten poslední, `cil = 203/],
    ['port-a-program', 'prenastav', ['ssh vps-01', conf('stav', 'bind = 0.0.0.0', 'bind = 127.0.0.1', 'port = 9100'), restart('stav')], /`bind` víckrát/],
    ['stavy-spojeni', null, ['exit', 'ssh vps-02', 'sudo systemctl stop hra', conf('hra', 'bind = 0.0.0.0', 'port = 8080'), 'sudo ufw allow 8080/tcp'], /`hra` na vps-02 neběží\. Spusť ji/],
    ['stavy-spojeni', null, [conf('statistiky', 'cil = 10.0.1.12:5432'), restart('statistiky')], /`statistiky` volá na 10\.0\.1\.12\. Takovou adresu/],
    ['odmitnuti-a-ticho', 'povolit', ['sudo ufw disable', 'exit', 'curl http://203.0.113.12:8080'], /Firewall na vps-02 je vypnutý.*`sudo ufw enable`/],
    // Řádek napsaný na jiném stroji se nepočítá a kurz nesmí tvrdit, že se něco rozbilo.
    ['stavy-spojeni', 'time-wait', ['curl http://203.0.113.11', 'ss -tan', 'exit', 'ss -tan', 'ss -tan'], /^Krok má víc.*`curl http:\/\/203\.0\.113\.11`\.$/], ['co-ping-nedokazuje', 'spustit', ['systemctl status hra', 'sudo systemctl start hra', 'ssh vps-02', 'sudo systemctl start hra', 'sudo systemctl start hra'], /^Krok má víc.*`systemctl status hra`\.$/],
    ['cesta-ven', 'kudy', ['ip route get 192.168.1.30', 'ip route get 203.0.113.12'], /chybí ještě cesta k serveru: `ip route get 203\.0\.113\.11`/], ['vnitrni-a-verejne', 'verejna', ['ip -br addr', 'curl http://203.0.113.11:8080'], /tvoji adresu neobsahuje/], ['port-a-program', 'dva-porty', ['curl 203.0.113.11:80 203.0.113.11:8080'], /víc adres najednou/],
    ['odmitnuti-a-ticho', null, ['sudo ufw delete 1', 'y', 'exit', 'ssh vps-02', 'ssh vps-01'], /odnikud nepřihlásíš/], ['podani-ruky', 'tri-pakety', [(S) => { course.switchWindow(S, 0); course.interrupt(S); }], /nezachytil\. Pusť ho znovu/],
    // Přepsat výchozí cestu by hráče odřízlo, spletl si jen síť.
    ['cesta-ven', 'pridat-cestu', ['sudo ip route add default via 10.0.0.1'], /^Řádek pro `default` už v tabulce je a patří tam, vede přes 203\.0\.113\.1/], ['cesta-ven', 'pridat-cestu', ['sudo ip route add 10.0.50.0/24 via 10.0.0.1 dev eth0'], /jméno karty/],
    ['cesta-ven', null, ['ssh vps-02', 'ssh vps-01'], /`exit` se vrať na vps-01\.$/], ['co-ping-nedokazuje', null, ['ping 203.0.113.11'], null], ['co-ping-nedokazuje', null, ['ping -c 2 192.168.130'], /zkrácenou adresu/],
    ['adresa-a-sit', null, ['exit', 'ssh vps-02', 'sudo ip addr add 10.0.0.12/24 dev eth0'], /`sudo ip addr del 10\.0\.0\.12\/24 dev eth0`/], ['podani-ruky', 'data-a-konec', ['curl -I http://203.0.113.11'], /to, co krok čeká, nezachytil/], ['stavy-spojeni', 'syn-sent', ['ssh vps-02', 'sudo ss -tan state ESTAB'], /jen celá jména/],
    ['adresa-a-sit', 'pridat', ['ip addr add 10.0.0.77/24 dev eth1'], /Chybí `sudo`.*`sudo ip addr add 10/],
    ['adresa-a-sit', 'pridat', ['sudo ip addr add 10.0.0.77/24 dev eth0'], /na `eth0`, patří na `eth1`/],
    ['adresa-a-sit', 'pridat', ['sudo ip addr add 10.0.0.77/24 dev eth0', 'ip -br addr', 'ip -br addr'], /na `eth0`, patří na `eth1`. Smaž ji, `sudo ip addr del 10\.0\.0\.77\/24 dev eth0`, a přidej znovu\.$/],
    ['adresa-a-sit', 'pridat', ['sudo ip addr add 10.0.0.77/16 dev eth1', 'sudo ip addr add 10.0.0.77/24 dev eth1', 'ip -br addr', 'sudo ip addr del 10.0.0.77/24 dev eth1', 'ip -br addr'], /navíc adresa 10\.0\.0\.77\/16/],
    ['adresa-a-sit', 'pridat', ['sudo ip addr add 10.0.0.7/24 dev eth1', 'sudo ip addr add 10.0.0.77/24 dev eth1', 'ip -br addr', 'sudo ip addr del 10.0.0.77/24 dev eth1', 'ip -br addr', 'ip -br addr'], /navíc adresa 10\.0\.0\.7\/24\. Smaž ji: `sudo ip addr del 10\.0\.0\.7\/24 dev eth1`\.$/],
    // Adresa druhého serveru na tomhle: odpovídá si sám a ping vypadá v pořádku.
    ['adresa-a-sit', null, ['sudo ip addr add 10.0.0.12/24 dev eth1', 'ping -c 1 10.0.0.12'], /patří vps-02, ale má ji i vps-01.*`sudo ip addr del 10\.0\.0\.12\/24 dev eth1`/],
    ['co-ping-nedokazuje', null, ['ssh vps-01', 'sudo ip addr add 10.0.0.12/24 dev eth1', 'ssh vps-02'], /patří vps-02, ale má ji i vps-01/],
    ['adresa-a-sit', 'pridat', ['sudo ip addr add 10.0.0.77 dev eth1'], /přidej ji s `\/24`/],
    ['adresa-a-sit', 'pridat', ['sudo ip addr add 10.0.0.77/24'], /na kterou kartu/],
    ['adresa-a-sit', 'odebrat', ['sudo ip addr del 10.0.0.11/24 dev eth1'], /Vrať ji: `sudo ip addr add 10\.0\.0\.11\/24 dev eth1`/],
    ['adresa-a-sit', 'odebrat', ['sudo ip addr del 203.0.113.11/24 dev eth0'], /Na vps-01 už se odnikud nepřihlásíš.*„Od začátku“/],
    ['vnitrni-a-verejne', 'nastaveni', ['exit', 'ssh vps-01', sed('statistiky', '203.0.113.12', '10.0.0.12')], /Restartuj ho/],
    ['cesta-ven', 'pridat-cestu', ['sudo ip route add 10.0.50.0/24 via 203.0.113.1'], /`sudo ip route replace 10\.0\.50\.0\/24 via 10\.0\.0\.1`/],
    ['cesta-ven', 'pridat-cestu', ['sudo ip route add 10.0.50.10/24 via 10.0.0.1'], /adresa celé sítě/],
    ['cesta-ven', null, ['exit', 'ssh vps-02'], /Přihlas se na vps-01 a tam napiš `ssh vps-02`/],
    // vps-02 je zvenku nedostupný už od začátku, takže chybějící adresa na vps-01 není konec, jde vrátit.
    ['cesta-ven', null, ['sudo ip addr del 10.0.0.11/24 dev eth1', 'exit', 'ssh vps-02'], /Začni na vps-01/],
    ['cesta-ven', null, ['exit', 'sudo ip route del default', 'ssh vps-01'], /chybí i výchozí brána/],
    ['port-a-program', null, ['exit', 'ssh vps-02', sed('databaze', '0.0.0.0', '10.0.0.11'), restart('databaze')], /Takovou adresu tenhle stroj nemá/],
    ['port-a-program', null, ['exit', 'ssh vps-02', sed('databaze', '0.0.0.0', '127.0.0.1'), restart('databaze')], /nedosáhne ani vps-01/],
    ['podani-ruky', 'odposlech', ['ssh vps-01', 'sudo tcpdump -n -i eth1 -c 3 tcp port 80'], /poslouchá na `eth1`.*s `-i eth0`/],
    ['podani-ruky', 'odposlech', ['ssh vps-01', 'sudo tcpdump -n -i eth0 -c 3 tcp port 8080'], /na port 80 nechytí celé.*`tcp port 80`/],
    ['podani-ruky', 'odposlech', ['ssh vps-01', 'sudo tcpdump -n -i eth0 -c 1 tcp port 80'], /s `-c 3`/],
    ['podani-ruky', 'odposlech', [okno(2), 'ssh vps-01', 'sudo tcpdump -n -i eth0 -c 3 tcp port 80'], /drží druhé okno/],
    ['podani-ruky', 'cely-hovor', ['sudo tcpdump -n -i eth1 -c 10 tcp port 80'], /poslouchá na `eth1`/],
    ['podani-ruky', 'cely-hovor', ['sudo tcpdump -n -i eth0 -c 1 tcp port 80'], /`-c 1`, ale další krok počítá.*s `-c 10`/],
    ['podani-ruky', 'zavreny-port', ['sudo tcpdump -n -i eth1 -c 2 tcp port 8099'], /poslouchá na `eth1`/],
    ['podani-ruky', 'tri-pakety', [okno(1), course.interrupt, okno(2), 'curl http://203.0.113.11'], /`tcpdump` neběží/],
    ['podani-ruky', 'data-a-konec', ['curl https://203.0.113.11:80'], /mluví http, ne https/],
    ['odmitnuti-a-ticho', 'timeout', ['curl --connect-timeout x http://203.0.113.12:8080', 'nc -zv -w 3s 203.0.113.12 8080'], /počet vteřin/],
    ['vnitrni-a-verejne', null, [sed('zebricek', '127.0.0.1:5432', '10.0.0.12:80'), restart('zebricek')], /port 5432/],
    ['co-ping-nedokazuje', null, ['ssh vps-01', 'sudo ip addr add 10.0.0.10/24 dev eth1'], /pod jinou adresou.*10\.0\.0\.11\/24/],
    ['odmitnuti-a-ticho', 'jen-sousedi', ['ssh vps-02', 'sudo ufw disable', 'sudo ufw status'], /Firewall na vps-02 je vypnutý/],
    ['odmitnuti-a-ticho', 'jen-sousedi', ['ssh vps-02', 'sudo ufw allow 5432/tcp'], /pouští na port 5432 i internet/],
    ['odmitnuti-a-ticho', 'jen-sousedi', ['ssh vps-02', 'sudo ufw allow 5432', 'sudo ufw allow from 10.0.0.0/24 to any port 5432 proto tcp', 'sudo ufw status'], /`allow 5432` na vps-02 pouští na port 5432 i internet.*`sudo ufw delete allow 5432`.*pro vnitřní síť už máš/],
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw allow 22/tcp', 'sudo ufw enable', '', 'sudo ufw enable', 'n'], /na otázku odpověz `y`\.$/],
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw allow 22/udp'], /nepustí přes SSH, to je TCP na portu 22.*`sudo ufw allow 22\/tcp`/],
    // Rada zapnout firewall platí, jen když ho pak hráč doopravdy projde.
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw allow 22/udp', 'sudo ufw enable', 'n'], /nepustí přes SSH.*`sudo ufw allow 22\/tcp`/],
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw allow from 198.51.100.7 to any port 22 proto tcp'], /SSH je povolené/],
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw deny 22', 'sudo ufw allow 22/tcp'], /zakazuje.*`sudo ufw delete deny 22`/],
    ['odmitnuti-a-ticho', null, ['sudo ufw deny 22', 'sudo ufw delete allow 22/tcp'], /smaž pravidlo.*`sudo ufw delete deny 22`/],
    // Překlep v síti nebo protokolu: pravidlo nepustí nikoho a kolegovo se nesmí smazat s tím, že je hotovo.
    ['odmitnuti-a-ticho', null, ['sudo ufw allow from 10.0.1.0/24 to any port 5432 proto tcp'], /nepustí nikoho.*Volá vps-02 z adresy 10\.0\.0\.12/],
    ['odmitnuti-a-ticho', 'jen-sousedi', ['ssh vps-02', 'sudo ufw allow from 10.0.0.0/24 to any port 5432 proto udp'], /nepustí nikoho.*přes TCP/],
    ['odmitnuti-a-ticho', null, ['sudo ufw allow 80/udp'], /nepustí nikoho.*Má to být TCP/],
    ['odmitnuti-a-ticho', null, ['sudo ufw allow 80,8080'], /chce i protokol/],
    ['odmitnuti-a-ticho', null, ['sudo ufw allow proto tcp from 198.51.100.7 to any port 80,8080'], /port 80 na vps-01 pouští firewall jen někoho z internetu.*`sudo ufw allow 80\/tcp`/],
    ['port-a-program', 'kdo-posloucha', ['ssh vps-01', 'sudo ss -tln'], /volba `-p`/],
    // Bez `-n` programy vidět jsou, chybí čísla portů. Totéž v každém kroku se `ss`.
    ['port-a-program', 'kdo-posloucha', ['ssh vps-01', 'sudo ss -tlp'], /^Místo čísel portů.*jména služeb.*`-n`\.$/], ['odmitnuti-a-ticho', 'program-bezi', ['ssh vps-02', 'sudo ss -tlp'], /`-n`\.$/], ['stavy-spojeni', 'syn-sent', ['ssh vps-02', 'sudo ss -tan state syn-sent'], /volba `-p`/],
    ['adresa-a-sit', 'sousede', ['ip niegh'], /nejspíš překlep/],
    // Rada s dalším příkazem řekne i stroj, když hráč mezitím odešel jinam.
    ['port-a-program', 'prenastav', ['ssh vps-01', sed('stav', '127.0.0.1', '0.0.0.0'), restart('stav'), 'exit', 'ssh vps-02'], /`sudo ss -tlnp`.*Patří to na vps-01, teď jsi na vps-02.*`exit`.*`ssh vps-01`/],
    ['port-a-program', 'prenastav', ['ssh vps-01', sed('stav', '127.0.0.1', '0.0.0.0'), restart('stav'), 'exit'], /`sudo ss -tlnp`.*teď jsi na notebooku.*`ssh vps-01`/],
    // Nula na začátku čísla znamená pro skutečné nástroje jiné číslo, takže ji simulátor nesmí mlčky přejít.
    ['cesta-ven', 'pridat-cestu', ['sudo ip route add 10.0.50.0/24 via 10.0.00.1'], /neumí adresu s nulou na začátku čísla/],
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw enable', 'y'], /Dokud jsi na vps-01 připojený, povol ho: `sudo ufw allow 22\/tcp`/],
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw enable', 'y', 'exit'], /Na vps-01 už se odnikud nepřihlásíš.*„Od začátku“/],
    ['odmitnuti-a-ticho', null, ['sudo ufw deny 5432', 'sudo ufw allow from 10.0.0.0/24 to any port 5432'], /`deny 5432`.*Platí první, které sedí/],
    ['stavy-spojeni', null, ['sudo ufw disable'], /Firewall na vps-01 je vypnutý/],
    ['stavy-spojeni', null, ['exit', 'ssh vps-02', sed('hra', '127.0.0.1', '10.0.0.12'), restart('hra'), 'sudo ufw allow 8080/tcp'], /hra poslouchá jen na 10\.0\.0\.12:8080/],
    ['stavy-spojeni', 'restart', [restart('hra')], /Restart se povedl\. Teď se podívej/],
    // Cíl mimo vlastní síť: mlčí brána, ne cíl. A `curl` chybou 7 hlásí odmítnutí i chybějící cestu.
    ['cesta-ven', null, ['ssh vps-02', 'sudo ip route replace default dev eth0'], /nemá bránu.*`sudo ip route replace default via 203\.0\.113\.1`/],
    ['cesta-ven', null, ['ssh vps-02', 'ping -c 1 10.0.50.10'], /Když je mimo ni a hlásí to stroj, na kterém jsi, neodpovídá směrovač/],
    ['co-ping-nedokazuje', null, ['ssh vps-01', 'sudo ip addr add 10.0.0.11/24 dev eth1', 'ssh vps-02', 'sudo ip route del default', 'curl http://10.0.50.10'], /nebo k němu nevede cesta.*`nc -zv`/],
  ];
  for (const [lesson, id, lines, advice] of cases) {
    const S = play(id ? await atStep(lesson, id) : (await atTask(lesson)).box.S, lines);
    if (advice) assert.match(S.course.advice ?? '', advice, `${lesson}.${id}: ${lines.at(-1)}\n${termText(S).slice(-600)}`);
    else assert.equal(S.course.advice ?? null, null, `${lesson}.${id}: ${lines.at(-1)}`);
    assert.ok(!S.course.finished);
  }
});

test('krok s víc příkazy skončí až po posledním, aby výklad seděl na výpis, který má hráč před sebou', async () => {
  const early = [];
  for (const { id, steps } of LESSONS) {
    for (const step of steps.filter(({ command, goals }) => !goals && command?.includes('\n'))) {
      const S = await atStep(id, step.id);
      const lines = step.command.split('\n');
      for (const [at, line] of lines.entries()) {
        type(S, line);
        if (S.mode?.type === 'editor') type(S, [course.view(S).step.file.text]);
        if (S.mode?.type === 'ask') type(S, 'y');
        if (at < lines.length - 1 && course.view(S).step?.id !== step.id) early.push(`${id}.${step.id}: stačilo „${line}“`);
      }
      assert.notEqual(course.view(S).step?.id, step.id, `${id}.${step.id} po všech příkazech neskončil`);
    }
  }
  assert.deepEqual(early, []);
});

test('vynechaný řádek kroku, zapomenuté sudo ani jiný stroj nepošle hráče na začátek lekce a rada řekne, co chybí', async () => {
  const lost = [];
  for (const { id, steps } of LESSONS) {
    for (const step of steps.filter(({ command, goals }) => !goals && command?.includes('\n'))) {
      const rows = step.command.split('\n');
      const skips = rows.slice(0, -1).filter((row) => !/^(ssh vps-\d+|exit)$/.test(row));
      const tries = [...rows.slice(0, -1).map((_, skip) => rows.filter((row, at) => at !== skip)), ...rows.filter((row) => /^sudo /.test(row)).map((plain) => rows.map((row) => (row === plain ? row.slice(5) : row))), ...['vps-01', 'vps-02'].map((name) => [`ssh ${name}`, ...rows])];
      for (const lines of tries) {
        const S = await atStep(id, step.id);
        for (const line of [...lines, lines.at(-1), lines.at(-1)]) {
          if (course.view(S).step?.id !== step.id) break;
          type(S, line);
          // Na stroji, kde soubor není, nejde ani uložit.
          if (S.mode?.type === 'editor') { course.saveFile(S, course.view(S).step.file.text); course.closeEditor(S); }
          if (S.mode?.type === 'ask') type(S, 'y');
        }
        const skipped = skips.find((row) => !lines.some((line) => row.endsWith(line)));
        if (skipped && course.view(S).step?.id !== step.id) lost.push(`${id}.${step.id} skončil bez „${skipped}“`);
        const text = S.course.advice ?? '';
        if (course.view(S).step?.id === step.id && (!text || /„Od začátku“|zkratky z ~/.test(text))) lost.push(`${id}.${step.id}: ${lines.join(' ; ')} → ${text}`);
      }
    }
  }
  assert.deepEqual(lost, []);
});

test('o firewallu rozhoduje, koho pravidlo opravdu pustí, ne jak je napsané', async () => {
  // [pravidlo s portem P, pustí každého, pustí jen vnitřní síť]
  const rules = [
    ['P', true, false], ['P/tcp', true, false], ['P,9999/tcp', true, false], ['from any to any port P', true, false], ['from 0.0.0.0/0 to any port P proto tcp', true, false], ['in on eth0 to any port P', true, false], ['to 203.0.113.12 port P', true, false],
    ['P/udp', false, false], ['from 198.51.100.7 to any port P', false, false], ['from 10.0.10.0/24 to any port P', false, false],
    ['from 10.0.0.0/24 to any port P', false, true], ['from 10.0.0.11 to any port P proto tcp', false, true], ['from 10.0.0.0/8 to any port P', false, true], ['in on eth1 to any port P', false, true], ['from 10.0.0.11 to 10.0.0.12 port P', false, true], ['from 10.0.0.0/24', false, true],
  ];
  for (const [rule, all, inner] of rules) {
    const S = play(await atStep('odmitnuti-a-ticho', 'povolit'), [`sudo ufw allow ${rule.replace('P', 8080)}`, 'exit', 'curl --connect-timeout 3 http://203.0.113.12:8080']);
    assert.equal(course.view(S).step.id !== 'povolit', all, `povolit: ${rule}`);
    if (!all) assert.match(S.course.advice, /`sudo ufw allow 8080\/tcp`/, rule);
    const T = play(await atStep('odmitnuti-a-ticho', 'jen-sousedi'), ['ssh vps-02', `sudo ufw allow ${rule.replace('P', 5432)}`]);
    assert.equal(course.view(T).step.id, 'jen-sousedi');
    if (all || inner) assert.match(T.course.advice, all ? /pouští na port 5432 i internet/ : /`sudo ufw status`/, rule);
    type(T, 'sudo ufw status');
    assert.equal(course.view(T).step.id !== 'jen-sousedi', inner, `jen-sousedi: ${rule}`);
  }
});

test('kdo udělá přesně to, co mu radí rada, dojde k cíli a nechodí dokola', async () => {
  // [lekce, krok nebo null pro závěrečný úkol, co hráč pokazil]
  const cases = [
    // Dvě chyby v jedné cestě: užší síť vyhrává, dokud ji hráč nesmaže.
    ...['10.0.50.0/25 via 203.0.113.1', '10.0.50.10 via 10.0.0.12', '10.0.50.0 via 10.0.0.1', '10.0.0.0/16 via 203.0.113.1', '10.0.50.0/24 dev eth1'].map((path) => ['cesta-ven', 'pridat-cestu', [`sudo ip route add ${path}`]]),
    ...['10.0.0.0/2', '9.0.0.0/8', '10.0.1.0/24', '10.0.0.0', '203.0.113.12'].map((from) => ['odmitnuti-a-ticho', null, ['sudo ufw allow 80,8080/tcp', `sudo ufw allow from ${from} to any port 5432 proto tcp`, 'sudo ufw delete allow 5432']]),
    ['port-a-program', 'obsazeno', ['sudo systemctl stop hra', 'sudo systemctl start chat']], ['odmitnuti-a-ticho', 'povolit', ['sudo ufw disable']], ['odmitnuti-a-ticho', 'povolit', ['sudo ufw deny 8080/tcp', 'exit']], ['odmitnuti-a-ticho', 'povolit', ['sudo ufw allow from 192.0.0.0/8 to any port 8080']], ['odmitnuti-a-ticho', 'jen-sousedi', ['ssh vps-02', 'sudo ufw allow from 10.0.0.0/2 to any port 5432 proto tcp']],
  ];
  for (const [lesson, id, lines] of cases) {
    const S = play(id ? await atStep(lesson, id) : (await atTask(lesson)).box.S, lines);
    const step = course.view(S).step.id;
    for (let round = 0; round < 6 && course.view(S).step?.id === step; round += 1) {
      const said = course.view(S).advice ?? '';
      const next = [...said.matchAll(/`((?:sudo|ssh|exit|curl)\b[^`]*)`/g)].flatMap(([, line]) => (line.endsWith('ufw enable') ? [line, 'y'] : [line]));
      const moves = next.filter((line) => /^(ssh|exit)/.test(line));
      const now = said.includes('teď jsi na') ? moves : next;
      if (now.length) play(S, now); else play(S, LESSONS.find((one) => one.id === lesson).steps.find((one) => one.id === step).command?.split('\n') ?? []);
    }
    assert.notEqual(course.view(S).step?.id, step, `${lesson}: ${lines.at(-1)}: ${course.view(S).advice}`);
  }
});

test('po odhlášení zbyde SSH v TIME-WAIT tomu, kdo se přihlásil, a za minutu zmizí', () => {
  const { S } = start('stavy-spojeni');
  type(S, 'ssh vps-01', 'exit', "ssh vps-01 'true'");
  assert.equal(output(S, 'ss -tan').match(/TIME-WAIT .*192\.168\.1\.20:\d+ +203\.0\.113\.11:22/g)?.length, 2);
  type(S, 'ssh vps-01');
  assert.doesNotMatch(output(S, 'ss -tan'), /TIME-WAIT/);
  type(S, 'exit', 'sleep 61');
  assert.doesNotMatch(output(S, 'ss -tan'), /TIME-WAIT/);
  // Příkaz pro jednou vidí vlastní přihlášení, a hláška systemctl radí `journalctl -xeu`.
  assert.doesNotMatch(output(S, "ssh vps-01 'sudo journalctl -xeu hra.service'"), /nginx|sshd/);
  assert.match(output(S, "ssh vps-01 'ss -tan'"), /ESTAB +0 +0 +203\.0\.113\.11:22 +198\.51\.100\.7:/);
  type(S, 'sleep 61');
  // Spojení, kterému změna sítě vzala cestu, nikdo nezavřel.
  type(S, 'ssh vps-01', 'sudo ip route del default');
  assert.doesNotMatch(output(S, 'ss -tan'), /TIME-WAIT/);
});

test('výklad neplatí za popis výpisu, který hráč nemá před sebou', async () => {
  const DUMP = 'sudo tcpdump -n -i eth0';
  // [lekce, krok, řádky, rada, se kterou krok trvá, nebo null, když skončí s poznámkou, že výpis vypadá jinak]
  const cases = [
    ['adresa-a-sit', 'karty', ['ip -4 -br addr'], null], ['adresa-a-sit', 'soused', ['ping -c 2 192.168.1.30 | tail -2'], null], ['port-a-program', 'kdo-posloucha', ['ssh vps-01', 'sudo ss -tlnp4'], null],
    ['adresa-a-sit', 'soused', ['ping -c 12 192.168.1.30'], null], ['stavy-spojeni', 'navazane', ['ssh vps-01', 'ss -ta'], null], ['stavy-spojeni', 'syn-sent', ['ssh vps-02', 'sudo ss -tanp'], null], ['stavy-spojeni', 'restart', ['sudo systemctl restart hra', 'sudo ss -tanp'], null],
    ['stavy-spojeni', 'time-wait', ['exit', 'curl https://203.0.113.11:80', 'ss -tan'], /`curl http:\/\/203\.0\.113\.11`/], ['stavy-spojeni', 'time-wait', ['exit', 'curl http://203.0.113.11:8080', 'ss -tan'], /`curl http:\/\/203\.0\.113\.11`/],
    ['podani-ruky', 'odposlech', ['ssh vps-01', `${DUMP} -c 4 tcp port 80`], /`-c 4`, ale další krok počítá s tím, že paketů bude 3.*s `-c 3`/], ['podani-ruky', 'cely-hovor', [`${DUMP} tcp port 80`], /Bez `-c` `tcpdump` sám neskončí.*s `-c 10`/], ['podani-ruky', 'zavreny-port', [`${DUMP} -c 20 tcp port 8099`], /paketů bude 2/],
    // Jiný stav, jen zkouška portu a spojení, které mezitím vypršelo.
    ['stavy-spojeni', 'restart', ['sudo systemctl restart hra', 'sudo ss -tanp state established'], null], ['stavy-spojeni', 'restart', ['sudo systemctl restart hra', 'sudo ss -tanp state time-wait'], null], ['stavy-spojeni', 'time-wait', ['exit', 'curl http://203.0.113.11', 'ss -tan state time-wait'], null],
    ['stavy-spojeni', 'time-wait', ['exit', 'nc -zv 203.0.113.11 80', 'ss -tan'], /`curl http:\/\/203\.0\.113\.11`/], ['stavy-spojeni', 'time-wait', ['exit', 'curl http://203.0.113.11', 'sleep 61', 'ss -tan', 'ss -tan'], /vydrží jen minutu.*znovu a hned po něm `ss -tan`\.$/],
    ['odmitnuti-a-ticho', 'zapnout', ['exit', 'ssh vps-01', 'sudo ufw allow 22/tcp', 'sudo ufw --force enable'], null], ['podani-ruky', 'tri-pakety', [okno(1), course.interrupt, `${DUMP} -c 5 tcp port 80`, okno(2), 'curl http://203.0.113.11'], null],
    // Adresa, na které program poslouchá, smí být i jedna konkrétní.
    ['port-a-program', 'prenastav', ['ssh vps-01', sed('stav', '127.0.0.1', '203.0.113.11'), restart('stav'), 'sudo ss -tlnp'], null],
  ];
  for (const [lesson, id, lines, advice] of cases) {
    const S = play(await atStep(lesson, id), lines);
    assert.equal(course.view(S).step.id === id, Boolean(advice), `${lesson}.${id}: ${lines.at(-1)}`);
    if (advice) assert.match(S.course.advice ?? '', advice, `${lesson}.${id}: ${lines.at(-1)}`);
    else assert.match(course.view(S).just[0].result, /tvůj výpis může vypadat jinak/, `${lesson}.${id}`);
  }
  // Jiný zápis se stejným výpisem poznámku nedostane.
  for (const [lesson, id, line] of [['stavy-spojeni', 'restart', 'sudo systemctl restart hra && sudo ss -tanp state CLOSE-WAIT'], ['stavy-spojeni', 'syn-sent', 'ssh vps-02 sudo ss -tanp state syn-sent'], ['port-a-program', 'smycka', 'curl http://localhost:9100'], ['stavy-spojeni', 'navazane', "ssh vps-01 'ss -tan'"]]) {
    const now = course.view(play(await atStep(lesson, id), [line]));
    assert.ok(now.step.id !== id && !now.just[0].result.includes('může vypadat jinak'), `${lesson}.${id}: ${line}`);
  }
});

test('co výklad tvrdí o chybách, platí i v simulaci', async () => {
  const said = (id, step) => LESSONS.find((one) => one.id === id).steps.find((one) => one.id === step).result;
  // Odmítnout umí i firewall, když program běží.
  const { S } = start('odmitnuti-a-ticho');
  play(S, ['ssh vps-02', 'sudo ufw reject 8080/tcp', 'exit']);
  assert.match(output(S, 'nc -zv 203.0.113.12 8080'), /Connection refused/);
  assert.match(said('odmitnuti-a-ticho', 'refused'), /firewall.*`reject`/);
  // Bez lomítka je v síti sama jen nová adresa, sousedy zná karta díky té první.
  const T = play(await atStep('adresa-a-sit', 'pridat'), ['sudo ip addr add 10.0.0.77 dev eth1']);
  assert.match(output(T, 'ip route get 10.0.0.12'), /^10\.0\.0\.12 dev eth1/);
  play(T, ['sudo ip addr del 10.0.0.11/24 dev eth1']);
  assert.match(output(T, 'ip route get 10.0.0.12'), /via 203\.0\.113\.1/);
  assert.match(said('adresa-a-sit', 'pridat'), /`\/32`.*Kdyby na kartě nebyla ještě ta první/);
  assert.match(said('podani-ruky', 'cely-hovor'), /`listening on eth0`/);
  // Kdo povolí web rovnou s SSH, tomu web po zapnutí firewallu dál odpovídá.
  const W = play(await atStep('odmitnuti-a-ticho', 'zapnout'), ['exit', 'ssh vps-01', 'sudo ufw allow 22,80/tcp', 'sudo ufw enable', 'y', 'exit']);
  assert.match(output(W, 'curl http://203.0.113.11'), /Tady vps-01/);
  assert.match(said('odmitnuti-a-ticho', 'zapnout'), /zvenku neodpoví, dokud nepovolíš i port 80/);
});

test('rada v posledním úkolu netvrdí o hře nic, co neplatí', async () => {
  const S = play((await atTask('stavy-spojeni')).box.S, ['exit', 'ssh vps-02', 'sudo ufw allow 8080/tcp', sed('hra', '127.0.0.1', '203.0.113.12'), restart('hra')]);
  assert.equal(met(S)[0], '+');
  assert.doesNotMatch(S.course.advice ?? '', /hra/i);
});

test('curl na port, kde není web, skončí chybou jako doopravdy a hra nespadne', async () => {
  assert.match(type(start('port-a-program').S, 'curl http://203.0.113.11:22').course.advice, /není web/);
  const { S } = (await atTask('stavy-spojeni')).box;
  assert.equal(output(S, 'curl -sS http://203.0.113.11:22'), 'curl: (1) Received HTTP/0.9 when not allowed\n');
  assert.match(output(S, 'curl -sS http://127.0.0.1:53; curl -sS http://10.0.0.12:5432'), /^curl: \(\d+\)[^]*curl: \(52\) Empty reply from server\n$/);
  play(S, ['exit', 'ssh -N -L 9000:127.0.0.1:8080 vps-01', okno(2)]);
  assert.match(output(S, 'curl http://127.0.0.1:9000'), /Krypta Online/, 'tunel z kurzu SSH funguje i tady');
});

test('server, na který už se nejde přihlásit, vrátí „Začít úkol znovu“ a úkol jde dokončit', async () => {
  for (const [id, ...lines] of [['adresa-a-sit', 'exit', 'ssh vps-02', 'sudo ip addr del 203.0.113.12/24 dev eth0'], ['odmitnuti-a-ticho', 'sudo ufw delete allow 22/tcp', 'exit'], ['cesta-ven', 'sudo ip route del default']]) {
    const { box, player } = await atTask(id);
    play(box.S, lines);
    assert.match(box.S.course.advice, /odnikud nepřihlásíš.*„Začít úkol znovu“/, id);
    course.retryTask(box.S);
    await player.lesson();
    assert.ok(box.S.course.finished, id);
  }
});

test('žádný příkaz, který kurz ukazuje, nesmaže ani nepřepíše soubor, který krok nejmenuje', async () => {
  // Jedna zkouška pro všechny: každý řádek z kroků i z postupů běží na kopii světa a porovnají se všechny soubory na všech strojích.
  const files = (S) => Object.fromEntries(Object.values(S.hosts).flatMap(({ name, fs }) => Object.entries(fs).filter(([path, { t }]) => t === 'f' && !/known_hosts$|^\/var\/log\//.test(path)).map(([path, { c }]) => [`${name}:${path}`, c])));
  for (const { id } of LESSONS) {
    const box = start(id);
    const screen = screenOf(box);
    let before;
    const watch = (act) => (...given) => {
      before = files(box.S);
      act(...given);
      const after = files(box.S);
      return Object.keys(before).filter((path) => before[path] !== after[path]);
    };
    const run = watch(screen.type);
    const save = watch(screen.save);
    await createPlayer({
      ...screen,
      type(line) { assert.deepEqual(run(line), [], `${id}: ${line}`); },
      save(text) { const { path } = box.S.mode; const host = box.S.shell.at(-1).host; assert.ok(save(text).every((one) => one === `${host}:${path}`), `${id}: ${path}`); },
    }).lesson();
    assert.ok(box.S.course.finished);
  }
});

test('poškozená síť v uloženém kurzu hru neshodí a zachytávání přežije uložení', async () => {
  const S = await atStep('podani-ruky', 'tri-pakety');
  course.switchWindow(S, 0);
  assert.deepEqual(course.view(S).windows.map(({ busy }) => busy), ['tcpdump', null]);
  assert.match(course.view(S).step.elsewhere, /patří do okna 2/, 'z okna, které drží tcpdump, krok pošle do druhého');
  course.switchWindow(S, 1);
  const text = course.serialize(S);
  assert.equal(course.serialize(course.restore(text, 1)), text);
  const hurts = [
    (one) => delete one.lan, (one) => { one.lan.past = [{}]; }, (one) => { one.hosts['vps-01'].net.cards.pop(); }, (one) => { one.hosts['vps-01'].net.cards[0].addrs = [{ ip: '1.2.3', len: 24 }]; },
    (one) => { one.hosts['vps-02'].net.routes = [{ to: 'default', dev: 'eth7' }]; }, (one) => { one.hosts['vps-01'].fire.rules = [{ action: 'allow' }]; }, (one) => { delete one.hosts['vps-01'].daemons.stav; }, (one) => { one.hosts['vps-01'].daemons.stav.calls = true; },
    (one) => { one.course.windows.find(Boolean).mode.capture.filter = null; }, (one) => { one.course.windows.find(Boolean).shell[1].wire.to = 7; },
  ];
  for (const hurt of hurts) {
    const one = JSON.parse(text);
    hurt(one);
    const back = course.restore(JSON.stringify(one), 1);
    assert.match(termText(back), /Rozdělaná lekce nejde načíst/, String(hurt));
    assert.equal(course.view(back).lesson.id, 'podani-ruky');
  }
});

test('služba, která spadla při startu, je ve výpisu failed, a zastavená inactive', async () => {
  const S = play((await atTask('port-a-program')).box.S, ['exit', 'ssh vps-02', sed('databaze', '0.0.0.0', '10.0.0.99'), restart('databaze')]);
  assert.match(output(S, 'systemctl status databaze'), /^× databaze\.service[^]*Active: failed \(Result: exit-code\)/);
  assert.equal(output(S, 'systemctl is-active databaze'), 'failed\n');
  type(S, 'sudo systemctl stop hra');
  assert.match(output(S, 'systemctl status hra'), /^○ hra\.service[^]*Active: inactive \(dead\)/);
});

test('překlep ve jménu serveru nepošle hráče jinam a opravené jméno odtud projde', async () => {
  const { S } = (await atTask('cesta-ven')).box;
  const { host } = S.shell.at(-1);
  type(S, 'ssh vps-03');
  assert.match(S.course.advice, /`vps-03` SSH nezná.*`vps-02`/);
  assert.doesNotMatch(S.course.advice, /exit|notebook/);
  type(S, 'ssh vps-02');
  assert.deepEqual([host, S.shell.at(-1).host], ['vps-01', 'vps-02']);
});

test('SSH píše všude adresu, na kterou se opravdu připojilo', async () => {
  const S = await atStep('vnitrni-a-verejne', 'uvnitr');
  assert.match(output(S, 'ssh -v vps-02'), /Connecting to 10\.0\.0\.12 \[10\.0\.0\.12\][^]*Authenticated to 10\.0\.0\.12 \(\[10\.0\.0\.12\]:22\)/);
  assert.match(output(S, 'exit'), /^Connection to 10\.0\.0\.12 closed\.$/m);
  type(S, 'rm .ssh/known_hosts');
  assert.match(output(S, 'ssh vps-02'), /host '10\.0\.0\.12 \(10\.0\.0\.12\)'/);
  const { S: notebook } = start('port-a-program');
  type(notebook, 'ssh vps-02');
  assert.match(output(notebook, 'exit'), /^Connection to 203\.0\.113\.12 closed\.$/m);
});

test('každé spojení jednoho programu má ve ss vlastní číslo souboru', async () => {
  const S = await atStep('stavy-spojeni', 'close-wait');
  play(S, ['exit', 'ssh vps-01']);
  const files = (line) => [...output(S, line).matchAll(/"krypta-server",pid=(\d+),fd=(\d+)/g)].map(([, pid, fd]) => `${pid}:${fd}`);
  const waiting = files('sudo ss -tanp state close-wait');
  const all = files('sudo ss -tanp');
  assert.equal(waiting.length, 3);
  assert.equal(new Set(all).size, all.length);
  assert.ok(waiting.every((one) => all.includes(one)), 'filtr stavů čísla nemění');
});

test('port, který není celé číslo, nástroj odmítne a krok se nepohne', () => {
  const { S } = start('odmitnuti-a-ticho');
  type(S, 'curl http://203.0.113.11:8099');
  const { id } = course.stepOf(S);
  for (const port of ['8.099', '8099.', '0x1fa3', '8099x']) {
    assert.match(output(S, `nc -zv 203.0.113.11 ${port}`), /port number invalid/, port);
    assert.match(output(S, `curl http://203.0.113.11:${port}`), /curl: \(3\)/, port);
    assert.equal(course.stepOf(S).id, id, port);
  }
  type(S, 'nc -zv 203.0.113.11 8099');
  assert.notEqual(course.stepOf(S).id, id);
});

test('cesta jen do sítě notebooku místo výchozí brány hru neshodí a úkol jde dokončit', async () => {
  const only = 'sudo ip route add 198.51.100.0/24 via 203.0.113.1';
  const { S } = (await atTask('co-ping-nedokazuje')).box;
  play(S, ['ssh vps-01', 'sudo ip addr add 10.0.0.11/24 dev eth1', 'ssh vps-02', only]);
  assert.equal(met(S), '-+-');
  play(S, ['exit', 'sudo systemctl start web', 'sudo ip route add 10.0.50.0/24 via 10.0.0.1']);
  assert.equal(met(S), 'hotovo');
  for (const host of ['vps-01', 'vps-02']) {
    const { S: other } = (await atTask('cesta-ven')).box;
    play(other, [...(host === 'vps-01' ? [] : [`ssh ${host}`]), only, 'sudo ip route del default', 'ip route']);
    assert.equal(other.shell.at(-1).host, host);
  }
});

test('cíl hlídače se dvěma porty program odmítne a úkol neskončí', async () => {
  const { S } = (await atTask('podani-ruky')).box;
  play(S, ['ssh vps-02', sed('hlidac', '10.0.0.11:9000', '10.0.0.11:9100:9000'), restart('hlidac')]);
  assert.match(output(S, 'systemctl status hlidac'), /Active: failed[^]*cil musí být adresa:port/);
  assert.notEqual(met(S), 'hotovo');
  assert.match(S.course.advice, /cil musí být adresa:port/);
  play(S, [sed('hlidac', '9100:9000', '9100'), restart('hlidac')]);
  assert.equal(met(S), 'hotovo');
});

test('přihlášení uložené bez jména cíle se načte a lekce pokračuje', async () => {
  const { S } = (await atTask('cesta-ven')).box;
  play(S, ['ssh vps-02', 'sudo ip route replace default via 203.0.113.1']);
  const goals = met(S);
  for (const { wire } of S.shell) if (wire) delete wire.name;
  const back = course.restore(course.serialize(S), 1);
  assert.deepEqual([course.stepOf(back)?.id, back.shell.at(-1).host, met(back)], ['sam', 'vps-02', goals]);
});

test('co simulátor sítě neumí, to řekne a nic nezmění', () => {
  const { S } = start('port-a-program');
  type(S, 'ssh vps-01');
  const world = () => JSON.stringify([S.hosts['vps-01'].net.routes, S.hosts['vps-01'].net.cards, S.hosts['vps-01'].fire]);
  const before = world();
  for (const line of ['ip -6 addr', 'sudo ip link set eth1 down', 'sudo ip route add 10.9.0.0/24 via 10.0.0.1 metric 5', 'sudo ip addr flush dev eth1', 'ping -f 10.0.0.12', 'ping -c 22 10.0.0.12', 'ping -i 0.2 10.0.0.12', 'sudo ufw allow out 80', 'tracepath 10.0.0.12', 'ss -u', 'ss -tan dst 10.0.0.12', 'sudo ufw allow 80:90/tcp', 'sudo tcpdump -n -w x', 'sudo tcpdump -n udp', 'sudo tcpdump -n -i any', 'sudo tcpdump -n', 'nc 10.0.0.12 80', 'sudo ufw limit 22', 'sudo ufw default allow incoming', 'sudo ufw reset', 'traceroute 10.0.0.12', 'ifconfig', 'sudo iptables -L']) assert.match(output(S, line), /^simulátor: /, line);
  assert.equal(world(), before);
});
