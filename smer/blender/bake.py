"""Spočítá světlo do atlasů a vyveze scénu pro Godot.
Spuštění: blender -b byt.blend -P bake.py -- <složka pro Godot> [vzorků] [strana atlasu]

Světlo se peče ve třech vrstvách (okno, lampy, chodba), aby šlo ve hře zhasínat a střídat den s nocí."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from lib import *
import room, scene

A = sys.argv[sys.argv.index('--') + 1:]
OUT, SPP, SIDE = A[0], int(A[1]) if len(A) > 1 else 256, int(A[2]) if len(A) > 2 else 4096
LAYERS = {'okno': ('obloha', 'paprsky'), 'lampy': ('lampička', 'linka', 'stolní lampa', 'monitor', 'světýlka', 'pokoj', 'stojací lampa'), 'chodba': ('chodba',)}
ATLAS = {'a': ['byt'], 'b': ['podlaha', 'dveře', 'židle', 'hráč', 'Karel'], 'c': ['drobnosti']}
CAM = Vector(room.S['kamera']['poloha']); T0 = time.time()
log = lambda *a: print(f'[{time.time() - T0:6.1f}]', *a, flush=True)


def owner(o):
    """Do které skupiny věc patří. Skupiny se ve hře chovají samostatně."""
    role = o.get('role')
    if role == 'pomocné': return None
    if role == 'sklo': return 'sklo'
    if o.get('bake') == 'none' or role in ('svítí', 'obrazovka', 'ledka'): return 'obrazovka' if role == 'obrazovka' else ('sklenice' if any(m and m.name.startswith('sklenice') for m in o.data.materials) else 'svítí')
    if role == 'podlaha': return 'podlaha'
    p = o
    while p.parent: p = p.parent
    if p.name.startswith('hráč'): return 'hráč'
    if p.name.startswith('Karel'): return 'Karel'
    if p.name.startswith('dveře pant'): return 'dveře'
    if p.name.startswith('židle'): return 'židle'
    return 'byt' if max(o.dimensions) > 0.6 else 'drobnosti'


def density(o, group):
    """Metry na bod světelné mapy: velké plochy hrubší, drobnosti jemnější."""
    d = max(o.dimensions)
    if group in ('hráč', 'Karel'): return 0.0032
    return 0.0058 if d > 2.2 else 0.0046 if d > 0.6 else 0.0034 if d > 0.15 else 0.0028


def join(objs, name):
    """Spojí kopie s přepočtenými souřadnicemi do jedné sítě a zapamatuje si hustotu a pevné ostrovy."""
    ctx = []
    for k, o in enumerate(objs):
        me = o.data.copy()
        if not me.uv_layers: me.uv_layers.new(name='UVMap')
        me.uv_layers[0].name = 'UVMap'
        while len(me.uv_layers) > 1: me.uv_layers.remove(me.uv_layers[-1])
        keep = me.color_attributes.get('Color')
        for c in [c for c in me.color_attributes if c != keep]: me.color_attributes.remove(c)
        me.transform(o.matrix_world)
        if o.matrix_world.determinant() < 0: me.flip_normals()
        a = me.attributes.new('hustota', 'FLOAT', 'FACE'); a.data.foreach_set('value', np.full(len(me.polygons), o['_h'], np.float32))
        a = me.attributes.new('plan', 'INT', 'FACE'); a.data.foreach_set('value', np.full(len(me.polygons), k + 1 if o.get('plan') else 0, np.int32))
        c = bpy.data.objects.new('tmp', me); bpy.context.scene.collection.objects.link(c); ctx.append(c)
    t = ctx[0]
    if len(ctx) > 1:
        with bpy.context.temp_override(active_object=t, object=t, selected_objects=ctx, selected_editable_objects=ctx): bpy.ops.object.join()
    t.name = t.data.name = name
    return t


def islands(o):
    """Rozdělí plochy podle převládajícího směru na souvislé ostrovy a promítne je na rovinu."""
    me = o.data; nf, nl = len(me.polygons), len(me.loops)
    get = lambda coll, attr, n, dt: (lambda a: (coll.foreach_get(attr, a), a)[1])(np.empty(n, dt))
    nrm = get(me.polygons, 'normal', nf * 3, np.float32).reshape(-1, 3); ctr = get(me.polygons, 'center', nf * 3, np.float32).reshape(-1, 3)
    tot = get(me.polygons, 'loop_total', nf, np.int32); lv = get(me.loops, 'vertex_index', nl, np.int32); le = get(me.loops, 'edge_index', nl, np.int32)
    co = get(me.vertices, 'co', len(me.vertices) * 3, np.float32).reshape(-1, 3)
    h = get(me.attributes['hustota'].data, 'value', nf, np.float32); plan = get(me.attributes['plan'].data, 'value', nf, np.int32)
    lf = np.repeat(np.arange(nf), tot)
    axes = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], np.float32)
    score = nrm @ axes.T; lab = score.argmax(1); lab[plan > 0] = 4
    order = np.argsort(le, kind='stable'); e, f = le[order], lf[order]
    pair = np.flatnonzero(e[1:] == e[:-1]); fa, fb = f[pair], f[pair + 1]
    # Drobné skvrny přebarvit podle sousedů, ať látka nemá tisíce ostrovů.
    for _ in range(6):
        votes = np.zeros((nf, 6), np.float32)
        np.add.at(votes, (fa, lab[fb]), 1); np.add.at(votes, (fb, lab[fa]), 1); votes[np.arange(nf), lab] += 0.6
        votes[score < 0.3] = -1
        new = votes.argmax(1); ok = votes.max(1) > 0; lab = np.where(ok & (plan == 0), new, lab)
    U, V = np.array([1, 1, 0, 0, 0, 0]), np.array([2, 2, 2, 2, 1, 1]); p = co[lv]

    def pieces(key):
        parent = list(range(nf))
        def find(a):
            while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
            return a
        same = (key[fa] == key[fb]) | ((plan[fa] > 0) & (plan[fa] == plan[fb]))
        for a, b in zip(fa[same].tolist(), fb[same].tolist()):
            ra, rb = find(a), find(b)
            if ra != rb: parent[rb] = ra
        first = {}
        for k in np.flatnonzero(plan).tolist():       # podlaha a koberec zůstávají v jednom kuse
            r = find(k); q = first.setdefault(int(plan[k]), r)
            if q != r: parent[r] = q
        _, isl = np.unique(np.array([find(k) for k in range(nf)]), return_inverse=True)
        return isl

    # Ohnutý rukáv se do roviny promítne dvakrát přes sebe. Spodní vrstva dostane vlastní ostrov, jinak by se vrstvám slilo světlo.
    layer = np.zeros(nf, np.int64); steep = np.clip(score[np.arange(nf), lab], 0.2, 1); steep = np.sqrt(1 - steep ** 2) / steep
    for _ in range(4):
        isl = pieces(lab + 6 * layer); ll = lab[lf]; cell = 1.5 * h[lf]
        q = p * 0.75 + ctr[lf] * 0.25; r = np.arange(nl); depth = (q * axes[ll]).sum(1)
        cu, cv = np.floor(q[r, U[ll]] / cell).astype(np.int64) + 8192, np.floor(q[r, V[ll]] / cell).astype(np.int64) + 8192
        _, inv = np.unique(isl[lf].astype(np.int64) << 30 | cu << 15 | cv, return_inverse=True)
        top = np.full(inv.max() + 1, -1e9, np.float32); np.maximum.at(top, inv, depth)
        bad = np.zeros(nf, bool); bad[lf[(top[inv] - depth) > 1.6 * cell * steep[lf] + 0.0035]] = True; bad &= plan == 0
        if not bad.any(): break
        layer[bad] += 1
    isl = pieces(lab + 6 * layer); n = isl.max() + 1
    # Plochy odvrácené od kamery stačí hrubě.
    view = ctr - np.array(CAM, np.float32); view /= np.linalg.norm(view, axis=1, keepdims=True)
    away = (nrm * view).sum(1); w = np.zeros(n); np.add.at(w, isl, 1); aw = np.zeros(n); np.add.at(aw, isl, away); aw /= w
    hi = np.zeros(n, np.float32); np.maximum.at(hi, isl, h); hi *= np.where(aw > 0.45, 3.2, np.where(aw > 0.2, 1.7, 1.0))
    li = isl[lf]; ll = lab[lf]
    uv = np.stack([p[np.arange(nl), U[ll]], p[np.arange(nl), V[ll]]], 1) / hi[li][:, None]
    lo = np.full((n, 2), 1e9); np.minimum.at(lo, li, uv); up = np.full((n, 2), -1e9); np.maximum.at(up, li, uv)
    return dict(obj=o, uv=uv - lo[li], li=li, size=up - lo, n=n)


def pack(parts, side, pad=2):
    """Police seřazené podle výšky. Vrací měřítko, při kterém se vše vejde, a umístění."""
    size = np.concatenate([p['size'] for p in parts]); k = 1.0
    while True:
        s = np.ceil(size * k) + 1 + pad * 2; swap = s[:, 1] > s[:, 0]; s2 = np.where(swap[:, None], s[:, ::-1], s)
        order = np.lexsort((-s2[:, 0], -s2[:, 1])); pos = np.zeros_like(s2); x = y = row = 0.0; ok = s2[:, 0].max() <= side
        for i in order.tolist():
            w, h = s2[i]
            if x + w > side: x = 0; y += row; row = 0
            if row == 0: row = h
            pos[i] = (x, y); x += w
        if ok and y + row <= side: return k, pos + pad + 0.5, swap
        k *= 0.96 if not ok or y + row > side * 1.12 else 0.985


def write_uv(parts, side):
    k, pos, swap = pack(parts, side); base = 0
    for p in parts:
        i = p['li'] + base; uv = p['uv'] * k; uv = np.where(swap[i][:, None], uv[:, ::-1], uv); uv = (uv + pos[i]) / side
        me = p['obj'].data; lay = me.uv_layers.new(name='LM'); lay.data.foreach_set('uv', uv.astype(np.float32).ravel()); me.uv_layers.active = lay; base += p['n']
    return k


def bake(objs, img):
    s = bpy.context.scene
    mats = {m for o in objs for m in o.data.materials if m}
    for m in mats:
        nt = m.node_tree; n = nt.nodes.get('PEČENÍ') or nt.nodes.new('ShaderNodeTexImage'); n.name = 'PEČENÍ'; n.image = img
        # Bez výslovné mapy by si textury při pečení braly souřadnice z atlasu světla.
        for q in list(nt.nodes):
            if q.type == 'NORMAL_MAP': q.uv_map = 'UVMap'
            if q.type == 'TEX_IMAGE' and q != n and not q.inputs['Vector'].is_linked:
                u = nt.nodes.new('ShaderNodeUVMap'); u.uv_map = 'UVMap'; nt.links.new(u.outputs['UV'], q.inputs['Vector'])
        for q in nt.nodes: q.select = False
        n.select = True; nt.nodes.active = n
    for o in bpy.context.view_layer.objects: o.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    s.render.bake.use_pass_direct = s.render.bake.use_pass_indirect = True; s.render.bake.use_pass_color = False
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=3, margin_type='EXTEND', use_clear=True, uv_layer='LM')


def denoise(px):
    """Open Image Denoise, filtr určený pro světelné mapy."""
    import ctypes as C
    L = C.CDLL('libOpenImageDenoise.so.2'); P, S, I = C.c_void_p, C.c_size_t, C.c_int
    for fn, res, args in (('oidnNewDevice', P, [I]), ('oidnCommitDevice', None, [P]), ('oidnNewFilter', P, [P, C.c_char_p]), ('oidnSetSharedFilterImage', None, [P, C.c_char_p, P, I, S, S, S, S, S]), ('oidnSetFilterBool', None, [P, C.c_char_p, C.c_bool]), ('oidnCommitFilter', None, [P]), ('oidnExecuteFilter', None, [P]), ('oidnGetDeviceError', I, [P, C.POINTER(C.c_char_p)]), ('oidnReleaseFilter', None, [P]), ('oidnReleaseDevice', None, [P])):
        f = getattr(L, fn); f.restype = res; f.argtypes = args
    h, w, _ = px.shape; src = np.ascontiguousarray(px, np.float32); dst = np.zeros_like(src)
    d = L.oidnNewDevice(1); L.oidnCommitDevice(d); f = L.oidnNewFilter(d, b'RTLightmap')
    L.oidnSetSharedFilterImage(f, b'color', src.ctypes.data, 3, w, h, 0, 0, 0); L.oidnSetSharedFilterImage(f, b'output', dst.ctypes.data, 3, w, h, 0, 0, 0)
    L.oidnSetFilterBool(f, b'directional', False); L.oidnCommitFilter(f); L.oidnExecuteFilter(f)
    msg = C.c_char_p(); err = L.oidnGetDeviceError(d, C.byref(msg)); L.oidnReleaseFilter(f); L.oidnReleaseDevice(d)
    if err: raise RuntimeError(msg.value.decode())
    return dst


def fill(px, mask):
    """Dolije prázdná místa atlasu světlem ze sousedních ostrovů. Jinak by odšumění bralo malé ostrovy v černé jako šum a smazalo je."""
    levels = [(px * mask[..., None], mask.astype(np.float32))]
    while levels[-1][1].shape[0] > 2:
        c, w = levels[-1]; h = c.shape[0] // 2
        levels.append((c.reshape(h, 2, h, 2, 3).sum((1, 3)), w.reshape(h, 2, h, 2).sum((1, 3))))
    c, w = levels[-1]; up = c / np.maximum(w, 1e-6)[..., None]
    for c, w in levels[-2::-1]:
        up = up.repeat(2, 0).repeat(2, 1); up = np.where((w > 0)[..., None], c / np.maximum(w, 1e-6)[..., None], up)
    return up


def strands(o, px, cell=0.008, keep=(0.55, 1.6)):
    """Vyhladí světlo ve vlasech a vousech. Pramen má v atlase pár bodů, takže by sousední prameny náhodně svítily a zhasínaly.
    Světlo se zprůměruje v prostoru kolem hlavy a z původního zůstane jen mírný rozdíl mezi prameny."""
    me = o.data; side = px.shape[0]; hair = [i for i, m in enumerate(me.materials) if m and any(k in m.name for k in ('vlasy', 'vousy'))]
    me.calc_loop_triangles(); nt = len(me.loop_triangles); tl = np.empty(nt * 3, np.int32); tm = np.empty(nt, np.int32); tv = np.empty(nt * 3, np.int32)
    me.loop_triangles.foreach_get('loops', tl); me.loop_triangles.foreach_get('material_index', tm); me.loop_triangles.foreach_get('vertices', tv)
    pick = np.isin(tm, hair)
    if not pick.any(): return px
    uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['LM'].data.foreach_get('uv', uv); co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co)
    uv = uv.reshape(-1, 2)[tl.reshape(-1, 3)[pick]] * side; co = co.reshape(-1, 3)[tv.reshape(-1, 3)[pick]]
    # Každý trojúhelník se pokryje hustou sítí vzorků, každý vzorek zná své místo v prostoru i bod v atlase.
    n = int(min(24, np.ceil(np.linalg.norm(uv - uv[:, [1, 2, 0]], axis=2).max()) * 1.5 + 1)); g = [(a / n, b / n) for a in range(n + 1) for b in range(n + 1 - a)]
    w = np.array([(a, b, 1 - a - b) for a, b in g], np.float32); P = np.einsum('sk,tkd->tsd', w, co).reshape(-1, 3); T = np.einsum('sk,tkd->tsd', w, uv).reshape(-1, 2)
    ij = np.clip(np.floor(T).astype(np.int64), 0, side - 1); key, first = np.unique(ij[:, 1] * side + ij[:, 0], return_index=True); P = P[first]; y, x = key // side, key % side
    val = px[y, x]; lum = val.mean(1); val = val * np.minimum(1, np.percentile(lum, 97) / np.maximum(lum, 1e-6))[:, None]
    lo = P.min(0) - cell * 4; c = np.floor((P - lo) / cell).astype(int); dim = c.max(0) + 5; S = np.zeros((*dim, 3)); W = np.zeros(dim)
    np.add.at(S, tuple(c.T), val); np.add.at(W, tuple(c.T), 1)
    for _ in range(3):
        for ax in range(3): S = (np.roll(S, 1, ax) + S * 2 + np.roll(S, -1, ax)) / 4; W = (np.roll(W, 1, ax) + W * 2 + np.roll(W, -1, ax)) / 4
    # Trojlineární čtení, aby na vlasech nebyly vidět hranice buněk.
    f = (P - lo) / cell - 0.5; b = np.floor(f).astype(int); f -= b; out = np.zeros_like(val, np.float64); ww = np.zeros(len(P))
    for d in np.ndindex(2, 2, 2):
        q = np.prod(np.where(np.array(d), f, 1 - f), axis=1); at = tuple((b + d).T); out += S[at] * q[:, None]; ww += W[at] * q
    out /= np.maximum(ww, 1e-9)[:, None]; ratio = np.clip(val.mean(1) / np.maximum(out.mean(1), 1e-6), *keep) ** 0.5
    new = np.zeros_like(px); have = np.zeros(px.shape[:2], np.float32); new[y, x] = out * ratio[:, None]; have[y, x] = 1
    # Okraj o jeden bod navíc, protože hra při čtení mísí sousední body.
    num = sum(np.roll(new, (a, b_), (0, 1)) for a in (-1, 0, 1) for b_ in (-1, 0, 1)); den = sum(np.roll(have, (a, b_), (0, 1)) for a in (-1, 0, 1) for b_ in (-1, 0, 1))
    rim = (den > 0) & (have == 0); px = px.copy(); px[have > 0] = new[have > 0]; px[rim] = num[rim] / den[rim][:, None]
    return px


def main():
    os.makedirs(OUT, exist_ok=True)
    groups = {}
    src = [o for o in bpy.data.objects if o.type == 'MESH' and len(o.data.polygons)]
    for o in src:
        g = owner(o)
        if g is None: continue
        o['_h'] = density(o, g); groups.setdefault(g, []).append(o)
    log({g: len(v) for g, v in groups.items()})
    joined = {g: join(v, g) for g, v in groups.items()}
    for o in src:
        if owner(o) is not None: bpy.data.objects.remove(o)
    for o in [o for o in bpy.data.objects if o.type == 'EMPTY']: bpy.data.objects.remove(o)
    for g, o in joined.items(): o.name = o.data.name = g
    for g in ('sklo',): joined[g].visible_shadow = joined[g].visible_diffuse = False
    if 'sklenice' in joined: joined['sklenice'].visible_shadow = False
    log('spojeno', {g: len(o.data.polygons) for g, o in joined.items()})
    atlas = ATLAS
    for name, gs in atlas.items():
        parts = [islands(joined[g]) for g in gs]; k = write_uv(parts, SIDE); log('atlas', name, 'ostrovů', sum(p['n'] for p in parts), 'měřítko', round(k, 3))
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(DATA, 'blend', 'byt-lm.blend'))
    scene.setup(SPP, (64, 64)); s = bpy.context.scene; s.cycles.use_denoising = False; s.cycles.diffuse_bounces = 6; s.cycles.max_bounces = 8
    lamps = [o for o in bpy.data.objects if o.type == 'LIGHT']; bg = s.world.node_tree.nodes['Background']; sky = bg.inputs['Strength'].default_value
    glow = [(n.inputs['Emission Strength'], n.inputs['Emission Strength'].default_value) for m in bpy.data.materials if m.node_tree for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED' and n.inputs['Emission Strength'].default_value > 0]
    for name, gs in atlas.items():
        raw = {}
        for layer, names in LAYERS.items():
            for o in lamps: o.hide_render = o.name.split('.')[0] not in names
            bg.inputs['Strength'].default_value = sky if layer == 'okno' else 0
            for inp, v in glow: inp.default_value = v if layer == 'lampy' else 0
            img = bpy.data.images.new(f'svetlo_{layer}_{name}', SIDE, SIDE, alpha=False, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
            bake([joined[g] for g in gs], img)
            px = np.empty(SIDE * SIDE * 4, np.float32); img.pixels.foreach_get(px); raw[layer] = px.reshape(SIDE, SIDE, 4)[..., :3].copy(); bpy.data.images.remove(img); log('upečeno', layer, name)
        mask = sum(r.sum(2) for r in raw.values()) > 0
        for layer, r in raw.items():
            img = bpy.data.images.new('výstup', SIDE, SIDE, alpha=False, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
            px = np.ones((SIDE, SIDE, 4), np.float32); clean = np.maximum(denoise(fill(r, mask)), 0)
            for g in gs:
                if g in ('hráč', 'Karel'): clean = strands(joined[g], clean)
            px[..., :3] = clean; img.pixels.foreach_set(px.ravel()); img.update()
            q = s.render.image_settings; q.file_format = 'OPEN_EXR'; q.color_depth = '16'; q.exr_codec = 'ZIP'; q.color_mode = 'RGB'
            img.save_render(os.path.join(DATA, 'svetlo', f'{layer}_{name}.exr'), scene=s); bpy.data.images.remove(img)
        log('uloženo', name, 'využití', round(float(mask.mean()), 3))
    for inp, v in glow: inp.default_value = v


if __name__ == '__main__': os.makedirs(os.path.join(DATA, 'svetlo'), exist_ok=True); main()
