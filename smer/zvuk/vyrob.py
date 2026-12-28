#!/usr/bin/env python3
"""Vyrobí zvuky bytu do godot/zvuk: nastříhá a srovná volné nahrávky a znělky složí sám.

    python3 smer/zvuk/vyrob.py [deje|prostredi|hudba ...]
    python3 smer/zvuk/vyrob.py zmer                          # jen změří hotové soubory, stažené nahrávky nepotřebuje

Potřebuje ffmpeg a numpy. Stažené nahrávky čeká v .dilna/zvuk (jinou složku nastavíš v SMER_DATA):
bsb/<číslo>.wav z BigSoundBank a holizna/<název skladby>.mp3. Odkazy jsou v godot/zvuk/ZDROJE.md.
Časy uvnitř zvuků sedí na pohyby postavy ze smer/blender/pohyby.py: kdy dosedne, lehne si nebo kousne.
"""
import os
import subprocess
import sys
from pathlib import Path

import numpy as np

KOREN = Path(__file__).resolve().parents[2]
ZDROJ = Path(os.environ.get("SMER_DATA", KOREN / ".dilna")) / "zvuk"
CIL = KOREN / "godot" / "zvuk"
SR = 44100
NAHODA = np.random.default_rng(366)

# Cílová hlasitost v LUFS. Krátký zvuk se měří v nejhlasitějších 400 ms, dlouhý celý.
HLASITOST = {"deje": -20.0, "prostredi": -26.0, "hudba": -18.0}
# Jediné ťuknutí má v okně 400 ms málo síly. Kdyby se mělo vyrovnat delším zvukům, zbyla by z něj rána.
TISEJI = {"krok_": -23.0, "krok_splnen": -20.0, "klavesa_": -28.0, "lampicka": -26.0, "lednice": -24.0, "psani": -23.0, "klepani": -22.0}
# Nejvyšší špička po převodu, v dB pod plným rozsahem.
SPICKA = -3.0


# ---------------------------------------------------------------- čtení, zápis a měření

def cti(cesta, kanaly=1, od=0.0, do=None):
    prikaz = ["ffmpeg", "-v", "error", "-ss", str(od)] + (["-to", str(do)] if do else []) + ["-i", str(cesta), "-ac", str(kanaly), "-ar", str(SR), "-f", "f32le", "-"]
    x = np.frombuffer(subprocess.run(prikaz, capture_output=True, check=True).stdout, np.float32).astype(np.float64)
    return x.reshape(-1, kanaly) if kanaly > 1 else x


def bsb(cislo, od=0.0, do=None, kanaly=1):
    return cti(ZDROJ / "bsb" / f"{cislo}.wav", kanaly, od, do)


def uloz(cesta, x, kvalita):
    cesta.parent.mkdir(parents=True, exist_ok=True)
    kanaly = 1 if x.ndim == 1 else x.shape[1]
    # Bez data a názvu kodéru, ať stejný vstup dá stejný soubor.
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", str(kanaly), "-i", "-", "-c:a", "libvorbis", "-q:a", str(kvalita),
                    "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", "-serial_offset", "366", str(cesta)], input=x.astype(np.float32).tobytes(), check=True)


def delka_fft(n):
    """Nejbližší vyšší mocnina dvou. Na jiné délce umí být FFT i stokrát pomalejší."""
    return 1 << (n - 1).bit_length()


def filtr(x, dole=0.0, nahore=0.0, rad=2):
    """Propustí pásmo od `dole` do `nahore` (Hz), nula nechá stranu otevřenou."""
    n = delka_fft(len(x) + SR)
    f = np.fft.rfftfreq(n, 1 / SR)
    h = np.ones_like(f)
    if dole: h *= (f / dole) ** rad / np.sqrt(1 + (f / dole) ** (2 * rad))
    if nahore: h /= np.sqrt(1 + (f / nahore) ** (2 * rad))
    return np.fft.irfft(np.fft.rfft(x, n, axis=0) * (h if x.ndim == 1 else h[:, None]), n, axis=0)[:len(x)]


def _vaha_k(x):
    """Váha K z ITU-R BS.1770: ucho slyší výšky víc a hluboké basy skoro vůbec."""
    n = delka_fft(len(x) + SR)
    z = np.exp(-2j * np.pi * np.fft.rfftfreq(n, 1 / SR) / SR)
    k = np.tan(np.pi * 1681.974 / SR); q = 0.7071752; vh = 10 ** (3.99984 / 20); vb = vh ** 0.499666774
    a0 = 1 + k / q + k * k
    h = ((vh + vb * k / q + k * k) + 2 * (k * k - vh) * z + (vh - vb * k / q + k * k) * z * z) / (a0 + 2 * (k * k - 1) * z + (1 - k / q + k * k) * z * z)
    k = np.tan(np.pi * 38.13547 / SR); q = 0.5003270; a0 = 1 + k / q + k * k
    h = h * (1 - 2 * z + z * z) / (1 + 2 * (k * k - 1) / a0 * z + (1 - k / q + k * k) / a0 * z * z)
    return np.fft.irfft(np.fft.rfft(x, n, axis=0) * (h if x.ndim == 1 else h[:, None]), n, axis=0)[:len(x)]


def lufs(x, okno=0.4):
    """Hlasitost nejhlasitějšího okna, s oknem 0 průměr celého zvuku. Mono se počítá tak, jak zní ze dvou reproduktorů."""
    y = _vaha_k(x) ** 2
    y = 2 * y if y.ndim == 1 else y.sum(1)
    if okno:
        n = int(okno * SR)
        c = np.concatenate([[0], np.cumsum(np.concatenate([y, np.zeros(n)]))])
        sila = (c[n:] - c[:-n]).max() / n
    else: sila = y.mean()
    return -0.691 + 10 * np.log10(sila + 1e-12)


def spicka(x):
    """Skutečná špička mezi vzorky, z čtyřnásobného převzorkování po kusech, které se o kraje překrývají."""
    n, kraj, nej = 1 << 16, 256, 0.0
    x = np.concatenate([np.zeros((kraj,) + x.shape[1:]), x, np.zeros((n,) + x.shape[1:])])
    for a in range(0, len(x) - n, n - 2 * kraj):
        y = np.fft.irfft(np.fft.rfft(x[a:a + n], axis=0), 4 * n, axis=0) * 4
        nej = max(nej, np.abs(y[4 * kraj:-4 * kraj]).max())
    return 20 * np.log10(nej + 1e-12)


def omez(x, strop):
    """Stáhne jen špičky nad stropem, a to plynule 5 ms před nimi i po nich."""
    obal = np.abs(x) if x.ndim == 1 else np.abs(x).max(1)
    # Zesílení se počítá po milisekundách a mezi nimi se jen proloží.
    ms, okoli = sek(0.001), 5
    obal = np.pad(obal, (0, -len(obal) % ms)).reshape(-1, ms).max(1)
    g = np.pad(np.minimum(1.0, strop / np.maximum(obal, 1e-9)), 2 * okoli + 1, mode="edge")
    g = np.lib.stride_tricks.sliding_window_view(g, 2 * okoli + 3).min(1)
    okno = np.hanning(2 * okoli + 3)[1:-1]
    g = np.convolve(g, okno / okno.sum(), "valid")
    g = np.interp(np.arange(len(x)), (np.arange(len(g)) + 0.5) * ms, g)
    return x * (g if x.ndim == 1 else g[:, None])


def cil(jmeno, druh):
    shoda = [k for k in TISEJI if jmeno.startswith(k)] if druh == "deje" else []
    return TISEJI[max(shoda, key=len)] if shoda else HLASITOST[druh]


def srovnej(x, jmeno, druh):
    """Na cílovou hlasitost. Omezením špiček zvuk trochu ztichne, proto na třikrát."""
    okno = 0.4 if druh == "deje" else 0
    for _ in range(3):
        x = omez(x * 10 ** ((cil(jmeno, druh) - lufs(x, okno)) / 20), 10 ** ((SPICKA - 0.5) / 20))
    return x * min(1.0, 10 ** ((SPICKA - spicka(x)) / 20))


# ---------------------------------------------------------------- stavebnice

def sek(t): return int(round(t * SR))


def cas(doba): return np.arange(sek(doba)) / SR


def kraje(x, nabeh=0.004, dobeh=0.03):
    x = x.copy()
    a, b = min(sek(nabeh), len(x)), min(sek(dobeh), len(x))
    tvar = (slice(None),) + (None,) * (x.ndim - 1)
    x[:a] *= (0.5 - 0.5 * np.cos(np.pi * np.arange(a) / max(a, 1)))[tvar]
    if b: x[-b:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(b) / b))[tvar]
    return x


def sloz(doba, *kusy):
    """Kusy (kdy, zvuk, síla) na jednu pásku dané délky."""
    p = np.zeros(sek(doba))
    for kdy, x, sila in kusy:
        a = sek(kdy); b = min(a + len(x), len(p))
        p[a:b] += x[:b - a] * sila
    return kraje(p, 0.002, 0.05)


def na_jednu(x):
    """Nejhlasitější vzorek na jedničku, ať se síly v sloz() dají odhadnout od oka."""
    return x / (np.abs(x).max() + 1e-9)


def rychleji(x, kolikrat):
    """Přehraje rychleji a tím i výš, jako páska."""
    return np.interp(np.arange(0, len(x) - 1, kolikrat), np.arange(len(x)), x)


def zadunit(f=70.0, doba=0.28):
    """Tupé dosednutí: krátký hluboký tón a pod ním tlumený šum."""
    t = cas(doba)
    ton = np.sin(2 * np.pi * (f * t - 60 * t * t)) * np.exp(-t * 22)
    sum_ = filtr(NAHODA.standard_normal(len(t)), 60, 420) * np.exp(-t * 30)
    return kraje(na_jednu(ton + 0.8 * na_jednu(sum_)), 0.003, 0.05)


def latka(cislo_useku, nahore=3800.0):
    """Šustnutí látky. Úseky jsou jednotlivé tahy rukou po bundě."""
    a, b = [(0.34, 0.86), (1.38, 1.95), (2.55, 3.12), (3.50, 3.78), (4.55, 4.88), (5.06, 5.46), (5.86, 6.14), (6.38, 6.78), (7.16, 7.48), (7.86, 8.38)][cislo_useku]
    return na_jednu(kraje(filtr(bsb("1104", a, b), 160, nahore), 0.05, 0.12))


def vrznuti(cislo, tempo, od=0.0, do=None):
    return na_jednu(kraje(filtr(rychleji(bsb(cislo, od, do), tempo), 250, 6000), 0.01, 0.08))


def tlumeny_sum(x, vzorek, sila=1.6):
    """Odečte stálý šum pozadí podle vzorku, kde nic jiného není."""
    n, k = 1024, 256
    okno = np.hanning(n)
    def ramce(y): return np.fft.rfft(np.lib.stride_tricks.sliding_window_view(np.pad(y, n), n)[::k] * okno, axis=1)
    hranice = np.abs(ramce(vzorek)).mean(0) * sila
    r = ramce(x)
    r *= np.maximum(1 - hranice / (np.abs(r) + 1e-9), 0.03)
    ven = np.zeros(len(x) + 3 * n)
    for i, y in enumerate(np.fft.irfft(r, n, axis=1) * okno): ven[i * k:i * k + n] += y / 1.5
    return ven[n:n + len(x)]


def smycka(x, prekryv):
    """Konec prolne do začátku stejnou silou, takže navazuje bez švu."""
    p = sek(prekryv)
    u = np.linspace(0, np.pi / 2, p).reshape((-1,) + (1,) * (x.ndim - 1))
    y = x[:-p].copy()
    y[:p] = x[:p] * np.sin(u) + x[-p:] * np.cos(u)
    return y


def sirka(x, posun, spolu=0.45):
    """Z mono nahrávky stereo: strany hrají jiné místo té samé nahrávky a kus mají společný."""
    n = len(x) - sek(posun)
    stred = x[sek(posun / 2):][:n]
    return np.stack([x[:n] + spolu * stred, x[-n:] + spolu * stred], 1)


# ---------------------------------------------------------------- znělky

def cinknuti(f, doba=1.2, jas=1.0):
    """Teplé cinknutí mezi marimbou a elektrickým pianem."""
    t = cas(doba)
    x = np.sin(2 * np.pi * f * t + 0.9 * jas * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t * 9)) * np.exp(-t * 4.2)
    x += 0.22 * jas * np.sin(2 * np.pi * 3.93 * f * t) * np.exp(-t * 18)
    x += 0.25 * np.sin(2 * np.pi * f / 2 * t) * np.exp(-t * 5)
    return kraje(x, 0.003, 0.25)


def ozvena(x, doba=0.9, sila=0.16):
    """Malý měkký dozvuk, aby znělka nebyla úplně suchá."""
    t = cas(doba)
    h = filtr(NAHODA.standard_normal(len(t)), 300, 3200) * np.exp(-t * 6)
    h /= np.sqrt((h ** 2).sum())
    n = delka_fft(len(x) + len(h))
    y = np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(h, n), n)
    y[:len(x)] += x / sila
    return kraje(y[:len(x) + len(h)] * sila, 0.002, 0.3)


def ton(jmeno):
    """Kmitočet noty, třeba E5."""
    return 440.0 * 2 ** ((dict(C=-9, D=-7, E=-5, F=-4, G=-2, A=0, H=2)[jmeno[0]] + 12 * (int(jmeno[-1]) - 4) + ("#" in jmeno)) / 12)


# ---------------------------------------------------------------- děje

def deje():
    ven = {}
    # Kroky: hráč doma v pantoflích, Karel v botách. Koberec je tentýž krok bez výšek a bez vrzání.
    pantofle = [0.10, 0.86, 1.56, 2.27, 4.42, 5.83]
    for i, kdy in enumerate(pantofle):
        x = filtr(bsb("0373", kdy - 0.02, kdy + 0.40), 70)
        ven[f"krok_{i + 1}"] = kraje(x, 0.006, 0.18)
        ven[f"krok_koberec_{i + 1}"] = kraje(filtr(x, 60, 520), 0.012, 0.2)
    for i, kdy in enumerate([1.09, 1.72, 2.94, 3.56, 4.83, 6.12]): ven[f"krok_karel_{i + 1}"] = kraje(filtr(bsb("0165", kdy - 0.02, kdy + 0.34), 60), 0.006, 0.14)

    # Židle: dosedne v 1,55 s, od 2,2 s se otáčí ke stolu. Vstává se až po otočení, tedy od 0,7 s.
    kolecka = na_jednu(kraje(filtr(bsb("0666", 26.2, 26.75), 200, 2600), 0.12, 0.2))
    ven["zidle_sednout"] = sloz(3.1, (1.05, latka(3), 0.10), (1.52, zadunit(), 0.55), (1.56, vrznuti("3053", 1.5), 0.32), (1.70, latka(6), 0.14), (2.22, kolecka, 0.16), (2.50, vrznuti("3055", 1.8), 0.10))
    ven["zidle_vstat"] = sloz(2.3, (0.05, kolecka, 0.18), (0.35, vrznuti("3055", 1.8), 0.09), (1.08, latka(5), 0.13), (1.20, vrznuti("3060", 1.6, 0.0, 1.2), 0.30), (1.40, zadunit(95, 0.16), 0.12))
    # Gauč je měkčí: víc látky, tišší dosednutí.
    ven["gauc_sednout"] = sloz(2.9, (1.10, latka(4, 2600), 0.14), (1.55, zadunit(58, 0.4), 0.60), (1.58, latka(0, 2200), 0.42), (2.05, latka(6, 1800), 0.16))
    ven["gauc_vstat"] = sloz(1.7, (0.30, latka(7, 2400), 0.40), (0.62, latka(3, 2000), 0.26), (0.72, zadunit(64, 0.25), 0.16))
    # Postel: sedne si v 1,0 s, zvedne nohy, od 2,4 s si lehá a pak přitáhne peřinu.
    ven["postel_lehnout"] = sloz(5.2, (0.92, zadunit(55, 0.4), 0.50), (0.96, latka(1, 2200), 0.34), (1.05, vrznuti("3051", 1.1), 0.08), (1.60, latka(2, 2000), 0.36), (2.45, latka(0, 1900), 0.34), (2.86, zadunit(50, 0.45), 0.42), (2.95, latka(9, 2300), 0.40), (3.75, latka(1, 2600), 0.38), (4.25, latka(9, 2000), 0.26))
    ven["postel_vstat"] = sloz(3.3, (0.45, latka(2, 2600), 0.42), (1.05, latka(9, 2100), 0.32), (1.62, latka(5, 2000), 0.22), (2.05, zadunit(80, 0.2), 0.20), (2.50, vrznuti("3051", 1.1), 0.08), (2.56, latka(7, 2000), 0.26))

    # Dveře se otvírají i zavírají 0,7 s: cvakne klika a křídlo zavrže, při zavírání zámek zaklapne na konci pohybu.
    klika = kraje(bsb("1702", 0.05, 0.50), 0.004, 0.2)
    ven["dvere_otevrit"] = sloz(1.9, (0.0, klika, 1.0), (0.22, kraje(filtr(bsb("1702", 1.95, 3.35), 120), 0.10, 0.75), 0.8))
    ven["dvere_zavrit"] = kraje(filtr(bsb("1704", 2.02, 3.80), 50), 0.12, 0.4)
    ven["klepani"] = kraje(filtr(bsb("0015", 3.34, 4.12), 60), 0.004, 0.1)
    ven["zvonek"] = kraje(filtr(bsb("3046", 0.02, 2.90), 90, 7000), 0.004, 1.2)

    # Lednice: otevřít, šmátrnout, zavřít. Motor z nahrávky se odečte, v bytě by začínal a končil s ní.
    lednice = filtr(bsb("1158"), 90)
    motor = lednice[sek(8.2):sek(10.6)]
    otevrit = na_jednu(kraje(tlumeny_sum(lednice[sek(7.10):sek(7.75)], motor), 0.02, 0.2))
    zavrit = na_jednu(kraje(bsb("0446", 2.10, 2.75), 0.02, 0.3))
    ven["lednice"] = sloz(1.7, (0.0, otevrit, 0.6), (0.42, na_jednu(kraje(filtr(bsb("1193", 3.80, 4.30), 200, 5000), 0.03, 0.2)), 0.12), (0.86, zavrit, 0.75))
    # Sousta padnou do chvil, kdy má postava ruku u pusy: 1,2, 2,7 a 4,2 s.
    kousnuti = [filtr(bsb("0407", a, b), 100, 5200) for a, b in ((0.05, 0.62), (5.02, 5.78), (9.56, 10.05))]
    zvykani = [filtr(bsb("0407", a, a + 0.42), 100, 4200) for a in (1.62, 2.34, 3.04, 6.22, 6.98, 7.66)]
    ven["jidlo"] = sloz(5.6, *[(1.15 + 1.5 * i, na_jednu(kraje(k, 0.02, 0.1)), 0.5) for i, k in enumerate(kousnuti)],
                        *[(1.75 + 0.42 * (i % 2) + 1.5 * (i // 2), na_jednu(kraje(z, 0.06, 0.16)), 0.22) for i, z in enumerate(zvykani)])
    # Vaření a kafe přežijí krátký pohyb o pár vteřin a samy odezní.
    ven["vareni"] = sloz(5.0, (0.0, na_jednu(kraje(filtr(bsb("0057", 0.4, 1.6), 200), 0.02, 0.4)), 0.30), (0.45, kraje(na_jednu(filtr(bsb("1676", 5.0, 9.5), 200, 9000)), 0.4, 2.4), 0.55), (1.30, na_jednu(kraje(bsb("1193", 31.0, 31.5), 0.004, 0.2)), 0.20), (2.10, na_jednu(kraje(bsb("1193", 35.8, 36.3), 0.004, 0.2)), 0.16))
    ven["kafe"] = sloz(5.6, (0.0, kraje(na_jednu(filtr(bsb("0469", 60.0, 63.6), 90, 7000)), 0.3, 1.6), 0.50), (3.05, na_jednu(kraje(filtr(bsb("0410", 13.2, 14.95), 200), 0.02, 0.4)), 0.34))
    ven["lampicka"] = kraje(bsb("0036", 0.24, 0.62), 0.002, 0.15)

    # Klávesy: osm různých úhozů pro hráčovo psaní, smyčka pro práci postavy.
    for i, kdy in enumerate([0.80, 1.71, 6.38, 3.57, 5.33, 8.56, 9.00, 9.94]): ven[f"klavesa_{i + 1}"] = kraje(filtr(bsb("1733", kdy - 0.015, kdy + 0.12), 120), 0.003, 0.05)
    ven["psani"] = smycka(filtr(bsb("1734", 30.0, 38.6), 120), 0.25)

    # Znělky jsou vlastní, žádná nenapodobuje skutečný telefon.
    ven["krok_splnen"] = ozvena(sloz(1.4, (0.0, cinknuti(ton("E5")), 0.8), (0.11, cinknuti(ton("H5")), 1.0)))
    ven["mise_splnena"] = ozvena(sloz(2.8, *[(0.12 * i, cinknuti(ton(n), 2.0), 0.7 + 0.08 * i) for i, n in enumerate(("E4", "H4", "E5", "G#5"))], (0.60, cinknuti(ton("H5"), 2.0), 1.1), (0.60, cinknuti(ton("E5"), 2.0), 0.6)), 1.4, 0.2)
    ven["zprava"] = ozvena(sloz(0.9, (0.0, cinknuti(ton("A5"), 0.5, 0.4), 0.9), (0.13, cinknuti(ton("D6"), 0.7, 0.4), 1.0)), 0.5, 0.12)
    ven["posta"] = ozvena(sloz(1.0, (0.0, cinknuti(ton("F#5"), 0.9, 0.25), 1.0)), 0.5, 0.12)
    # Alarm má stejný takt jako telefon na obrazovce (hud/budik.gd): zavrní v 0 až 0,45 a 0,65 až 1,1 s, celý trvá 2,2 s.
    t = cas(0.45)
    pip = sum(np.sin(2 * np.pi * f * t) * s for f, s in ((987.77, 1.0), (1975.5, 0.35), (2963.3, 0.15))) * (np.sin(2 * np.pi * 11 * t) > -0.2)
    pip = kraje(filtr(pip, 300, 5000), 0.006, 0.03)
    vrneni = na_jednu(kraje(filtr(bsb("0023", 0.40, 0.85), 60), 0.01, 0.03))
    alarm = np.zeros(sek(2.2))
    for kdy in (0.0, 0.65):
        a = sek(kdy)
        alarm[a:a + len(vrneni)] += 0.75 * vrneni
        alarm[a:a + len(pip)] += 0.55 * pip
    ven["alarm"] = alarm
    return ven


# ---------------------------------------------------------------- prostředí (smyčky)

def prostredi():
    ven = {}
    # Déšť za sklem: dál od okna lije na střechu a dvůr bez výšek, blízko klepou kapky na tabuli.
    venku = filtr(bsb("1019", 92, 140, 2), 120, 2300, 1)
    kapky = sirka(filtr(bsb("1297", 8, 64), 420, 6500), 8.0)[:len(venku)]
    ven["dest"] = smycka(venku / np.sqrt((venku ** 2).mean()) + 0.55 * kapky / np.sqrt((kapky ** 2).mean()), 4.0)
    # Město přes zavřené okno: ve dne občas projede auto, v noci zbude jen vzdálený hukot.
    ven["mesto_den"] = smycka(filtr(bsb("2387", 2, 118, 2), 45, 1500, 1), 6.0)
    ven["mesto_noc"] = smycka(filtr(bsb("0680", 37, 80, 2), 45, 900, 1), 5.0)
    ven["pocitac"] = smycka(filtr(bsb("0125", 0.4, 9.4), 60, 5200, 1), 1.5)
    return ven


# ---------------------------------------------------------------- hudba

# Den je světlejší, večer a noc tmavší a pomalejší.
HUDBA = {
    "den": {"blue_skies": "Blue Skies", "new_shoes": "New Shoes", "dream_pop": "Dream Pop", "opinions": "Opinions", "city_in_the_rearview": "City In The Rearview"},
    "noc": {"winter_blues": "Winter Blues", "fire_place": "Fire Place", "love": "Love", "boredom": "Boredom", "small_towns": "Small Towns Smaller Lives", "yesterday": "Yesterday"},
}


def hudba():
    for nalada, skladby in HUDBA.items():
        for jmeno, soubor in skladby.items():
            x = cti(ZDROJ / "holizna" / f"{soubor}.mp3", 2)
            zacatek, konec = okraje(x)
            yield f"{nalada}_{jmeno}", kraje(x[zacatek:konec], 0.01, 0.6)


def prumer(x, doba):
    """Klouzavý průměr stejné délky jako x."""
    n = sek(doba)
    c = np.cumsum(np.concatenate([np.zeros(n // 2 + 1), x, np.zeros(n - n // 2 - 1)]))
    return (c[n:] - c[:-n])[:len(x)] / n if len(x) >= n else x


def okraje(x):
    """Kde skladba opravdu začíná a končí. V tichu na krajích by se nebylo s čím prolínat.

    Přirozené doznění zůstane. Když je v posledních vteřinách půlvteřinová pauza, skladba končí v ní."""
    sila = 10 * np.log10(np.maximum(prumer((x ** 2).mean(1), 0.1), 1e-12))
    sila -= sila.max()
    zacatek, konec = np.where(sila > -32)[0][0], np.where(sila > -38)[0][-1]
    hraje = np.concatenate([[0], np.where(sila[konec - sek(8):konec] > -36)[0]])
    pauza = np.where(np.diff(hraje) > sek(0.5))[0]
    return zacatek, konec - sek(8) + hraje[pauza[0]] + sek(0.2) if len(pauza) else konec


KVALITA = {"deje": 4, "prostredi": 3, "hudba": 3}


def zmer():
    """Hotové soubory tak, jak je dostane hra: žádný nesmí být přebuzený ani jinak hlasitý než ostatní svého druhu."""
    spatne = 0
    for cesta in sorted(CIL.glob("*/*.ogg")):
        druh, jmeno = cesta.parent.name, cesta.stem
        kanaly = int(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=channels", "-of", "csv=p=0", str(cesta)], capture_output=True, check=True, text=True).stdout)
        x = cti(cesta, kanaly)
        hlas, vrchol = lufs(x, 0.4 if druh == "deje" else 0), spicka(x)
        ok = abs(hlas - cil(jmeno, druh)) < 1.0 and vrchol < -1.0
        spatne += not ok
        print(f"{'OK   ' if ok else 'CHYBA'} {druh}/{jmeno:26s} {hlas:6.1f} LUFS (cíl {cil(jmeno, druh):.0f})  špička {vrchol:5.1f} dB")
    print("špatně:", spatne)
    return spatne


if __name__ == "__main__":
    if sys.argv[1:] == ["zmer"]: sys.exit(1 if zmer() else 0)
    for druh in sys.argv[1:] or ["deje", "prostredi", "hudba"]:
        vyrobeno = {"deje": deje, "prostredi": prostredi, "hudba": hudba}[druh]()
        for jmeno, x in vyrobeno.items() if isinstance(vyrobeno, dict) else vyrobeno:
            x = srovnej(x, jmeno, druh)
            uloz(CIL / druh / f"{jmeno}.ogg", x, KVALITA[druh])
            print(f"{druh}/{jmeno:22s} {len(x) / SR:6.2f} s  {lufs(x, 0.4 if druh == 'deje' else 0):6.1f} LUFS  špička {spicka(x):5.1f} dB")
