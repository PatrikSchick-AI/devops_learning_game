// Strom dovedností: 9 větví, 26 témat. Téma se odemkne, až ho hráč ve hře opravdu použije.
// Fakta vycházejí z uvedených zdrojů. Témata bez `unlock` patří do další kapitoly.

export const BRANCHES = [
  { id: 'linux', name: 'Linux', gain: 'Správa serverů' },
  { id: 'network', name: 'Sítě', gain: 'Řízení provozu' },
  { id: 'automation', name: 'Automatizace', gain: 'Hromadná správa' },
  { id: 'release', name: 'Vydávání', gain: 'Nové verze bez bolesti' },
  { id: 'observe', name: 'Pozorovatelnost', gain: 'Odhalování problémů' },
  { id: 'container', name: 'Kontejnery', gain: 'Přenositelné aplikace' },
  { id: 'orchestration', name: 'Orchestrace', gain: 'Služby, které se řídí samy' },
  { id: 'cloud', name: 'Cloud', gain: 'Infrastruktura na zavolání' },
  { id: 'security', name: 'Bezpečnost', gain: 'Ochrana infrastruktury' },
];

const step = (id) => (S) => Boolean(S.steps[id]);
const link = (title, url) => ({ title, url });
const man = (page, section) => link(`man ${page}`, `https://man7.org/linux/man-pages/man${section}/${page}.${section}.html`);

export const SKILLS = [
  {
    id: 'linux', branch: 'linux', name: 'Linux', unlock: step('m1.start'), how: 'Mise 01: spusť hru na serveru.',
    what: 'Systém, na kterém běží většina serverů. Nemá okna, ovládáš ho příkazy. Každý soubor má vlastníka a práva: kdo ho smí číst (r), měnit (w) a spustit (x). O dlouhodobě běžící programy se stará systemd.',
    pitfall: 'chmod 777 není oprava. Dá všechna práva úplně všem. Přidej jen to jedno, které chybí.',
    commands: [['ls -l', 'soubory i s právy'], ['chmod +x soubor', 'přidá právo ke spuštění'], ['systemctl status služba', 'jak se službě daří']],
    sources: [man('chmod', 1), man('systemctl', 1), man('signal', 7)],
  },
  {
    id: 'ssh', branch: 'linux', name: 'SSH', unlock: step('m1.login'), how: 'Mise 01: přihlas se na server.',
    what: 'Šifrované spojení na cizí počítač, po kterém k tobě chodí jeho terminál. Místo hesla se prokazuješ dvojicí klíčů: veřejný leží na serveru, soukromý nikdy neopustí tvůj počítač.',
    pitfall: 'Hlášku o změněném klíči serveru neodklikávej. Buď ho někdo přeinstaloval, nebo se mezi vás někdo vložil.',
    commands: [['ssh uživatel@adresa', 'přihlásí tě'], ["ssh server 'příkaz'", 'jen pustí příkaz a vrátí se'], ['scp server:/cesta .', 'stáhne soubor']],
    sources: [link('RFC 4251: architektura SSH', 'https://www.rfc-editor.org/rfc/rfc4251'), man('ssh', 1), man('ssh_config', 5)],
  },
  {
    id: 'bash', branch: 'linux', name: 'Bash', unlock: step('m4.script'), how: 'Mise 04: napiš skript, který aktualizuje všechny servery.',
    what: 'Shell, který čte tvoje příkazy, a zároveň jazyk, ve kterém z nich poskládáš skript. Každý příkaz po sobě nechá návratový kód: nula je úspěch, cokoliv jiného chyba. Na tom stojí && i ||.',
    pitfall: 'Skript po chybě vesele pokračuje dál. set -euo pipefail ho zastaví, ale ne vždycky: třeba chybu v podmínce nebo před && schválně přejde.',
    commands: [['for i in {01..10}; do …; done', 'zopakuje příkazy desetkrát'], ['příkaz1 && příkaz2', 'druhý jen když první prošel'], ['echo $?', 'návratový kód posledního příkazu']],
    sources: [man('bash', 1)],
  },
  {
    id: 'networking', branch: 'network', name: 'Sítě', unlock: step('m3.second'), how: 'Mise 03: zpřístupni hru na vps-02.',
    what: 'Každý stroj má IP adresu a tabulku cest, podle které posílá pakety dál. Adresy 10.x.x.x, 172.16–31.x.x a 192.168.x.x jsou vnitřní a z internetu na ně nikdo nedosáhne.',
    pitfall: 'Že odpovídá ping, neznamená, že běží aplikace. Ping zkouší jen stroj, ne konkrétní port.',
    commands: [['ip addr', 'adresy stroje'], ['ss -tlnp', 'kdo kde naslouchá'], ['ping adresa', 'žije ten stroj?']],
    sources: [link('RFC 1918: vnitřní adresy', 'https://www.rfc-editor.org/rfc/rfc1918'), man('ss', 8), man('ping', 8)],
  },
  {
    id: 'tcp-ip', branch: 'network', name: 'TCP/IP', unlock: step('m2.verify'), how: 'Mise 02: ověř hru zvenku na jejím portu.',
    what: 'IP doručí paket na správný stroj, TCP z paketů složí spolehlivý proud dat pro správný program. Program se pozná podle portu. Spojení začíná trojím podáním ruky: SYN, SYN-ACK, ACK.',
    pitfall: 'Connection refused a timeout nejsou totéž. První znamená „stroj odpověděl, ale na portu nikdo není“, druhé „neodpověděl nikdo“.',
    commands: [['curl http://adresa:port/', 'zkusí opravdové spojení'], ['ss -tn', 'otevřená spojení']],
    sources: [link('RFC 9293: TCP', 'https://www.rfc-editor.org/rfc/rfc9293'), man('ss', 8)],
  },
  {
    id: 'dns', branch: 'network', name: 'DNS', unlock: step('m3.ttl'), how: 'Mise 03: přesměruj hráče na load balancer.',
    what: 'Překládá jména na adresy. Záznam A ukazuje na IPv4 adresu a má TTL, tedy kolik vteřin si odpověď smí ostatní pamatovat. Díky tomu můžeš vyměnit server a jméno zůstane.',
    pitfall: 'Změna se neprojeví hned všem. Kdo se ptal před minutou, jede podle staré odpovědi, dokud jí nevyprší TTL.',
    commands: [['dig jméno', 'zeptá se a ukáže TTL'], ['dig +short jméno', 'jen adresa'], ['dig @server jméno', 'zeptá se konkrétního serveru']],
    sources: [link('RFC 1034: principy DNS', 'https://www.rfc-editor.org/rfc/rfc1034'), link('RFC 1035: záznamy a TTL', 'https://www.rfc-editor.org/rfc/rfc1035')],
  },
  {
    id: 'load-balancers', branch: 'network', name: 'Load balancery', unlock: step('m3.balancer'), how: 'Mise 03: rozděl hráče mezi dva servery.',
    what: 'Stojí před servery, má jednu adresu a rozděluje provoz. nginx je ve výchozím stavu střídá popořadě. Když server neodpovídá, pošle požadavek jinému.',
    pitfall: 'nginx zdarma si mrtvého serveru všimne, až když mu na něm selže skutečný požadavek. A sám balancer je pořád jeden stroj, který může spadnout.',
    commands: [['nginx -t', 'zkontroluje nastavení'], ['systemctl reload nginx', 'načte ho bez výpadku']],
    sources: [link('nginx: rozdělování zátěže', 'https://nginx.org/en/docs/http/load_balancing.html'), link('nginx: modul upstream', 'https://nginx.org/en/docs/http/ngx_http_upstream_module.html')],
  },
  {
    id: 'manual-processes', branch: 'automation', name: 'Ruční procesy', unlock: step('m4.manual'), how: 'Mise 04: aktualizuj tři servery ručně.',
    what: 'Opakované ruční práci, která roste s počtem serverů a nic trvalého po ní nezbude, se říká toil. Napoprvé je v pořádku, naučíš se při ní postup. Pak si ho sepiš a dej ho počítači.',
    pitfall: 'Skript, který musí někdo ručně pouštět, je pořád ruční práce. Jen rychlejší.',
    commands: [],
    sources: [link('Google SRE: Eliminating Toil', 'https://sre.google/sre-book/eliminating-toil/')],
  },
  {
    id: 'remote-automation', branch: 'automation', name: 'Vzdálená automatizace', unlock: step('m4.inventory'), how: 'Mise 04: oslov všech deset serverů najednou.',
    what: 'Spouštění příkazů na hodně strojích bez sezení u klávesnice, nejčastěji přes SSH s klíčem. Nikdo u toho není, takže se nic nesmí ptát a neznámé klíče serverů musíš vyřešit předem.',
    pitfall: 'StrictHostKeyChecking=no je zlozvyk, přijme i podvržený klíč. Hodnota accept-new vezme jen nové servery a změněný klíč odmítne.',
    commands: [['ssh -o StrictHostKeyChecking=accept-new server', 'přijme jen nový klíč'], ['ansible all -i inventory.ini -m ping', 'zkusí přihlášení všude']],
    sources: [man('ssh_config', 5), link('Ansible: inventář', 'https://docs.ansible.com/ansible/latest/inventory_guide/intro_inventory.html')],
  },
  {
    id: 'yaml', branch: 'automation', name: 'YAML', unlock: step('m4.playbook'), how: 'Mise 04: napiš playbook.',
    what: 'Formát pro nastavení, který se dobře čte. Skládá se z dvojic klíč: hodnota a ze seznamů s pomlčkou. Co do čeho patří, určuje odsazení mezerami.',
    pitfall: 'Tabulátor v odsazení je chyba. A text jako yes, no nebo 0644 dej do uvozovek, jinak si ho nástroj může vyložit po svém.',
    commands: [['ansible-playbook site.yml --syntax-check', 'najde chybu dřív než server']],
    sources: [link('YAML 1.2.2', 'https://yaml.org/spec/1.2.2/'), link('Ansible: zápis v YAML', 'https://docs.ansible.com/ansible/latest/reference_appendices/YAMLSyntax.html')],
  },
  {
    id: 'ansible', branch: 'automation', name: 'Ansible', unlock: step('m4.playbook'), how: 'Mise 04: srovnej playbookem všech deset serverů.',
    what: 'Popíšeš v playbooku, jak má server vypadat, a Ansible se přes SSH připojí a změní jen to, co nesedí. Na servery se nic neinstaluje. Handler restartuje službu jen tam, kde se něco změnilo.',
    pitfall: 'Ne všechno je bezpečné pustit dvakrát. Moduly command a shell nevědí, co příkaz dělá, a hlásí změnu pokaždé.',
    commands: [['ansible-playbook -i inventory.ini site.yml', 'pustí playbook'], ['… --check', 'nanečisto'], ['… --limit vps-03', 'jen jeden server']],
    sources: [link('Ansible: playbooky', 'https://docs.ansible.com/ansible/latest/playbook_guide/playbooks_intro.html'), link('Ansible: handlery', 'https://docs.ansible.com/ansible/latest/playbook_guide/playbooks_handlers.html')],
  },
  {
    id: 'automation', branch: 'automation', name: 'Automatizace', unlock: step('m4.again'), how: 'Mise 04: pusť playbook podruhé a nic nezměň.',
    what: 'Práci dělá stroj a ty řešíš, co má dělat dál. Základ je idempotence: ať to pustíš jednou nebo stokrát, dopadne to stejně. Teprve pak to může běžet v noci bez dozoru.',
    pitfall: 'Automatizace je taky kód. Stárne, rozbíjí se a někdo se o ni musí starat.',
    commands: [],
    sources: [link('Google SRE: Eliminating Toil', 'https://sre.google/sre-book/eliminating-toil/'), link('systemd: časovače', 'https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html')],
  },
  {
    id: 'git', branch: 'release', name: 'Git', unlock: step('m1.clone'), how: 'Mise 01: stáhni hru na server.',
    what: 'Pamatuje si celou historii projektu. Commit je snímek všech sledovaných souborů s popisem, kdo a proč ho udělal. Každý má u sebe kompletní kopii, takže spolu můžou pracovat i bez spojení.',
    pitfall: 'Commit je jen u tebe, dokud ho nepošleš přes push. A git commit -a nepřidá nové soubory, jen ty, které Git už zná.',
    commands: [['git status', 'co se změnilo'], ['git add . && git commit -m "…"', 'uloží snímek'], ['git push / git pull', 'pošle / stáhne']],
    sources: [link('Pro Git: co je Git', 'https://git-scm.com/book/en/v2/Getting-Started-What-is-Git%3F'), link('git commit', 'https://git-scm.com/docs/git-commit')],
  },
  {
    id: 'logs-and-metrics', branch: 'observe', name: 'Logy a metriky', unlock: (S) => Boolean(S.facts.seenDeath), how: 'Mise 02: najdi v logu, proč hra skončila.',
    what: 'Log je deník: co se kdy přesně stalo. Metrika je číslo v čase: kolik, jak rychle, jak moc plno. Metrika ti řekne, že je problém, log ti řekne jaký.',
    pitfall: 'Logy bez otáčení jednou zaplní disk. Postará se o ně logrotate, ale musíš mu o nich říct.',
    commands: [['journalctl -u služba -n 50', 'log služby'], ['tail -n 20 soubor', 'konec logu'], ['df -h', 'místo na disku']],
    sources: [link('OpenTelemetry: signály', 'https://opentelemetry.io/docs/concepts/signals/'), man('logrotate', 8), link('journalctl', 'https://www.freedesktop.org/software/systemd/man/latest/journalctl.html')],
  },

  // ------------------------------------------------------------ další kapitola
  { id: 'ci-cd-pipeline', branch: 'release', name: 'CI/CD pipeline', what: 'Každou změnu kódu automaticky sestaví, otestuje a teprve pak pustí dál.', sources: [link('GitHub Actions', 'https://docs.github.com/en/actions/get-started/continuous-integration')] },
  { id: 'monitoring-tools', branch: 'observe', name: 'Monitoring', what: 'Prometheus sbírá čísla, Grafana je kreslí a Alertmanager tě vzbudí dřív než hráči.', sources: [link('Prometheus', 'https://prometheus.io/docs/introduction/overview/')] },
  { id: 'containers', branch: 'container', name: 'Kontejnery', what: 'Proces oddělený od zbytku systému. Jádro má společné s hostitelem, všechno ostatní vlastní.', sources: [man('namespaces', 7)] },
  { id: 'docker', branch: 'container', name: 'Docker', what: 'Zabalí aplikaci se vším, co potřebuje, takže „u mě to funguje“ platí i jinde.', sources: [link('Docker', 'https://docs.docker.com/get-started/docker-overview/')] },
  { id: 'orchestration', branch: 'orchestration', name: 'Orchestrace', what: 'Řekneš, kolik kopií má běžet, a systém to na skupině strojů drží sám.', sources: [link('Kubernetes: přehled', 'https://kubernetes.io/docs/concepts/overview/')] },
  { id: 'kubernetes', branch: 'orchestration', name: 'Kubernetes', what: 'Nejrozšířenější orchestrátor. Nahradí spadlý kontejner a nasadí novou verzi bez výpadku.', sources: [link('Kubernetes: architektura', 'https://kubernetes.io/docs/concepts/architecture/')] },
  { id: 'helm-charts', branch: 'orchestration', name: 'Helm charts', what: 'Balíčky pro Kubernetes: šablony a hodnoty, které jdou nainstalovat, povýšit i vrátit.', sources: [link('Helm: charts', 'https://helm.sh/docs/topics/charts/')] },
  { id: 'ingress-controllers', branch: 'orchestration', name: 'Ingress controllery', what: 'Vstupní brána do clusteru. Podle jména a cesty pošle návštěvníka ke správné službě.', sources: [link('Kubernetes: Ingress', 'https://kubernetes.io/docs/concepts/services-networking/ingress/')] },
  { id: 'cloud-fundamentals', branch: 'cloud', name: 'Základy cloudu', what: 'Servery, disky a sítě na objednávku po minutách. A účet, který umí překvapit.', sources: [link('AWS: přehled', 'https://docs.aws.amazon.com/whitepapers/latest/aws-overview/six-advantages-of-cloud-computing.html')] },
  { id: 'terraform', branch: 'cloud', name: 'Terraform', what: 'Infrastruktura zapsaná v souborech. Nejdřív ukáže plán, pak ho provede.', sources: [link('Terraform', 'https://developer.hashicorp.com/terraform/intro')] },
  { id: 'iam', branch: 'security', name: 'IAM', what: 'Kdo smí co a na čem. Správná odpověď je skoro vždycky „co nejmíň“.', sources: [link('AWS IAM: doporučení', 'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html')] },
  { id: 'cloud-security', branch: 'security', name: 'Bezpečnost cloudu', what: 'Za hardware ručí poskytovatel, za nastavení ty. A nejčastěji ho otevře do světa právě špatné nastavení.', sources: [link('Sdílená odpovědnost', 'https://aws.amazon.com/compliance/shared-responsibility-model/')] },
];

export const CHAPTER_ONE = SKILLS.filter((skill) => skill.unlock).length;
