extends RefCounted
## Obsah první hratelné části jako data: činnosti v bytě, rozhovory s Karlem, zakázky a následky.
## Pravidla, která data čtou, jsou v hra.gd.

## Činnosti podle místa. `zmeny` platí po dokončení, `texty` se při opakování střídají.
const AKCE := {
	"pizza": {"misto": "lednice", "nazev": "Dát si Karlovu pizzu", "minut": 12, "pohyb": "ji", "bere": "pizza", "zmeny": {"hlad": 30, "nalada": 5}, "texty": [
		"Ještě teplá. Karel dal dvakrát sýr. Chlap.",
		"Studená pizza je taky pizza.",
		"Poslední kousky. Krabici necháš na lince jako správnej dospělej."]},
	"jidlo": {"misto": "lednice", "nazev": "Sníst něco z lednice", "minut": 10, "pohyb": "ji", "bere": "zasoby", "zmeny": {"hlad": 22, "nalada": 1}, "texty": [
		"Rohlík, sýr a tři minuty zírání do lednice.",
		"Vestoje u lednice se to prej nepočítá jako večeře. Sytí to stejně."]},
	"zbytky": {"misto": "lednice", "nazev": "Vyškrábat, co zbylo", "minut": 6, "pohyb": "ji", "zmeny": {"hlad": 9, "nalada": -3}, "texty": [
		"Kečup na suchým rohlíku. Říkej tomu bruschetta.",
		"Jogurt, co se stěhoval s tebou. Přežil. Ty taky."]},
	"nakup": {"misto": "lednice", "nazev": "Objednat nákup", "minut": 4, "pohyb": "telefon", "cena": 390, "texty": [
		"Objednáno. Kurýr píše, že je do tří čtvrtě hodiny u tebe."]},
	"varit": {"misto": "sporak", "nazev": "Uvařit něco pořádnýho", "minut": 35, "pohyb": "bere", "bere": "zasoby", "zmeny": {"hlad": 45, "nalada": 8, "stres": -4}, "texty": [
		"Těstoviny s něčím. Linka vypadá jako po incidentu, ale chutná to.",
		"Uvařil jsi, snědl jsi a nádobí jsi přesunul do budoucnosti."]},
	"kafe": {"misto": "sporak", "nazev": "Uvařit kafe", "minut": 8, "pohyb": "bere", "bere": "kafe", "zmeny": {"stres": 2, "nalada": 2}, "texty": [
		"Kafe. Svět má zase ostrý hrany.",
		"Další kafe. Levý oko cuká, pravý pracuje.",
		"Tohle kafe už nebudí, jen vyčítá."]},
	"spat": {"misto": "postel", "nazev": "Jít spát", "minut": 0, "pohyb": "lehni", "otevri": "noc"},
	"zdrimnout": {"misto": "postel", "nazev": "Zdřímnout si", "minut": 90, "pohyb": "lezi", "texty": [
		"Jen na chvilku… a je o hodinu a půl víc."]},
	"odpocinek": {"misto": "gauc", "nazev": "Rozvalit se na gauči", "minut": 40, "pohyb": "sedi", "zmeny": {"energie": 4, "stres": -9, "nalada": 3}, "texty": [
		"Čtyřicet minut civění do stropu. Strop vyhrál.",
		"Gauč už má důlek přesně na tebe. To není lichotka."]},
	"okno": {"misto": "okno", "nazev": "Kouknout z okna", "minut": 8, "pohyb": "stoji", "zmeny": {"nalada": 5, "stres": -4}, "texty": [
		"Plzeň mokne a zrovna po tobě nic nechce.",
		"Naproti někdo věší prádlo. V dešti. Nejsi jedinej s divnejma rozhodnutíma.",
		"Holub na římse kouká na tebe, ty na něj. Remíza."]},
	"lampy": {"misto": "lampicka", "minut": 0, "pohyb": "bere"},
	"terminal": {"misto": "pocitac", "nazev": "Otevřít terminál", "minut": 0, "pohyb": "pise", "otevri": "terminal"},
	"prace": {"misto": "pocitac", "minut": 90, "pohyb": "pise", "zmeny": {"energie": -9, "stres": 4, "nalada": -2}},
	"otevrit": {"misto": "dvere", "nazev": "Otevřít dveře", "minut": 0, "pohyb": "bere", "otevri": "rozhovor"},
	"promluvit": {"misto": "karel", "nazev": "Promluvit s Karlem", "minut": 0, "pohyb": "mluvi", "otevri": "rozhovor"},
}

## Kolik energie dá první, druhé a každé další kafe mezi dvěma spánky.
const KAFE_ENERGIE: Array[int] = [14, 8, 3]

## Každá položka `kroky` je jedno sezení u počítače.
const ZAKAZKY := {
	"karel": {"nazev": "Rezervace pro Karla", "kroky": ["Vymyslet to na papíře", "Kalendář s volnejma termínama", "Objednávka pro zákazníky", "Vyzkoušet a pustit ven"]},
	"synovec": {"nazev": "Úklid po synovci", "kroky": ["Zjistit, co ten kluk provedl", "Rozházet lidi na správný časy"]},
	"kvetiny": {"nazev": "E-mail pro květinářství", "kroky": ["Rozchodit jim poštu"]},
}

const _VOLBY_PRVNI := [
	{"id": "penize", "text": "Šlo. Tři tisíce, půlku teď.", "napoveda": "Záloha 1 500 Kč, termín zítra v 19:00", "uzel": "penize"},
	{"id": "pizza", "text": "Za tu pizzu to máš. Jen na mě nespěchej.", "napoveda": "Na účet nic, ale Karel má spoustu známejch", "uzel": "pizza"},
	{"id": "odmitnout", "text": "Karle, dneska fakt ne.", "napoveda": "Klid. Zatím.", "uzel": "odmitnout"},
]
const _UZLY_PRVNI := {
	"penize": {"nasledek": "vzato_za_penize", "vety": [
		["Karel", "Tři tácy? Za pár okýnek? No jo, vole, ten sešit fakt smrdí pivem. Tady máš patnáct stovek."],
		["Karel", "Ale zejtra v sedm večer to musí jet, pozejtří mám plno. Pizzu ti tu nechám, ať nepadneš."]]},
	"pizza": {"nasledek": "vzato_za_pizzu", "vety": [
		["Karel", "Vážně? Zadarmo? Ty jseš zlato. Tak já o tobě aspoň řeknu chlapům v krámě."],
		["Karel", "Pizza je celá tvoje. Já si cestou dám párek, stejně jsem ho měl v plánu."]]},
	"odmitnout": {"nasledek": "odmitnuto", "vety": [
		["Karel", "V klidu, chápu. Synovec říkal, že to do rána spíchne. Je mu čtrnáct, ale prej na to má apku."],
		["Karel", "Pizzu si nech. A kdyby něco, víš, kde mám krám."]]},
}

## Rozhovor je strom uzlů. Uzel má věty [kdo, co], po poslední se nabídnou volby, nebo rozhovor skončí.
## `nasledek` se provede při vstupu do uzlu, `nechal` tehdy, když hráč Karla nechá stát.
const ROZHOVORY := {
	"karel_prvni": {"start": "uvod", "nechal": "karel_prijde_zitra", "pizza": true, "uzly": {
		"uvod": {"volby": _VOLBY_PRVNI, "vety": [
			["Karel", "Hele, mám pizzu. A takovou malou prosbu…"],
			["Karel", "Rezervace píšu do sešitu a ten sešit mi včera někdo polil. Nešlo by to nějak do počítače?"]]},
		"penize": _UZLY_PRVNI.penize, "pizza": _UZLY_PRVNI.pizza, "odmitnout": _UZLY_PRVNI.odmitnout}},
	"karel_podruhe": {"start": "uvod", "nechal": "odmitnuto", "pizza": true, "uzly": {
		"uvod": {"volby": _VOLBY_PRVNI, "vety": [
			["Karel", "Včera jsi na mě koukal jak na chybovou hlášku, tak to zkouším znova. I s novou pizzou."],
			["Karel", "Rezervace píšu do sešitu a ten sešit mi někdo polil. Nešlo by to nějak do počítače?"]]},
		"penize": _UZLY_PRVNI.penize, "pizza": _UZLY_PRVNI.pizza, "odmitnout": _UZLY_PRVNI.odmitnout}},
	"karel_termin": {"start": "uvod", "nechal": "termin_nikdo_neotevrel", "uzly": {
		"uvod": {"vety": [
			["Karel", "Je sedm. Koukám do mobilu a tam nic. Koukám na tebe a tam taky nic."]],
			"volby": [
				{"id": "odklad", "text": "Dej mi ještě den.", "napoveda": "Doplatek klesne o 500 Kč, termín zítra v 19:00", "uzel": "odklad"},
				{"id": "vratit", "text": "Nedávám to. Vezmi si zálohu zpátky.", "napoveda": "Zakázka končí, 1 500 Kč jde pryč", "uzel": "vratit"}]},
		"odklad": {"nasledek": "termin_odklad", "vety": [
			["Karel", "Den. Ale pětikilo si strhnu, utratil jsem ho za novej sešit."]]},
		"vratit": {"nasledek": "termin_vraceno", "vety": [
			["Karel", "Aspoň to říkáš na rovinu. Tak zpátky k propisce."]]}}},
	"karel_synovec": {"start": "uvod", "nechal": "synovec_nechat", "uzly": {
		"uvod": {"vety": [
			["Karel", "Tak synovec to spíchnul. V devět mi stálo před krámem jedenáct lidí a všichni měli stejnej termín."],
			["Karel", "On už to opravovat nebude, má písemku ze zeměpisu. Prosím tě… dva tácy, když mi to spravíš do zejtřka."]],
			"volby": [
				{"id": "spravit", "text": "Ukaž to. Za dva to spravím.", "napoveda": "2 000 Kč po dodání, termín zítra v 19:00", "uzel": "spravit"},
				{"id": "nechat", "text": "To je mezi tebou a zeměpisem.", "napoveda": "Klid, ale Karel si to zapamatuje", "uzel": "nechat"}]},
		"spravit": {"nasledek": "synovec_spravit", "vety": [
			["Karel", "Díky. Heslo je „heslo“. Neptej se."]]},
		"nechat": {"nasledek": "synovec_nechat", "vety": [
			["Karel", "Jasně. Tak já jdu těm jedenácti lidem uvařit kafe."]]}}},
}

## Co se stane po volbě, v určený čas nebo po termínu. Klíče čte Hra._nasledek().
## Naplánované věci v `plan` mají den počítaný od teď a hodinu, nebo `za_minut`; `kdyz` je zakázka, která musí ještě běžet.
const NASLEDKY := {
	# První návštěva.
	"karel_prijde_zitra": {"vztah": -3, "plan": [{"dni": 1, "hodina": 10.0, "co": "karel_podruhe"}], "zapis": "Přišel s pizzou a prosbou. Nechal jsi ho stát ve dveřích.",
		"zprava": {"od": "Karel", "text": "Vidím, že máš něco rozdělanýho. Pizzu jsem ti nechal, stavím se zejtra dopoledne."}},
	"karel_podruhe": {"navsteva": {"rozhovor": "karel_podruhe", "ceka": 90}, "text": "Někdo klepe. Podle zvuku krabicí od pizzy."},
	"vzato_za_penize": {"volba": "penize", "penize": 1500, "za": "Karel, záloha za rezervace", "stres": 10, "zapis": "Vzal sis jeho rezervace za 3 000 Kč.",
		"zakazka": {"id": "karel", "dni": 1, "odmena": 1500, "zaloha": 1500, "hotovo": "karel_dodano", "po_terminu": "karel_po_terminu"},
		"plan": [{"za_minut": 25, "co": "karel_objednavka"}, {"dni": 1, "hodina": 9.0, "co": "karel_popichne", "kdyz": "karel"}]},
	"vzato_za_pizzu": {"volba": "pizza", "nalada": 6, "vztah": 15, "zapis": "Slíbil jsi mu rezervace za pizzu.",
		"zakazka": {"id": "karel", "dni": 3, "odmena": 0, "zaloha": 0, "hotovo": "karel_dodano_pizza", "po_terminu": "karel_po_terminu_pizza"},
		"plan": [{"za_minut": 25, "co": "karel_dekuje"}, {"dni": 1, "hodina": 11.0, "co": "karel_doporucil"}]},
	"odmitnuto": {"volba": "odmitnout", "stres": -8, "vztah": -5, "zapis": "Odmítl jsi mu rezervace. Vzal to synovec.",
		"plan": [{"dni": 1, "hodina": 9.5, "co": "synovec_hotovo"}, {"dni": 1, "hodina": 17.0, "co": "karel_synovec"}]},
	# Za peníze.
	"karel_objednavka": {"posta": {"od": "Karel", "predmet": "Objednávka, jak se patří", "text": "Rezervační systém do holičství. Cena 3 000 Kč, půlka zaplacená, půlka až to pojede. Termín zítra v 19:00. Víc jsem toho z internetu nezkopíroval. K."}},
	"karel_popichne": {"stres": 3, "zprava": {"od": "Karel", "text": "Dobrý ráno! Netlačím. Jen říkám, že v sedm večer to buď pojede, nebo pojedu já k tobě."}},
	"karel_dodano": {"nalada": 10, "stres": -14, "reputace": 3, "vztah": 15, "zapis": "Dodal jsi mu rezervace. Prej jedou.",
		"zprava": {"od": "Karel", "text": "JEDE TO! Franta se objednal sám. Franta! Doplatek máš na účtu."}},
	"karel_po_terminu": {"stres": 8, "odklad": "karel_nestihnuto", "navsteva": {"rozhovor": "karel_termin", "ceka": 60}, "text": "Je sedm večer a někdo klepe. Víš moc dobře kdo."},
	"termin_odklad": {"sleva": 500, "vztah": -8, "stres": 5, "reputace": -1, "zapis": "Nestihl jsi termín. Dal ti den navíc a strhl si pětikilo."},
	"termin_vraceno": {"vratka": 1500, "za": "Karel, vrácená záloha", "vztah": -5, "stres": -12, "reputace": -2, "zruseno": "Vrátil jsi zálohu", "zapis": "Nestihl jsi termín a vrátil mu zálohu."},
	"termin_nikdo_neotevrel": {"sleva": 500, "vztah": -12, "reputace": -2, "zapis": "Přišel si pro hotovou práci a nikdo neotevřel.",
		"zprava": {"od": "Karel", "text": "Klepal jsem. Vím, že jsi doma, slyšel jsem větrák. Máš čas do zejtřka do sedmi a pětikilo si strhávám."}},
	"karel_nestihnuto": {"vztah": -25, "reputace": -4, "nalada": -10, "stres": -5, "zruseno": "Nestihnuto ani napodruhý", "zapis": "Nedodal jsi ani podruhý. Zálohu bere jako odstupný.",
		"zprava": {"od": "Karel", "text": "Dal jsem to synovci. Zálohu si nech jako odstupný a příště mi radši rovnou řekni ne."}},
	# Za pizzu.
	"karel_dekuje": {"zprava": {"od": "Karel", "text": "Ještě jednou dík. Fakt nespěchám, tři dny to nějak uškrábu propiskou."}},
	"karel_doporucil": {"reputace": 2, "nalada": 4, "zapis": "Vykládá o tobě v krámě každýmu, kdo sedí v křesle.",
		"zprava": {"od": "Karel", "text": "Říkal jsem o tobě v krámě. Teď si tři lidi myslí, že umíš opravit i tiskárnu. Promiň."}},
	"karel_dodano_pizza": {"nalada": 14, "stres": -8, "reputace": 3, "vztah": 20, "zapis": "Dodal jsi mu rezervace za pizzu.",
		"zprava": {"od": "Karel", "text": "Ty vole, ono to funguje! Další pizza je na mně. A paní z květinářství chtěla tvůj e-mail, tak jsem jí ho dal."},
		"plan": [{"dni": 1, "hodina": 9.0, "co": "kvetiny_poptavka"}]},
	"karel_po_terminu_pizza": {"vztah": -15, "reputace": -2, "nalada": -6, "zruseno": "Karel se nedočkal", "zapis": "Rezervací za pizzu se nedočkal.",
		"zprava": {"od": "Karel", "text": "Hele, v pohodě. Koupil jsem novej sešit. Laminovanej."}},
	"kvetiny_poptavka": {"zakazka": {"id": "kvetiny", "dni": 2, "odmena": 900, "zaloha": 0, "hotovo": "kvetiny_dodano", "po_terminu": "kvetiny_nic"}, "text": "Přišel ti e-mail od někoho, kdo ti vyká.",
		"posta": {"od": "Květinářství U Jarmily", "predmet": "Dobrý den, pan Karel o vás pořád mluví", "text": "Přestala nám chodit pošta a svatby se objednávají e-mailem. Dáme 900 Kč a kytku. Kytka není povinná. Jarmila"}},
	"kvetiny_dodano": {"nalada": 6, "reputace": 2, "posta": {"od": "Květinářství U Jarmily", "predmet": "Už to chodí!", "text": "Přišlo 140 e-mailů naráz, z toho tři svatby. Peníze jsem poslala. Jarmila"}},
	"kvetiny_nic": {"reputace": -1, "zruseno": "Květinářství si našlo jinýho", "posta": {"od": "Květinářství U Jarmily", "predmet": "Už je to vyřešené", "text": "Nakonec to spravil soused. Vypnul to a zapnul. Jarmila"}},
	# Odmítnutí.
	"synovec_hotovo": {"reputace": -2, "nalada": -3, "zapis": "Synovec mu objednal jedenáct lidí na devátou.",
		"zprava": {"od": "Karel", "text": "Synovec to dodělal! Akorát jsou všichni objednaní na devátou. A dolů napsal tvoje jméno, prej ať to má úroveň."}},
	"karel_synovec": {"navsteva": {"rozhovor": "karel_synovec", "ceka": 90}, "text": "Někdo klepe. Zní to provinile."},
	"synovec_spravit": {"stres": 6, "vztah": 8, "zapis": "Vzal sis na triko úklid po synovci za 2 000 Kč.",
		"zakazka": {"id": "synovec", "dni": 1, "odmena": 2000, "zaloha": 0, "hotovo": "synovec_dodano", "po_terminu": "synovec_nestihnuto"}},
	"synovec_nechat": {"stres": -4, "vztah": -12, "zapis": "S průšvihem po synovci jsi ho nechal bejt.",
		"zprava": {"od": "Karel", "text": "Tak jo, vracím se k sešitu. Novej je kostkovanej, aspoň nějakej pokrok."}},
	"synovec_dodano": {"nalada": 10, "stres": -8, "reputace": 4, "vztah": 18, "zapis": "Uklidil jsi po synovci. Lidi už nechodí všichni v devět.",
		"zprava": {"od": "Karel", "text": "Dneska přišli po jednom. PO JEDNOM. Dva tácy máš na účtu a synovec má zaracha."}},
	"synovec_nestihnuto": {"vztah": -18, "reputace": -3, "nalada": -6, "zruseno": "Nestihnuto", "zapis": "Slíbil jsi úklid po synovci a nestihl ho.",
		"zprava": {"od": "Karel", "text": "Už to nech bejt, vypnul jsem to ze zásuvky. Doslova."}},
	# Donáška.
	"donaska": {"zasoby": 4, "kafe": 3, "text": "Kurýr nechal tašku za dveřma a zmizel dřív, než jsi stihl říct dík."},
}

## Pošta, která čeká od začátku hry.
const PRVNI_POSTA := {"od": "Ty sám sobě", "predmet": "Nahodit Kryptu, sakra",
	"text": "Kluci čekaj od šesti. Sedni k počítači, otevři terminál a dostaň tu hru na server. Ne zejtra. Dneska."}
