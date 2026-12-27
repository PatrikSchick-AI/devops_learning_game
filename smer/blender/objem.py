"""Objem světla pro všechno, co se v bytě hýbe: mřížka bodů a v každém pro každou vrstvu světlo, které dopadá na plochu podle toho, kam se dívá.

Světlo se peče stejně jako atlasy, jen na drobná tělíska, která nic neosvětlí ani nezastíní. Peče je bake.py. Tělísko má 12 stěn
jako dvanáctistěn, protože z tolika směrů jde přesně určit devět čísel, ze kterých hra dopočítá světlo pro libovolnou normálu:
součet činitelů krát (x, y, z, xy, yz, zx, xx, yy, zz). Šest směrů krychle nezachytí světlo, které svítí šikmo.
Paprsky z okna jsou proti zbytku tak ostré, že by po devíti číslech nechaly na odvrácené straně tmavé skvrny. Přímé světlo z nich je
proto zvlášť jako jedno číslo v průhlednosti prvního činitele vrstvy okno, směr k nim si hra spočítá z jejich polohy.
Výsledek objem.exr je 3D textura v osách hry, poskládaná takhle: vodorovně x krát devět činitelů,
svisle z krát tři vrstvy (okno, lampy, chodba), do hloubky y krát dvě strany zdi (byt, chodba).
Zeď do chodby je tenčí než krok mřížky. Každá strana má proto celou mřížku pro sebe a body za zdí v ní doplní sousedé před zdí."""
import json
import numpy as np
from lib import *
import room

KROK = 0.2
POCATEK = np.array((0.1, 0.135, -room.NORTH + 0.1))      # osy hry; hladina 0.735 padne do desky stolu, takže ruce nad ní nevidí stín pod ní
POCET = np.array((37, 16, 33))
ZLATY = (1 + 5 ** 0.5) / 2
SMERY = np.array([np.roll((0, a, b * ZLATY), k) for k in range(3) for a in (-1, 1) for b in (-1, 1)]) / math.hypot(1, ZLATY)      # osy hry
SMERY_BL = SMERY[:, (0, 2, 1)] * (1, -1, 1)
PRIMO = {'paprsky': ('paprsky',)}                         # vrstva navíc, peče se jen přímé světlo
BODU = 2                                                 # strana čtverečku v atlase, světlo stěny je průměr jeho bodů


def body():
    """Místa mřížky v osách Blenderu, tvar [y, z, x] podle os hry."""
    y, z, x = np.meshgrid(*(POCATEK[a] + KROK * np.arange(POCET[a]) for a in (1, 2, 0)), indexing='ij')
    return np.stack((x, -z, y), -1)


def tvary(n):
    """Devět funkcí normály, které se násobí činiteli z textury. Totéž počítá objem.gdshaderinc."""
    return np.concatenate((n, n * np.roll(n, -1, -1), n * n), -1)


def cinitele(E):
    """Proloží naměřené světlo devíti čísly. E má tvar [..., směr, barva], výsledek [..., činitel, barva]."""
    return np.einsum('td,...db->...tb', np.linalg.pinv(tvary(SMERY)), E)


def bez_tmy(E):
    """Totéž pro světlo z okna: na ploše odvrácené od okna by proložení kmitlo pod nulu a ve dne, kdy nic jiného nesvítí, by tam byla černá skvrna.
    Střídavě se proto zvedá na nejmenší naměřenou hodnotu a znovu prokládá, v hustě rozesetých směrech."""
    i = np.arange(92) + 0.5; f = np.arccos(1 - i / 46); a = math.pi * 2 * ZLATY * i
    V = tvary(np.stack((np.cos(a) * np.sin(f), np.sin(a) * np.sin(f), np.cos(f)), 1)); zpet = np.linalg.pinv(V); c = cinitele(E); dno = E.min(-2, keepdims=True)
    for _ in range(25): c = np.einsum('td,...db->...tb', zpet, np.maximum(np.einsum('dt,...tb->...db', V, c), dno))
    return c


def teliska(strana):
    """Síť s 12 stěnami v každém bodě. Každá stěna má v atlase svůj čtvereček."""
    P = body().reshape(-1, 1, 1, 3); r = 0.001; rohy = np.array(((-1, -1), (1, -1), (1, 1), (-1, 1)))
    S = SMERY_BL; A = np.cross(S, S[:, (1, 2, 0)]); A /= np.linalg.norm(A, axis=1, keepdims=True); B = np.cross(S, A)
    co = P + r * (S[None, :, None] + A[None, :, None] * rohy[None, None, :, :1] + B[None, :, None] * rohy[None, None, :, 1:])
    n = co.shape[0] * len(SMERY); radek = strana // BODU; f = np.arange(n)
    if n > radek * radek: raise ValueError('tělíska se do atlasu nevejdou')
    uv = (np.stack((f % radek, f // radek), -1)[:, None] + (rohy + 1) / 2) * BODU / strana
    me = bpy.data.meshes.new('objem'); me.vertices.add(n * 4); me.loops.add(n * 4); me.polygons.add(n)
    me.vertices.foreach_set('co', co.astype(np.float32).ravel()); me.loops.foreach_set('vertex_index', np.arange(n * 4)); me.polygons.foreach_set('loop_start', f * 4)
    me.uv_layers.new(name='UVMap'); me.uv_layers.new(name='LM').data.foreach_set('uv', uv.astype(np.float32).ravel())
    me.update(calc_edges=True); me.materials.append(material('objem', color='#cccccc', rough=1))
    o = bpy.data.objects.new('objem', me); bpy.context.scene.collection.objects.link(o)
    # Kameru při pečení nic nevede, ale věc neviditelnou pro všechno by Cycles vynechal celou.
    for k in ('diffuse', 'glossy', 'transmission', 'volume_scatter', 'shadow'): setattr(o, 'visible_' + k, False)
    return o


def volno():
    """Které body patří bytu a které chodbě. Body uvnitř věcí nepatří nikomu, protože z nich je vidět hlavně rub ploch."""
    P = body(); x, y, z = P[..., 0], P[..., 1], P[..., 2]
    n = (P - np.array(room.D0)) @ np.array(room.DN); u = (P - np.array(room.D0)) @ np.array(room.DU); delka = (room.D1 - room.D0).length
    byt = ((n > 0) | (x < room.D0.x)) & (x < room.D1.x) & (z < room.KNEE + x * math.tan(room.SLOPE) - 0.03)
    chodba = (n < 0) & (x > room.D0.x) & (n > -1.7) & (u > -0.9) & (u < delka + 1.1) & (z < 2.9)
    pruchod = (np.abs(n) < 0.55) & (u > room.DOOR[0]) & (u < room.DOOR[1]) & (z < room.DOOR[2])      # tady musí obě strany říkat totéž
    s = bpy.context.scene; d = bpy.context.evaluated_depsgraph_get(); smery = [Vector(v).normalized() for v in np.ndindex(3, 3, 3) for v in [np.array(v) - 1] if any(v)]
    rub = np.zeros(n.shape)
    for i in np.argwhere(byt | chodba | pruchod):
        p = Vector(P[tuple(i)]); k = 0
        for v in smery:
            zasah, _, kolmice, plocha, o, _ = s.ray_cast(d, p, v)
            if zasah and kolmice.dot(v) > 0 and o.data.materials[o.data.polygons[plocha].material_index].use_backface_culling: k += 1
        rub[tuple(i)] = k / len(smery)
    venku = rub < 0.6
    return np.stack(((byt | pruchod) & venku, (chodba | pruchod) & venku))


def dopln(E, ok):
    """Body bez vlastního světla vezmou světlo sousedů, nejvíc toho nad sebou: na nábytku se leží a sedí, pod ním nikdo není."""
    E, ok = E * ok[..., None, None, None], ok.copy()
    while not ok.all():
        soucet, vaha = np.zeros_like(E), np.zeros(ok.shape)
        for posun in np.ndindex(3, 3, 3):
            k = np.array(posun) - 1
            if not k.any(): continue
            w = {1: 4.0, 0: 1.0, -1: 0.2}[k[0]] / (k @ k)
            zde = tuple(slice(max(0, -a), min(m, m - a)) for a, m in zip(k, ok.shape)); tam = tuple(slice(max(0, a), min(m, m + a)) for a, m in zip(k, ok.shape))
            soucet[zde] += E[tam] * (ok[tam] * w)[..., None, None, None]; vaha[zde] += ok[tam] * w
        nove = ~ok & (vaha > 0)
        if not nove.any(): raise ValueError('objem nemá ani jeden volný bod')
        E[nove] = soucet[nove] / vaha[nove][:, None, None, None]; ok |= nove
    return E


def lampa(jmeno):
    """Nejsilnější světlo daného jména."""
    return max((o for o in bpy.data.objects if o.type == 'LIGHT' and o.name.split('.')[0] == jmeno), key=lambda o: o.data.energy)


def sloz(upeceno, ok):
    """Z upečených čtverečků poskládá obrázek, který hra rozřeže na vrstvy 3D textury. První řádek je nahoře."""
    n = int(POCET.prod()) * len(SMERY); E = []
    for px in upeceno.values():
        s = px.shape[0] // BODU; E.append(px.reshape(s, BODU, s, BODU, 3).mean((1, 3)).reshape(-1, 3)[:n].reshape(POCET[1], POCET[2], POCET[0], len(SMERY), 3))
    okno, lampy, chodba, paprsky = E; paprsek = lampa('paprsky'); barva = np.array(paprsek.data.color)
    E = np.stack((bez_tmy(np.maximum(okno - paprsky, 0)), cinitele(lampy), cinitele(chodba)), 3)      # [y, z, x, vrstva, činitel, barva]
    k_lampe = np.array(paprsek.matrix_world.translation) - body(); k_lampe /= np.linalg.norm(k_lampe, axis=-1, keepdims=True)
    cos = np.maximum(np.einsum('yzxo,do->yzxd', k_lampe, SMERY_BL), 0)
    sila = np.einsum('yzxdb,yzxd->yzx', paprsky, cos) / (cos ** 2).sum(-1) / barva.sum()
    E = np.concatenate((E, np.zeros_like(E[..., :1])), -1); E[..., 0, 0, 3] = sila
    print('objem: volných bodů', [int(k.sum()) for k in ok], 'z', ok[0].size, 'nejjasnější', round(float(E.max()), 1), flush=True)
    dva = np.stack([dopln(E, k) for k in ok])                                            # [strana, y, z, x, vrstva, činitel, barva]
    return dva.transpose(0, 1, 4, 2, 5, 3, 6).reshape(2 * POCET[1] * 3 * POCET[2], 9 * POCET[0], 4).astype(np.float32)


def popis():
    """Co musí hra vědět, aby v textuře našla světové místo. `zed` je vzdálenost od zdi do chodby: x * zed[0] + z * zed[1] + zed[2], v bytě kladná.
    Zeď začíná v rohu x = `roh`, nalevo od něj je byt i za její rovinou.
    Místa dvou světel jsou tu kvůli stínu, který v nich postavy vrhají."""
    hra = lambda o: [o.matrix_world.translation[a] * z for a, z in ((0, 1), (2, 1), (1, -1))]; paprsek = lampa('paprsky')
    return {'pocatek': POCATEK.tolist(), 'krok': KROK, 'pocet': POCET.tolist(), 'zed': [room.DN.x, -room.DN.y, -room.DN.dot(room.D0)], 'roh': room.D0.x,
            'paprsky': hra(paprsek), 'barva_paprsku': list(paprsek.data.color), 'lampa_chodby': hra(lampa('chodba'))}
