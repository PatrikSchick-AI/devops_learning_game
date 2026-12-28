// Co znamenají chyby, na které hráč v kurzu narazí. Hledá se v posledním výpisu a kurz je vysvětlí sám, nikdo se na nic neptá.
// První shoda platí, takže konkrétní hlášky jsou nahoře.
const ERRORS = [
  [/REMOTE HOST IDENTIFICATION HAS CHANGED/, 'Server se prokázal jiným klíčem, než jaký má notebook v known_hosts. Dokud nevíš proč, dál nechoď.'],
  [/simulátor: (.+)/, (match) => `Tohle simulátor neumí a nic se nezměnilo: ${match[1]}. Drž se příkazu v kroku nebo zkus jinou cestu.`],
  [/sed: simulátor umí jen (.+)/, (match) => `Tohle sed v simulátoru neumí a nic se nezměnilo. Umí jen ${match[1]}. Jinak soubor uprav v \`nano\`.`],
  [/UNPROTECTED PRIVATE KEY FILE/, 'Soukromý klíč může číst i někdo jiný, takže ho ssh odmítlo použít. Buď jsi místo něj dal soubor .pub, nebo mu vrať práva: `chmod 600` a cesta ke klíči.'],
  [/Bad configuration option: (\S+)/, (match) => `V nastavení je neznámé slovo \`${match[1]}\`, nejspíš překlep. Hláška říká i soubor a řádek.`],
  [/unsupported option "(.*?)"/, (match) => `Hodnotu \`${match[1]}\` tahle volba nezná, zkus \`yes\` nebo \`no\`.`],
  [/Could not open a connection to your authentication agent/, 'V tomhle okně neběží agent, nebo o něm terminál neví. Spustíš ho příkazem `eval "$(ssh-agent -s)"`.'],
  [/The agent has no identities/, 'Agent běží, ale je prázdný. Klíč mu dáš přes `ssh-add` a cestu k němu.'],
  [/Passphrases do not match/, 'Hesla se lišila, ssh-keygen se ptá znovu.'],
  [/Host key verification failed/, 'Klíč serveru jsi nepotvrdil, takže ssh spojení ukončilo a nic neposlalo. Pusť příkaz znovu a porovnej otisk.'],
  [/Permission denied \(publickey\)/, 'Server bere jen klíče a žádným ses neprokázal: buď ho u tohohle uživatele nezná, nebo jsi klíč neodemkl jeho heslem. Co se nabídlo, ukáže `ssh -v`.'],
  [/Permission denied \(publickey,(?:password|keyboard-interactive)/, 'Server nevzal ani klíč, ani heslo. Zkontroluj uživatele, adresu a heslo.'],
  [/Could not resolve hostname (\S+?):/, (match) => `Jméno \`${match[1]}\` nikdo nezná. Není v ~/.ssh/config, nebo je v něm překlep.`],
  [/port \d+: Connection timed out/, 'Na téhle adrese nikdo neodpovídá. Nejčastěji je to překlep v adrese.'],
  [/ssh: connect to host .* Connection refused/, 'Stroj odpověděl, ale na tomhle portu SSH neběží. Zkontroluj port, nebo jestli služba ssh na serveru běží.'],
  [/Address already in use/, 'Port na tvé straně už něco drží, nejspíš tunel v druhém okně. Zavři ho, nebo vyber jiné číslo.'],
  [/Bad local forwarding specification/, 'Za -L patří tři části oddělené dvojtečkou: můj port, adresa viděná ze serveru a její port.'],
  [/Empty reply from server/, 'Tunel stojí, ale na jeho konci nikdo neodpovídá. Zkontroluj port za druhou dvojtečkou.'],
  [/Job for ssh\.service failed/, 'Služba nové nastavení nevzala, protože je v něm chyba. Kde přesně, řekne `sudo sshd -t`.'],
  [/is not a public key file/, 'V tomhle souboru žádný klíč není. Zkontroluj cestu.'],
  [/All keys were skipped/, 'Tenhle klíč už server má, nic se nepřidalo.'],
  [/already exists\./, 'Soubor s tímhle jménem už existuje. Přepsáním bys o původní klíč přišel napořád, radši vyber jiné jméno.'],
  [/(?:^|\s)([^\s:]+): command not found/, (match) => `Příkaz \`${match[1]}\` tu není. Nejspíš překlep, nebo jsi na jiném stroji, než si myslíš. Podívej se na začátek řádku.`],
  [/: (?:Is|Not) a directory/, 'Cesta ukazuje na složku místo souboru, nebo naopak. Zkontroluj ji.'],
  [/No such file or directory/, 'Soubor na téhle cestě není. Zkontroluj překlepy a na kterém stroji jsi. Co ve složce je, vypíše `ls -la`.'],
  [/Permission denied(?!, please)/, 'Na tohle nemáš jako obyčejný uživatel práva. U souborů v /etc pomůže `sudo` na začátku příkazu.'],
];

/** Spletené heslo pozná hra sama, z výpisu by se nepoznalo, jestli se hráč napodruhé trefil. */
const MISSED = {
  key: 'Heslo ke klíči nesedělo. Při psaní se neukazuje, tak ho zkus napsat znovu a pomalu.',
  account: 'Heslo účtu nesedělo. Terminál ho při psaní neukazuje, ani hvězdičky, takže ho prostě napiš znovu. Po třech špatných pokusech to `ssh` vzdá a skončí.',
};

/** Vysvětlení poslední chyby, nebo null. */
export function explain(S, output) {
  if (S.course.missed) return MISSED[S.course.missed];
  for (const [pattern, text] of ERRORS) {
    const match = pattern.exec(output);
    if (match) return typeof text === 'function' ? text(match) : text;
  }
  return null;
}
