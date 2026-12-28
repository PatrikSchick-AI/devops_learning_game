// Co znamenají chyby, na které hráč v kurzu narazí. Hledá se v posledním výpisu a kurz je vysvětlí sám, nikdo se na nic neptá.
// První shoda platí, takže konkrétní hlášky jsou nahoře.
const ERRORS = [
  [/REMOTE HOST IDENTIFICATION HAS CHANGED/, 'Server se prokázal jiným klíčem, než jaký má notebook v known_hosts. Dokud nevíš proč, dál nechoď.'],
  [/simulátor: (.+)/, (match) => `Tohle simulátor neumí a nic se nezměnilo: ${match[1]}. Drž se příkazu v kroku nebo zkus jinou cestu.`],
  [/sed: simulátor umí jen (.+)/, (match) => `Tohle sed v simulátoru neumí a nic se nezměnilo. Umí jen ${match[1]}. Jinak soubor uprav v \`nano\`.`],
  [/Permissions \d+ for '(\S+)\.pub' are too open/, (match) => `Dal jsi tam veřejný soubor. Patří tam soukromý klíč, tedy cesta bez koncovky: \`${match[1]}\`.`],
  [/Permissions \d+ for '(\S+)' are too open/, (match) => `Soukromý klíč může číst i někdo jiný, takže ho \`ssh\` odmítlo použít. Vrať mu práva: \`chmod 600 ${match[1]}\`.`],
  [/Bad configuration option: (\S+)/, (match) => `V nastavení je neznámé slovo \`${match[1]}\`, nejspíš překlep. Hláška říká i soubor a řádek, opravíš ho v editoru \`nano\`.`],
  [/unsupported option "(.*?)"/, (match) => `Hodnotu \`${match[1]}\` tahle volba nezná, zkus \`yes\` nebo \`no\`.`],
  [/Could not open a connection to your authentication agent/, 'V tomhle okně neběží agent, nebo o něm terminál neví. Spustíš ho příkazem `eval "$(ssh-agent -s)"`.'],
  [/The agent has no identities/, 'Agent běží, ale je prázdný. Klíč mu dáš přes `ssh-add` a cestu k němu.'],
  [/Passphrases do not match/, 'Hesla se lišila, ssh-keygen se ptá znovu.'],
  [/Host key verification failed/, 'Klíč serveru jsi nepotvrdil, takže ssh spojení ukončilo a nic neposlalo. Pusť příkaz znovu a porovnej otisk.'],
  [/Permission denied \(publickey\)/, 'Server bere jen klíče a žádným ses neprokázal: buď ho u tohohle uživatele nezná, nebo jsi klíč neodemkl jeho heslem. Co se nabídlo, ukáže `ssh -v`.'],
  [/Permission denied \(publickey,(?:password|keyboard-interactive)/, 'Server nevzal ani klíč, ani heslo. Zkontroluj uživatele, adresu a heslo.'],
  [/Could not resolve hostname (\S+?):/, (match) => `Jméno \`${match[1]}\` nikdo nezná. Není v ~/.ssh/config, nebo je v něm překlep.`],
  [/curl: \(6\) Could not resolve host: (vps-\d+)/, (match) => `Zkratku \`${match[1]}\` z ~/.ssh/config zná jen SSH a programy, které ho používají. Pro \`curl\` napiš adresu.`],
  [/port \d+: Connection timed out/, 'Na téhle adrese nikdo neodpovídá. Nejčastěji je to překlep v adrese.'],
  [/ssh: connect to host .* Connection refused/, 'Stroj odpověděl, ale na tomhle portu SSH neběží. Zkontroluj port, nebo jestli služba ssh na serveru běží.'],
  [/bind \[127\.0\.0\.1\]:\d+: Permission denied/, 'Porty pod 1024 smí na notebooku otevřít jen root. Vyber si vyšší číslo, třeba 8080.'],
  [/Address already in use/, 'Port na tvé straně už něco drží, nejspíš tunel v druhém okně. Zavři ho, nebo vyber jiné číslo.'],
  [/Bad local forwarding specification/, 'Za -L patří tři části oddělené dvojtečkou: můj port, adresa viděná ze serveru a její port.'],
  [/Empty reply from server/, 'Tunel stojí, ale na jeho konci nikdo neodpovídá. Zkontroluj port za druhou dvojtečkou.'],
  [/Job for ssh\.service failed/, 'Služba nové nastavení nevzala, protože je v něm chyba. Kde přesně, řekne `sudo sshd -t`.'],
  [/is not a public key file/, 'V tomhle souboru žádný klíč není. Zkontroluj cestu.'],
  [/All keys were skipped/, 'Tenhle klíč už server má, nic se nepřidalo.'],
  [/Unable to save public key to (\S+): Permission denied/, (match, spare) => `Soukromá polovina je uložená, ale veřejná ne: \`${match[1]}\` už existuje a nesmíš do něj psát. Přejmenuj ho a klíč vyrob znovu: \`mv ${match[1]} ${spare(match[1])}\`.`],
  [/(?:save public key to|unlink|Saving key) "?([^\s"]+)"?(?: failed)?: Is a directory/, (match, spare) => `Na místě souboru \`${match[1]}\` je složka, takže se do něj nedá zapsat. Přejmenuj ji a pusť příkaz znovu: \`mv ${match[1]} ${spare(match[1])}\`.`],
  [/mkstemp: Permission denied/, 'Do složky `~/.ssh` nesmíš zapisovat, takže se soubor nezměnil. Vrať jí práva: `chmod 700 ~/.ssh`.'],
  [/Saving key "(\S+)" failed: Permission denied/, (match) => `Do souboru \`${match[1]}\` nesmíš psát, takže se nezměnil. Vrať mu práva: \`chmod 600 ${match[1]}\`.`],
  [/already exists\./, 'Soubor s tímhle jménem už existuje. Přepsáním bys o původní klíč přišel napořád, radši vyber jiné jméno.'],
  [/(?:^|\s)([^\s:]+): command not found/, (match) => `Příkaz \`${match[1]}\` tu není. Nejspíš překlep, nebo jsi na jiném stroji, než si myslíš. Podívej se na začátek řádku.`],
  [/: (?:Is|Not) a directory/, 'Cesta ukazuje na složku místo souboru, nebo naopak. Zkontroluj ji.'],
  [/No such file or directory/, 'Soubor na téhle cestě není. Zkontroluj překlepy, na kterém stroji jsi a v jaké složce. Co v ní je, vypíše `ls -la`, domů tě vrátí samotné `cd`.'],
  [/Permission denied(?!, please)/, 'Na tohle nemáš jako obyčejný uživatel práva. U souborů v /etc pomůže `sudo` na začátku příkazu.'],
];

/** Vysvětlení poslední chyby, nebo null. `spare` najde k cestě volné jméno vedle, ať rada nic nepřepíše. */
export function explain(output, spare) {
  for (const [pattern, text] of ERRORS) {
    const match = pattern.exec(output);
    if (match) return typeof text === 'function' ? text(match, spare) : text;
  }
  return null;
}
