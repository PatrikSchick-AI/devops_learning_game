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

Nový krok mise je objekt v `src/content/missions.js`: `check` pozná hotový stav, `hints` jsou čtyři nápovědy a `solution` vrací příkazy pátého stupně. Testy samy ověří, že řešení krok opravdu splní a že ho nesplní příkaz, který nic nezměnil.

Simulátor umí jen to, co hra potřebuje. Když narazíš na příkaz nebo volbu, kterou nezná, řekne to.

## Testy

```
npm test                          # simulace a obsah
npm install
npx playwright install chromium
npm run e2e                       # celá hra v prohlížeči
```

## Cizí části

- Písma Anton, IBM Plex Sans a JetBrains Mono, licence SIL OFL 1.1 (`public/fonts`)
- [js-yaml](https://github.com/nodeca/js-yaml), licence MIT (`vendor`)

Ansible, Git, nginx, Ubuntu a další názvy patří svým vlastníkům. Hra je jen napodobuje pro výuku.
