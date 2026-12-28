"""Spočítá masky opotřebení do stejného rozložení, jaké má světlo v atlasech, a kresbu šmouh a škrábanců.
Spouští se po bake.py: blender -b byt-lm.blend -P opotrebeni.py -- [vzorků] [jen tyhle atlasy, třeba c] [kresba]
Výsledek jde do .dilna/opotrebeni, odtud ho vyveze export.py. Na světlo to nesahá, takže se kvůli maskám nemusí péct znovu.

Kanály masky opotrebeni_<atlas>.png:
  R špína    v koutech, spárách a pod nábytkem, k tomu skvrny u sporáku, dřezu a na stolech
  G hrany    vystupující hrany, které se odřou
  B prach    na vodorovných plochách, kam nikdo nesahá
  A ohmat    kde se sahá a šlape: madla, kliky, cesta po parketách, židle
Dveře se otáčejí a světlo berou z objemu, pro masku proto dostanou vlastní malý atlas d.

Kanály kresby kresba.png (opakuje se beze švů): R skvrny různých velikostí, G zrno, B otisky a tahy hadru, A škrábance."""
import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from lib import *
A = sys.argv[sys.argv.index('--') + 1:]
del sys.argv[sys.argv.index('--') + 1:]  # parametry za -- si jinak při importu přečte i bake.py
import bake, room, scene

SPP = int(A[0]) if A else 48
ATLAS = {k: v for k, v in bake.ATLAS.items() if k != 'objem'} | {'d': ['dveře']}
ONLY = A[1:] or [*ATLAS, 'kresba']
SIDE, SIDE_DOOR = 4096, 1024
OUT = os.path.join(DATA, 'opotrebeni'); T0 = time.time()
V, N = room.V, room.NORTH
log = lambda *a: print(f'[{time.time() - T0:6.1f}]', *a, flush=True)


# ---------------------------------------------------------------- měření v Blenderu

def merici(kind):
    """Povrch, který místo barvy svítí naměřenou hodnotou: kouty (malé, velké, volno nad plochou), hrany, poloha, směr.
    Hrana se pozná podle toho, že kousek pod povrchem je hned další stěna téže věci. Jak hluboko se hledá, spočítá rozdel() z její tloušťky, jinak by hranou byla celá tenká deska."""
    m = bpy.data.materials.new('měření ' + kind); nt = m.node_tree; nt.nodes.clear()
    new, link = nt.nodes.new, nt.links.new; em = new('ShaderNodeEmission'); link(em.outputs[0], new('ShaderNodeOutputMaterial').inputs[0])
    if kind in ('poloha', 'směr'): link(new('ShaderNodeNewGeometry').outputs['Position' if kind == 'poloha' else 'Normal'], em.inputs[0]); return m
    rgb = new('ShaderNodeCombineColor'); link(rgb.outputs[0], em.inputs[0])
    for i, (far, inside) in enumerate({'kouty': ((0.018, False), (0.16, False), (0.55, False)), 'hrany': ((0, True),)}[kind]):
        ao = new('ShaderNodeAmbientOcclusion'); ao.samples = 8; ao.inside = ao.only_local = inside; ao.inputs['Distance'].default_value = far; link(ao.outputs['AO'], rgb.inputs[i])
        if inside: deep = new('ShaderNodeAttribute'); deep.attribute_name = 'hloubka'; link(deep.outputs['Fac'], ao.inputs['Distance'])
    return m


def cast(name):
    """Část bytu podle jména. Stejně se jmenují i některá světla."""
    return next(o for o in bpy.data.objects if o.type == 'MESH' and o.name.split('.')[0] == name)


def rozdel(o):
    """Rozdělí část bytu na objekty, ve kterých se žádné dvě věci nedotýkají. Odřená hrana tak zná jen svou věc:
    bez toho by se odřelo i místo, kde do prkna vstupuje stonek nebo kde na stole stojí hrnek."""
    me = o.data; get = bake.get
    co = get(me.vertices, 'co', len(me.vertices) * 3, np.float32).reshape(-1, 3)
    v = np.unique(np.round(co / 2e-5).astype(np.int64), axis=0, return_inverse=True)[1].ravel(); e = v[get(me.edges, 'vertices', len(me.edges) * 2, np.int32).reshape(-1, 2)]
    lab = np.arange(v.max() + 1)
    while True:  # souvislé díly: každý bod si bere nejmenší číslo, na které po hranách dosáhne
        new = lab.copy(); low = np.minimum(lab[e[:, 0]], lab[e[:, 1]]); np.minimum.at(new, e[:, 0], low); np.minimum.at(new, e[:, 1], low); new = new[new]
        if (new == lab).all(): break
        lab = new
    part = np.unique(lab[v], return_inverse=True)[1].ravel(); n = part.max() + 1
    lo = np.full((n, 3), 1e9, np.float32); np.minimum.at(lo, part, co - 0.005); hi = np.full((n, 3), -1e9, np.float32); np.maximum.at(hi, part, co + 0.005)
    group = np.full(n, -1)
    for k in np.argsort(-np.prod(hi - lo, axis=1)):
        near = np.all((lo[k] < hi) & (lo < hi[k]), axis=1); used = set(group[near].tolist()); group[k] = next(g for g in range(n) if g not in used)
    # Tloušťka uzavřené věci je dvakrát objem ku povrchu. Hloubka hrany je z ní 40 %, ale nejmíň zhruba bod atlasu; otevřené sítě mají to nejmenší.
    corners = get(me.loops, 'vertex_index', len(me.loops), np.int32); once = np.unique(np.sort(e, 1), axis=0); closed = np.bincount(part[corners], minlength=n) == 2 * np.bincount(np.unique(lab, return_inverse=True)[1].ravel()[once[:, 0]], minlength=n)
    me.calc_loop_triangles(); tri = get(me.loop_triangles, 'vertices', len(me.loop_triangles) * 3, np.int32).reshape(-1, 3); a, b, c_ = (co[tri[:, k]] - lo[part[tri[:, 0]]] for k in range(3)); x = np.cross(a, b)
    volume, area = np.abs(np.bincount(part[tri[:, 0]], (x * c_).sum(1) / 6, n)), np.bincount(part[tri[:, 0]], np.linalg.norm(np.cross(b - a, c_ - a), axis=1) / 2, n)
    deep = np.where(closed, np.clip(0.8 * volume / np.maximum(area, 1e-9), 0.0045, 0.01), 0.0045)
    first = corners[get(me.polygons, 'loop_start', len(me.polygons), np.int32)]
    c = o.copy(); c.data = me.copy(); c.data.materials.clear(); bpy.context.scene.collection.objects.link(c)
    for g in range(group.max() + 1): c.data.materials.append(bpy.data.materials.new('díl'))
    c.data.polygons.foreach_set('material_index', group[part[first]].astype(np.int32)); c.data.attributes.new('hloubka', 'FLOAT', 'POINT').data.foreach_set('value', deep[part].astype(np.float32)); c.data.update()
    for q in bpy.context.view_layer.objects: q.select_set(q == c)
    bpy.context.view_layer.objects.active = c; before = set(bpy.data.objects)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='MATERIAL'); bpy.ops.object.mode_set(mode='OBJECT')
    return [c, *(set(bpy.data.objects) - before)]


def zmer(groups, side, kind, hidden):
    """Upeče jednu veličinu pro všechny části atlasu. Každá část vidí okolí bez toho, co se ve hře hýbe."""
    s = bpy.context.scene; exact = kind in ('poloha', 'směr'); s.cycles.samples = 1 if exact else SPP
    img = bpy.data.images.new('měření', side, side, alpha=False, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
    m = merici(kind); n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; n.select = True; m.node_tree.nodes.active = n
    clear = True
    for g in groups:
        parts = rozdel(cast(g)) if kind == 'hrany' else [cast(g)]
        for q in bpy.data.objects:
            if q.type == 'MESH': q.hide_render = q not in parts and (kind == 'hrany' or hidden(g, q.name.split('.')[0]))
        for o in parts:
            for k in range(len(o.data.materials)): o.data.materials[k] = m
            for q in bpy.context.view_layer.objects: q.select_set(q == o)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.bake(type='EMIT', margin=0, use_clear=clear, uv_layer='LM'); clear = False
        if kind == 'hrany':
            log('hrany', g, 've', len(parts), 'skupinách')
            for o in parts: bpy.data.meshes.remove(o.data)
    px = np.empty(side * side * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(side, side, 4)[..., :3].copy()
    bpy.data.images.remove(img); bpy.data.materials.remove(m); return px


# ---------------------------------------------------------------- šum a tvary ve skutečných metrech

POOTOCENI = np.array(((0.7934, 0.4472, 0.4129), (-0.5297, 0.8412, 0.1067), (-0.2996, -0.3034, 0.9045)), np.float32).T


def sum3(p, seed=0):
    """Hladký šum v prostoru, 0 až 1. Mřížka je pootočená, aby se skvrny nerovnaly podle zdí a dvířek."""
    p = p @ POOTOCENI; q = np.floor(p).astype(np.int64); f = (p - q).astype(np.float32); f = f * f * (3 - 2 * f); out = np.zeros(len(p), np.float32)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                h = ((q[:, 0] + dx) * 374761393 + (q[:, 1] + dy) * 668265263 + (q[:, 2] + dz) * 2147483647 + seed * 1274126177) & 0xffffffff
                h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff; h = ((h ^ (h >> 16)) & 0xffff) / 65535
                out += (h * (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])).astype(np.float32)
    return out


def mraky(p, size, seed=0, octaves=4):
    out = np.zeros(len(p), np.float32); w = 0
    for k in range(octaves): a = 0.55 ** k; out += a * sum3(p / size * 2.03 ** k + 17.3 * k, seed + k); w += a
    return out / w


step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def skvrna(p, at, r):
    """Měkká skvrna: 1 uprostřed, 0 za okrajem elipsoidu."""
    d = (p - np.array(at, np.float32)) / np.array(r if hasattr(r, '__len__') else (r,) * 3, np.float32)
    return 1 - step(0.25, 1, np.sqrt((d * d).sum(1)))


def cesta(p, body, r):
    """Vyšlapaná cesta: vzdálenost od lomené čáry na podlaze."""
    best = np.full(len(p), 1e9, np.float32)
    for a, b in zip(body, body[1:]):
        a, b = np.array(a, np.float32), np.array(b, np.float32); ab = b - a; t = np.clip(((p[:, :2] - a) @ ab) / (ab @ ab), 0, 1)
        best = np.minimum(best, np.linalg.norm(p[:, :2] - a - t[:, None] * ab, axis=1))
    return 1 - step(r * 0.35, r, best)


def krouzek(p, x, y, z, r=0.04, seed=0):
    """Kolečko po hrnku nebo láhvi: tenké, nedotažené."""
    d = p[:, :2] - np.array((x, y), np.float32); q = np.linalg.norm(d, axis=1); a = np.arctan2(d[:, 1], d[:, 0])
    ring = np.exp(-((q - r) / 0.0035) ** 2) * step(0.25, 0.6, 0.5 + 0.5 * np.sin(a * 1.0 + seed * 2.1) + 0.25 * np.sin(a * 3 + seed))
    return (ring + 0.25 * (q < r)) * (np.abs(p[:, 2] - z) < 0.012)


max_ = lambda *a: np.maximum.reduce(a)
kvadr = lambda p, lo, hi, soft=0.06: np.prod(step(0, soft, np.minimum(p - np.array(lo, np.float32), np.array(hi, np.float32) - p)), axis=1)


def mista(p, n):
    """Kde se v tomhle bytě co děje: vrátí špínu navíc, ohmat a kde se prach nedrží. Polohy jsou ze scena.json, rozměry z room.py a things.py."""
    up, z = n[:, 2] > 0.6, p[:, 2]; floor_ = up & (z < 0.03)
    grime, touch = np.zeros(len(p), np.float32), np.zeros(len(p), np.float32)
    at_table = lambda dx, dy: (V['stolek']['x'] + dx * math.cos(tr) - dy * math.sin(tr), V['stolek']['y'] + dx * math.sin(tr) + dy * math.cos(tr)); tr = math.radians(V['stolek']['otoceni'])
    sx, sink, desk = V['sporak']['x'], (V['linka']['x'][0] + 0.24, N - 0.29), V['stul']; key, chair, fridge = V['klavesnice'], V['zidle'], V['lednice']
    # Kuchyň: mastnota kolem plotýnek a na kachlích za sporákem, voda kolem dřezu, kapky na dvířkách.
    spots = mraky(p, 0.05, 3); drops = step(0.62, 0.78, mraky(p, 0.022, 9, 2))
    grime += 0.85 * skvrna(p, (sx, N - 0.3, 0.9), (0.42, 0.42, 0.16)) * step(0.42, 0.72, spots)
    grime += 0.55 * skvrna(p, (sx - 0.05, N, 1.0), (0.42, 0.12, 0.36)) * max_(0.5 * step(0.35, 0.75, spots), drops)
    grime += 0.7 * skvrna(p, (sx, N - 0.62, 0.62), (0.34, 0.12, 0.4)) * max_(0.5 * step(0.45, 0.75, spots), drops)
    grime += 0.7 * skvrna(p, (*sink, 0.86), (0.34, 0.36, 0.06)) * step(0.4, 0.66, spots)
    grime += 0.6 * skvrna(p, (sink[0], N, 0.95), (0.4, 0.1, 0.22)) * max_(drops, 0.5 * step(0.45, 0.7, spots))
    grime += 0.65 * skvrna(p, (sink[0], N - 0.56, 0.62), (0.3, 0.06, 0.3)) * step(0.5, 0.72, mraky(p * np.array((1, 1, 0.22), np.float32), 0.04, 5))
    touch = max_(touch, skvrna(p, (sx, N - 0.64, 0.72), (0.36, 0.1, 0.16)), 0.8 * skvrna(p, (*sink, 0.86), (0.4, 0.4, 0.1)))
    x0, x1 = V['linka']['x']; w = x1 - x0
    for k in range(2):
        xc = x0 + w / 4 * (1 + 2 * k); hx = xc + (0.1 if k == 0 else -0.1)
        touch = max_(touch, skvrna(p, (xc, N - 0.57, 0.735), (0.13, 0.08, 0.075)), skvrna(p, (hx, N - 0.57, 0.55), (0.085, 0.08, 0.12)))
    # Lednice: madla na levé straně dvířek.
    for z0 in (0.9, 1.2): touch = max_(touch, skvrna(p, (fridge['x'] - 0.2, fridge['y'] - 0.34, z0), (0.16, 0.1, 0.2)))
    # Stůl: předloktí a dlaně u klávesnice a myši, kolečka od hrnku.
    touch = max_(touch, skvrna(p, (key['x'] + 0.05, key['y'] - 0.1, 0.76), (0.62, 0.26, 0.06)), 0.7 * skvrna(p, (desk['x'] + 0.4, desk['y'] - 0.25, 0.76), (0.42, 0.22, 0.05)))
    mx, my = V['monitor']['x'], V['monitor']['y']
    for k, (x, y) in enumerate(((mx + 0.17, my - 0.31), (mx + 0.31, my - 0.17), (key['x'] - 0.42, key['y'] + 0.13), (desk['x'] - 0.64, desk['y'] - 0.2))): grime += 0.8 * krouzek(p, x, y, 0.755, 0.039, k)
    for k, (dx, dy) in enumerate(((-0.2, 0.1), (-0.36, 0.13), (0.3, 0.2), (0.12, -0.02), (0.45, 0.03))): grime += 0.85 * krouzek(p, *at_table(dx, dy), 0.452, 0.034 + 0.004 * (k % 3), k + 5)
    grime += 0.45 * skvrna(p, (*at_table(0.02, 0.05), 0.452), (0.5, 0.3, 0.02)) * step(0.55, 0.75, spots)
    touch = max_(touch, 0.7 * skvrna(p, (*at_table(0, -0.1), 0.452), (0.7, 0.34, 0.05)))
    # Podlaha: od dveří ke stolu, ke kuchyni a k posteli, nejvíc pod kolečky židle.
    door = room.on_wall((room.DOOR[0] + room.DOOR[1]) / 2, 0.15); d_ = (door.x, door.y); hub, cook, bed = (chair['x'] + 0.35, chair['y'] - 0.45), (sx - 0.35, N - 0.95), (V['postel']['x'] + 1.2, V['postel']['y'] - 1.05)
    walk = max_(cesta(p, [d_, (door.x - 0.7, door.y - 0.05), hub, cook], 0.42), 0.85 * cesta(p, [cook, (V['postel']['x'] + 1.25, 3.2), bed], 0.34), 0.7 * cesta(p, [(door.x - 0.6, door.y - 0.2), (4.7, 1.2), (4.3, -0.4)], 0.36))
    wheels = skvrna(p, (chair['x'], chair['y'], 0), (0.62, 0.62, 0.3))
    touch = np.where(floor_, max_(touch, 0.7 * walk, wheels), touch)
    grime += floor_ * 0.5 * max_(skvrna(p, (door.x - 0.15, door.y - 0.1, 0), (0.75, 0.6, 0.3)), 0.8 * skvrna(p, (sx - 0.3, N - 0.75, 0), (0.75, 0.35, 0.3))) * step(0.4, 0.7, mraky(p, 0.12, 12))
    # Zdi: šmouhy od bot nad lištou, saze nad radiátorem, ruce kolem dveří a nad čelem postele.
    wall = np.abs(n[:, 2]) < 0.4
    grime += wall * 0.45 * (1 - step(0.06, 0.34, z)) * step(0.45, 0.7, mraky(p * np.array((1, 1, 2.2), np.float32), 0.14, 21))
    rad = V['radiator']; rx = rad['x'] + rad['clanku'] * 0.031
    grime += wall * 0.5 * skvrna(p, (rx, N, 0.95), (0.42, 0.1, 0.32)) * (0.4 + 0.6 * step(0.3, 0.7, mraky(p * np.array((1, 1, 0.25), np.float32), 0.05, 23)))
    for u in (room.DOOR[0] - 0.07, room.DOOR[1] + 0.07): q = room.on_wall(u, 0.05, 1.08); touch = max_(touch, 0.9 * skvrna(p, tuple(q), (0.16, 0.16, 0.34)))
    grime += wall * 0.4 * skvrna(p, (0, V['postel']['y'], 1.08), (0.1, 0.6, 0.22)) * step(0.35, 0.65, mraky(p, 0.1, 25))
    reg, night = V['regal'], V['nocni_stolek']; touch = max_(touch, 0.7 * skvrna(p, (reg['x'], reg['y'] - 0.2, 1.0), (0.3, 0.12, 0.12)))
    # Prach zůstane za monitorem, na parapetu, na lednici, na policích a na skříni PC. Co se denně používá, je čisté.
    bed, couch, tab = V['postel'], V['gauc'], V['stolek']; free = max_(
        0.92 * kvadr(p, (desk['x'] - 1.2, desk['y'] - 0.5, 0.7), (desk['x'] + 1.2, desk['y'] + 0.08, 0.95)), 0.5 * kvadr(p, (desk['x'] - 1.2, desk['y'] + 0.08, 0.7), (desk['x'] + 1.2, desk['y'] + 0.3, 0.95)),
        0.9 * kvadr(p, (tab['x'] - 0.75, tab['y'] - 0.5, 0.4), (tab['x'] + 0.75, tab['y'] + 0.5, 0.75)), 0.97 * kvadr(p, (x0 - 0.05, N - 0.7, 0.8), (sx + 0.32, N, 1.2)),
        0.6 * kvadr(p, (night['x'] - 0.3, night['y'] - 0.3, 0.3), (night['x'] + 0.3, night['y'] + 0.3, 1)), kvadr(p, (2.05, 3.1, 0.05), (2.85, 3.9, 0.7)),  # noční stolek a batoh
        kvadr(p, (chair['x'] - 0.5, chair['y'] - 0.5, 0.2), (chair['x'] + 0.5, chair['y'] + 0.35, 1.2)), kvadr(p, (0, bed['y'] - 1, 0.35), (bed['x'] + 1.2, bed['y'] + 1, 1.1)), kvadr(p, (couch['x'] - 1.1, couch['y'] - 0.6, 0.2), (couch['x'] + 1.1, couch['y'] + 0.6, 1.2)))
    return np.clip(grime, 0, 1), np.clip(touch, 0, 1), np.clip(max_(touch, free), 0, 1), 1.0


def kridlo(p, n):
    """Křídlo dveří: ruce kolem kliky, boty dole, odřený obvod. Drážky výplní se skoro neodřou."""
    pant = np.array(cast('dveře')['pant'], np.float32); a = room.WALL_ROT + math.radians(room.R['dvere']['otevreno'])
    q = p - pant; along = -(q[:, 0] * math.cos(a) + q[:, 1] * math.sin(a)); w = room.DOOR[1] - room.DOOR[0]; z = p[:, 2]
    local = np.stack([along, np.zeros_like(along), z], 1)
    touch = max_(skvrna(local, (w - 0.09, 0, 1.06), (0.2, 1, 0.24)), skvrna(local, (w, 0, 1.15), (0.1, 1, 0.7)))
    grime = 0.6 * (1 - step(0.05, 0.38, z)) * step(0.42, 0.68, mraky(p * np.array((1, 1, 2), np.float32), 0.12, 31)) + 0.3 * touch * step(0.4, 0.7, mraky(p, 0.05, 32))
    rim = 1 - step(0.012, 0.04, np.minimum(np.minimum(along, w - along), np.minimum(z, room.DOOR[2] - z)))
    return np.clip(grime, 0, 1), touch, touch, 0.25 + 0.65 * rim


def sloz(corner, edge, p, n, extra, small_things):
    """Z naměřených veličin a míst v bytě složí čtyři kanály masky."""
    grime, touch, clean, rub = extra; big = mraky(p, 0.35, 41); mid = mraky(p, 0.07, 43); z = p[:, 2]
    crack, large, open_ = 1 - corner[:, 0], 1 - corner[:, 1], corner[:, 2]; near = step(0.12, 0.6, large)
    # Rohový úhel má zakrytí kolem poloviny. Spáry se zanesou celé, větší kouty nerovnoměrně, drobnosti vedle sebe na polici skoro vůbec.
    dirt = max_(0.9 * step(0.18, 0.75, crack), near * (0.4 + 0.7 * big)) * (0.45 if small_things else 1)
    dirt *= 1 - 0.55 * step(0.5, 2.2, z)  # do výšky se špína nedostane tolik jako k podlaze
    dirt = np.clip(dirt * (0.7 + 0.6 * mid) + grime, 0, 1)
    # Nejvíc se odře to, co je nízko nebo u ruky.
    wear = step(0.06, 0.4, edge) * (0.35 + 0.6 * big + 0.4 * touch + 0.2 * (1 - step(0.1, 0.9, z))) * rub
    dust = step(0.8, 0.97, n[:, 2]) * (1 - 0.85 * step(0.05, 0.4, edge)) * (0.3 + 0.7 * step(0.1, 0.8, open_)) * (0.55 + 0.6 * mid) * (1 - clean)
    dust *= np.where(z < 0.05, 0.12 + 0.88 * step(0.05, 0.5, large), 1)  # na podlaze se drží u zdi a pod nábytkem
    return np.clip(np.stack([dirt, wear * (1 - step(0.25, 0.7, crack)), dust, touch], 1), 0, 1)


def rozsir(edge, mask):
    """Hrana je v atlasu široká jeden bod. O bod ji rozšíří a změkčí, mezera mezi ostrovy na to stačí.
    Co je zakryté úplně, to není hrana, ale drát nebo plech tenčí než měřená hloubka."""
    e = np.where(mask, edge * (1 - step(0.86, 0.96, edge)), 0)
    for axis in (0, 1): e = max_(e, 0.75 * np.roll(e, 1, axis), 0.75 * np.roll(e, -1, axis))
    return e


# ---------------------------------------------------------------- opakovatelná kresba

def kresba(side=1024):
    """Čtverec, který na sebe na všech stranách navazuje. Skvrny a zrno mají průměr přesně v polovině, takže z dálky zmizí a nezesvětlí ani neztmaví. Otisky a škrábance jsou řídké, průměr mají nízko."""
    g = np.random.default_rng(370); f = np.fft.fftfreq(side) * side; r = np.hypot(*np.meshgrid(f, f)); r[0, 0] = 1
    def rada(low, high, slope):
        s = np.fft.fft2(g.standard_normal((side, side))) * r ** -slope * (r >= low) * np.exp(-(r / high) ** 2); return np.fft.ifft2(s).real
    # Rovnoměrné rozložení hodnot: shader pak prahem přesně určí, jakou část plochy skvrny zaberou.
    rovne = lambda a: (np.argsort(np.argsort(a.ravel(), kind='stable')) / (a.size - 1)).reshape(a.shape).astype(np.float32)
    yy, xx = np.mgrid[0:side, 0:side].astype(np.float32); wrap = lambda d: (d + side / 2) % side - side / 2
    smudge, mottle = np.zeros((side, side), np.float32), rovne(rada(12, 90, 1.0))
    # Tahy hadrem: široké oblouky z jemných rovnoběžných čar.
    for _ in range(26):
        x, y, a, R = g.random() * side, g.random() * side, g.random() * 6.283, g.uniform(120, 420)
        dx, dy = wrap(xx - x), wrap(yy - y); q = np.hypot(dx - math.cos(a) * R, dy - math.sin(a) * R) - R; along = -dx * math.sin(a) + dy * math.cos(a)
        lines = 0.6 + 0.4 * np.interp(np.clip(q + 40, 0, 80), np.arange(81), g.random(81)); near = np.clip(3.2 - np.hypot(dx, dy) / 150, 0, 1)
        smudge += g.uniform(0.2, 0.5) * near * lines * np.exp(-(q / g.uniform(14, 34)) ** 2) * np.exp(-(along / g.uniform(60, 130)) ** 2)
    # Otisky prstů: ruka nechá pár nestejně silných, někdy rozmazaných skvrn s papilárními liniemi.
    for _ in range(46):
        x, y, a, drag = g.random() * side, g.random() * side, g.random() * 6.283, g.random() ** 3 * 3
        for k in range(g.integers(1, 5)):
            px_, py_ = x + (k * 33 + g.normal(0, 7)) * math.cos(a) + g.normal(0, 9), y + (k * 33 + g.normal(0, 7)) * math.sin(a) + g.normal(0, 9); b = a + math.pi / 2 + g.normal(0, 0.3); size = g.uniform(0.7, 1.15)
            dx, dy = wrap(xx - px_), wrap(yy - py_); u, v = dx * math.cos(b) + dy * math.sin(b), -dx * math.sin(b) + dy * math.cos(b); d = np.hypot(u / (17 * size) / np.where(u > 0, 1 + drag, 1), v / (12 * size))
            ridges = 0.72 + 0.28 * np.sin(np.hypot(u - 8, v * 1.3) * 2.1); smudge += g.random() ** 1.5 * 0.9 * np.clip(1 - d * 0.75, 0, 1) ** 0.8 * ridges * np.clip(0.4 + 1.4 * mottle, 0, 1)
    smudge = np.clip(smudge, 0, 1.4) / 1.4 * 0.8 + 0.2 * rovne(rada(3, 60, 1.2))
    scratch = np.zeros((side, side), np.float32)
    for _ in range(420):
        x, y, a, L = g.random() * side, g.random() * side, g.normal(0, 0.5) + (g.random() < 0.3) * 1.57, g.uniform(18, 190); bend = g.normal(0, 0.0012); t = np.arange(0, L, 0.5)
        ang = a + bend * t; X, Y = x + np.cumsum(np.cos(ang)) * 0.5, y + np.cumsum(np.sin(ang)) * 0.5; val = g.uniform(0.25, 1) * np.sin(np.pi * t / L) ** 0.4
        fx, fy = np.floor(X), np.floor(Y)
        for ox in (0, 1):
            for oy in (0, 1): np.maximum.at(scratch, ((fy + oy).astype(int) % side, (fx + ox).astype(int) % side), val * (1 - np.abs(X - fx - ox)) * (1 - np.abs(Y - fy - oy)))
    return np.stack([rovne(rada(2, 140, 1.35)), rovne(rada(24, 420, 0.35)), smudge, scratch], 2)


# ---------------------------------------------------------------- celý postup

def uloz(px, path):
    """Uloží čtyři kanály jako PNG. První řádek pole je dole, tak to Blender čeká."""
    h, w, _ = px.shape; img = bpy.data.images.new('výstup', w, h, alpha=True, float_buffer=False); img.colorspace_settings.name = 'Non-Color'; img.alpha_mode = 'CHANNEL_PACKED'
    img.pixels.foreach_set(np.clip(px, 0, 1).astype(np.float32).ravel()); img.filepath_raw = path; img.file_format = 'PNG'; img.save(); bpy.data.images.remove(img)


def dolij(px, mask):
    """Prázdná místa mezi ostrovy doplní sousedy, po třech kanálech, jak to umí bake.fill."""
    return np.concatenate([bake.fill(px[..., :3], mask), bake.fill(np.repeat(px[..., 3:], 3, 2), mask)[..., :1]], 2)


def main():
    known = [*ATLAS, 'kresba']
    if wrong := [a for a in ONLY if a not in known]: raise SystemExit(f'Neznámé: {", ".join(wrong)}. Na výběr je {", ".join(known)}.')
    os.makedirs(OUT, exist_ok=True)
    if 'kresba' in ONLY: uloz(kresba(), os.path.join(OUT, 'kresba.png')); log('uloženo kresba')
    todo = [a for a in ATLAS if a in ONLY]
    if not todo: return
    door = cast('dveře')
    if 'LM' not in door.data.uv_layers:
        bake.write_uv([bake.islands(door)], SIDE_DOOR); bpy.ops.wm.save_mainfile(); log('dveře mají místo v atlasu d')
    scene.setup(SPP, (64, 64)); bpy.context.scene.cycles.use_denoising = False
    # Dveře a židle se hýbou, takže u podlahy a zdí po nich nesmí zůstat kout. Dveře samy nezná nic kolem.
    hidden = lambda g, other: other == 'sklo' or g == 'dveře' or other in ('dveře', 'židle')
    for name in todo:
        side = SIDE_DOOR if name == 'd' else SIDE
        raw = {k: zmer(ATLAS[name], side, k, hidden) for k in ('poloha', 'směr', 'kouty', 'hrany')}; log('změřeno', name)
        mask = np.abs(raw['směr']).sum(2) > 0.5; corner, edge = (bake.denoise(bake.fill(raw[k], mask)) for k in ('kouty', 'hrany'))
        p, n = raw['poloha'][mask], raw['směr'][mask]; px = np.zeros((side, side, 4), np.float32)
        corner, edge, out, part = corner[mask], rozsir(1 - edge[..., 0], mask)[mask], np.empty((len(p), 4), np.float32), 1 << 21
        for i in range(0, len(p), part):  # po částech, jinak by šum nad celým atlasem spolykal několik GB
            c = slice(i, i + part); out[c] = sloz(corner[c], edge[c], p[c], n[c], (kridlo if name == 'd' else mista)(p[c], n[c]), name == 'c')
        px[mask] = out
        uloz(dolij(px, mask), os.path.join(OUT, f'opotrebeni_{name}.png')); log('uloženo', name, 'průměry', out.mean(0).round(3).tolist())


if __name__ == '__main__': main()
