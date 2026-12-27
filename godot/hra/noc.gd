extends RefCounted
## Převod nočního reportu z terminálové hry (src/engine/night.js) na to, co zažije postava.

## Kdy nejdřív zazvoní telefon kvůli výpadku a jak dlouho musí postava předtím spát.
const HLUBOKA_NOC := 60
const NEJMIN_SPANKU := 90.0


## Události, kvůli kterým se muselo vstávat. Co v noci zvedla automatika, má `ok`. Co počká do rána, nemá `outage`.
static func vypadky(report: Dictionary) -> Array[Dictionary]:
	return _udalosti(report, true)


static func _udalosti(report: Dictionary, vypadek: bool) -> Array[Dictionary]:
	var ven: Array[Dictionary] = []
	var vsechny: Variant = report.get("events", [])
	if not vsechny is Array: return ven
	for u: Variant in vsechny:
		if u is Dictionary and u.get("ok", true) == false and u.get("outage", false) == vypadek: ven.append(u)
	return ven


## Čas probuzení v minutách od začátku hry. Výpadek po jedné ráno budí hned. Dřívějšího si nikdo nevšimne,
## dokud to hráči nevzdají a kolem třetí nezavolají, takže 22:44 budí ve 2:44 a 0:17 ve 3:17.
static func vzbuzeni(vypadky_noci: Array[Dictionary], usnul: float) -> float:
	var kdy := 180
	for i in vypadky_noci.size():
		var m := _minuty(str(vypadky_noci[i].get("time", "")))
		if m < 0: continue
		if m >= HLUBOKA_NOC and m < 6 * 60:
			kdy = mini(kdy, m) if i else m
			break
		if i == 0: kdy = (120 if m % 60 >= 30 else 180) + m % 60
	# Půlnoc té noci, do které postava usnula: večer je to ta příští, po půlnoci ta minulá.
	var pulnoc := floorf((usnul + 720.0) / 1440.0) * 1440.0
	return maxf(pulnoc + kdy, usnul + NEJMIN_SPANKU)


## Podle čeho se pozná, že stejná noc přišla podruhé (jednou jako report, podruhé jako událost).
static func otisk(report: Dictionary) -> String:
	if report.is_empty(): return ""
	return "|".join(["day", "slept", "manual", "requests", "profit"].map(func(k: String) -> String: return str(report.get(k, "")).trim_suffix(".0")))


## Ranní hlášení do pošty.
static func hlaseni(report: Dictionary) -> String:
	var spatne := vypadky(report)
	if spatne.is_empty():
		var kolik := int(_cislo(report.get("auto", 0)))
		var text := "Nic nespadlo, nikdo tě nebudil."
		if kolik > 0: text = "Automatika si v noci poradila sama (%d×). Nikdo tě nebudil." % kolik
		for u in _udalosti(report, false): text += " Do rána počkalo: %s. %s" % [u.get("title", "práce navíc"), u.get("text", "")]
		return text
	var radky := spatne.map(func(u: Dictionary) -> String: return "%s %s. %s" % [u.get("time", "?"), u.get("title", "Výpadek"), u.get("text", "")])
	return "\n".join(radky) + "\nDostupnost přes noc %s %%." % String.num(_cislo(report.get("availability", 0)), 1).replace(".", ",")


static func _cislo(v: Variant) -> float:
	return float(v) if v is int or v is float else 0.0


static func _minuty(text: String) -> int:
	var c := text.split(":")
	if c.size() != 2 or not c[0].is_valid_int() or not c[1].is_valid_int(): return -1
	return posmod(int(c[0]) * 60 + int(c[1]), 1440)
