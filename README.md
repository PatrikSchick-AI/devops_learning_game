# PRODUCTION

Česká hra, ve které se naučíš základy DevOps tím, že provozuješ vlastní online RPG. Čím víc umíš, tím míň toho děláš ručně. Cíl je jít spát a ráno zjistit, že tě nikdo nepotřeboval.

Všechno děláš v terminálu. Příkazy vypadají a odpovídají jako opravdové, servery za nimi jsou simulované v prohlížeči. Nic nejde rozbít a nic neodchází na internet.

## Spuštění

Potřebuješ [Node.js](https://nodejs.org) 20 nebo novější.

```
git clone https://github.com/PatrikSchick-AI/devops_learning_game.git
cd devops_learning_game
npm start
```

Hra pak běží na <http://127.0.0.1:4173>. Obsazený port změníš přes `PORT=4200 npm start`. Hra nemá žádné závislosti, `npm install` potřebují jen testy v prohlížeči.

Postup se ukládá do prohlížeče. Tlačítko „Znovu“ vrátí misi na začátek, nebo smaže celou hru.

Celá hra jde dohrát jen psaním. Čtyři příkazy patří ke hře, ve skutečném Linuxu je nehledej:

| Příkaz | Co udělá |
|---|---|
| `start` | zahájí misi |
| `dalsi` | po dokončené misi otevře další |
| `vyber`, `vyber 4` | ukáže možnosti, nebo jednu vybere |
| `spat` | odehraje noc bez tebe |

Všechny ostatní vypíše `help`.

## Kurz krok za krokem

Záložka „Kurz“ nabídne témata a každé učí do hloubky: vlevo terminál, vpravo výklad. Každý krok řekne, co a proč, ukáže příkaz s rozpisem částí, po splnění vysvětlí výpis a odkáže na přesné místo v dokumentaci. Na konci lekce je úkol bez příkazů, postup se dá ukázat.

Linux má sedm lekcí: kde jsem a co tu je, čtení a hledání, práce se soubory, práva, uživatelé a sudo, procesy a signály, služby v systemd. SSH má devět lekcí: první přihlášení, vlastní klíče, klíč na serveru, víc klíčů, ssh-agent, změněný klíč serveru, zabezpečení, kopírování a tunely, ztracený notebook. DNS jich má šest: jméno a adresa, kdo odpovídá, druhy záznamů, TTL a cache, stěhování bez výpadku a co dělat, když jméno nefunguje. Kurz má vlastní servery a vlastní uložený postup, takže rozehrané mise nechá být. Klíče i jména jsou vymyšlené, na skutečný `~/.ssh` hra nesahá a žádný dotaz do DNS neposílá.

Git má sedm lekcí: první repozitář, co se změnilo, vracení, větve, konflikt, vzdálený repozitář a pull request. Server, kolega Kuba i pull requesty jsou vymyšlené, hra nic nikam neposílá a skutečné repozitáře na disku nevidí.

Load balancery mají pět lekcí: jedny dveře pro všechny, skupina serverů, když server spadne, údržba bez výpadku a skutečná adresa hráče. Balancer je vlastní simulace nginx 1.24: střídá, váží a vyřazuje servery stejně jako skutečný a jeho výpisy jsou s ním porovnané v testu.

Sítě mají čtyři lekce: adresa a síť, vnitřní a veřejné adresy, cesta ven a co ping nedokazuje. TCP/IP taky čtyři: port a program, podání ruky v `tcpdump`, odmítnutí proti tichu s firewallem a stavy spojení. Obě témata sdílejí jednu simulovanou síť s domácím routerem a dvěma servery. Skutečné sítě ani firewallu počítače se hra nedotkne a žádný paket neposílá.

## Co je hotové

První kapitola, zhruba půl hodiny hraní:

| Mise | Co se naučíš |
|---|---|
| 01 U mě to funguje | SSH, Linux, Git |
| 02 Kde je sakra můj server? | signály, logy, služby v systemd |
| 03 Gratuluju, jsi slavnej | TCP/IP, load balancer, DNS a TTL |
| 04 Automatizace jsem já | ruční nasazení, Bash, inventář, YAML, Ansible |
| Boss Disk Eater | plný disk, smazané otevřené soubory, logrotate |

Každá mise má tři hvězdy: Funguje, Spolehlivé a Samo. Hra je počítá ze stavu serverů, ne z toho, které příkazy jsi napsal. Tlačítko „Jdu spát“ odsimuluje osm hodin provozu včetně poruch.

Strom dovedností ukazuje všech 26 témat. Prvních 14 se odemyká hraním, zbylých 12 (kontejnery, Docker, orchestrace, Kubernetes, Helm, ingress, CI/CD, monitoring, cloud, Terraform, IAM a bezpečnost cloudu) přijde v dalších kapitolách.

## Jak je to postavené

Statická stránka bez sestavování: HTML, CSS a moduly JavaScriptu.

| Složka | Obsah |
|---|---|
| `src/engine` | simulace: Bash, souborový systém, systemd, nginx, DNS, Git, Ansible, noc. Na stránce nezávisí. |
| `src/content` | mise, kroky, nápovědy a témata stromu |
| `src/ui` | terminál, editor, mapa provozu a ostatní obrazovky |
| `scripts/server.mjs` | malý server, který hru vydá jen na tomhle počítači |
| `test`, `e2e` | testy simulace a průchod hrou v prohlížeči |

Každé téma kurzu má vlastní soubor, třeba `src/content/course-dns.js`, a jeden řádek v `src/content/courses.js`. V souboru jsou lekce, zdroje, vlastní příkazy, služby a vysvětlení chyb, a taky kontrola uloženého světa, když si k němu téma něco přidá. Lekce je svět, kroky s podmínkou `check`, závěrečný úkol a postup k němu. Co příkaz vypsal, hlásí simulátor přes `noteSeen` a podmínka z toho uvidí jen řádky, které hráči opravdu došly na obrazovku. Hráč v `test/kurz-hrac.mjs` je projde jen podle textu na obrazovce, stejný v simulaci, na webu i ve 3D.

Nový krok mise je objekt v `src/content/missions.js`: `check` pozná hotový stav, `hints` jsou čtyři nápovědy a `solution` vrací příkazy pátého stupně. Testy samy ověří, že řešení krok opravdu splní a že ho nesplní příkaz, který nic nezměnil.

Simulátor umí jen to, co hra potřebuje. Když narazíš na příkaz nebo volbu, kterou nezná, řekne to.

## LOCALHOST: hra v bytě

PRODUCTION má kolem sebe život. Bydlíš v podkrovní garsonce v Plzni, jíš, spíš, bereš zakázky a servery spravuješ na počítači u okna. Co necháš na serveru špatně, to tě v noci vzbudí. Zatím je hotový první večer, noc a pár dalších dní s Karlem a jeho rezervacemi.

Potřebuješ Linux, [Godot 4.8](https://godotengine.org), Node.js 20, program `flock` (balíček util-linux, v běžných distribucích už je) a složku `godot/podklady` (viz níž).

```
./spustit.sh          # celá obrazovka
./spustit.sh --okno
```

| Ovládání | Co udělá |
|---|---|
| levé tlačítko | dojde na místo nebo použije věc |
| WASD, šipky | chůze |
| E | promluví, otevře dveře nebo ukáže, co se dá dělat |
| pravé tlačítko, kolečko, Home | otáčení, přiblížení, výchozí pohled |
| 1 až 8 | počítač, telefon, zprávy, úkoly, dovednosti, inventář, finance, vztahy |
| mezerník | další věta, jinak pauza |
| F1, H, F11 | nápověda, skrytí rozhraní, celá obrazovka |
| Esc | zavře okno, vstane od počítače, jinak pauza s ukončením a novou hrou |

Hra se ukládá sama do `~/.local/share/godot/app_userdata/LOCALHOST`: `zivot.json` je byt, `production.json` servery, `production-kurz.json` kurz. Prázdné soubory `.zamek` vedle nich hlídají, aby si dvě spuštěné hry nepřepsaly postup.

| Složka | Obsah |
|---|---|
| `godot/hlavni.gd`, `godot/rezie.gd` | skládání scény, světlo podle hodiny, ukládání; průběh hry |
| `godot/hra` | pravidla: čas, potřeby, zakázky, rozhovory a noc, bez grafiky |
| `godot/pohyb`, `godot/postavy` | chůze po bytě a postavy s pohyby |
| `godot/hud`, `godot/pocitac` | rozhraní a obrazovka počítače |
| `godot/svet`, `godot/mesto`, `godot/zivot` | povrchy a světlo bytu, město za oknem, kamera, pára a prach |
| `most`, `godot/most` | spojení se simulací v `src/engine`, která běží vedle v Node |
| `smer/scena.json`, `smer/blender` | rozmístění věcí a skripty, které z něj postaví byt, postavy a světlo |

Modely, textury a spočítané světlo (`godot/podklady`) v Gitu nejsou, mají stovky megabajtů. Vyrobí je Blender 5.2 s doplňkem MPFB (zkoušeno s 2.0.18), pečení světla trvá na RX 9070 desítky minut. Stažené podklady patří do `.dilna` (jinou složku nastavíš v `SMER_DATA`):

- `ph/models`, `ph/textures`: Poly Haven
- `mh`: balíčky doplňků MakeHuman
- `m2m`: pohyby Mesh2Motion
- `gen`: obrazovka, hřbety knih, koberec, štítky, deka a sešit; vyfotí je z `smer/blender/tisk.html` Chromium z testů (viz níže):

```
C=$(node -p "require('@playwright/test').chromium.executablePath()"); mkdir -p .dilna/gen
for b in monitor:1920,1080 spines:2560,1024 rug:1536,1024 labels:2048,2048 kostka:512,512 sesit:1024,724; do
  "$C" --headless --user-data-dir=.dilna/prohlizec --hide-scrollbars --default-background-color=00000000 --virtual-time-budget=10000 \
    --window-size=${b#*:} --screenshot=.dilna/gen/${b%:*}.png "file://$PWD/smer/blender/tisk.html#${b%:*}"
done
```

Když Blender hlásí, že jeho `config.ocio` je verze 2.5 a knihovna ji neumí (Nobara 44), chybí v něm převod barev AgX a stavba spadne. Pomůže kopie nastavení se starším číslem verze:

```
cp -r /usr/share/blender/5.2/datafiles/colormanagement .dilna/ocio
sed -i 's/^ocio_profile_version: 2.5/ocio_profile_version: 2.4/' .dilna/ocio/config.ocio; export OCIO=$PWD/.dilna/ocio/config.ocio
```

Pak v kořeni repozitáře jedno po druhém:

```
blender -b -P smer/blender/scene.py -- .dilna/blend/byt.blend                          # scéna
blender -b .dilna/blend/byt.blend -P smer/blender/bake.py -- 192 4096                  # světlo do atlasů a objemu (.dilna/svetlo)
blender -b .dilna/blend/byt-lm.blend -P smer/blender/opotrebeni.py -- 48               # kde je byt ušpiněný, zaprášený a odřený (.dilna/opotrebeni)
blender -b .dilna/blend/byt-lm.blend -P smer/blender/export.py -- godot/podklady       # byt pro Godot
blender -b -P smer/blender/ziva.py -- godot/podklady/postavy                           # postavy s pohyby
godot --headless --path godot --import
godot --headless --path godot -s res://nastroje/prekazky.gd                            # kudy se dá chodit
```

### Opotřebení povrchů

`opotrebeni.py` nic nestahuje, vše spočítá ze scény asi za deset minut. Pro atlasy světla a, b, c (a malý atlas d pro dveře) změří kouty, hrany a vodorovné plochy, přidá místa, kde se vaří, šlape a sahá, a uloží je do masek `opotrebeni_*.png`: R špína, G odřené hrany, B prach, A ohmat. K nim vyrobí `kresba.png`, opakovatelné skvrny, zrno, otisky a škrábance. Rozložení masek je stejné jako u světla, takže se kvůli nim světlo znovu nepeče. Když se změní scéna, spusť po `bake.py` i tohle; samotnou jednu masku přepočítá třeba `-- 48 c`, kresbu `-- 48 kresba`.

Kolik toho který povrch snese, je v `godot/svet/opotrebeni.gd`, jak to vypadá, v `godot/svet/opotrebeni.gdshaderinc`. Vypíná se to globálním parametrem shaderů `opotrebeni` v `godot/project.godot`: `Vector2(0, 0)` je byt jako nový, první číslo řídí špínu, prach a odření, druhé nerovný lesk.

Snímky ze stejných kamer večer i ve dne, třeba na srovnání před změnou a po ní:

```
XDG_DATA_HOME=$(mktemp -d) gamescope --backend headless -W 2560 -H 1440 -- godot --fixed-fps 60 --path godot --resolution 2560x1440 -s res://nastroje/zabery.gd -- /tmp/zabery 1,1
```

Scénu jde vyfotit i bez hry: `blender -b .dilna/blend/byt.blend -P smer/blender/shot.py -- nahled.png`.

## Testy

```
npm test                          # simulace a obsah
npm install
npx playwright install chromium
npm run e2e                       # celá hra v prohlížeči

godot/nastroje/vsechny.sh                   # všechny zkoušky bytu, asi čtvrt hodiny
godot/nastroje/zkus.sh nastroje/zkouska_hry # jen první večer a noc skutečnými kliky
```

Zkoušky v bytě běží mimo obrazovku přes [gamescope](https://github.com/ValveSoftware/gamescope) a s vlastním uloženým postupem.

## Cizí části

- Písma Anton, IBM Plex Sans a JetBrains Mono, licence SIL OFL 1.1 (`public/fonts`)
- Modely a textury bytu: [Poly Haven](https://polyhaven.com), licence CC0
- Postavy: [MakeHuman a MPFB](https://static.makehumancommunity.org), základní síť a doplňky CC0; pohyby [Mesh2Motion](https://mesh2motion.org), CC0
- Ikony [Lucide](https://lucide.dev), licence ISC (`godot/ikony`); písmo Caveat, licence SIL OFL 1.1 (`godot/pisma`)
- [Godot Engine](https://godotengine.org), licence MIT
- [js-yaml](https://github.com/nodeca/js-yaml), licence MIT (`vendor`)

Ansible, Git, nginx, Ubuntu a další názvy patří svým vlastníkům. Hra je jen napodobuje pro výuku.
