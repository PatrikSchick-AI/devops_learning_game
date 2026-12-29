"""Spočítá světlo do atlasů. Scénu s připravenými atlasy uloží do .dilna/blend/byt-lm.blend a světlo do .dilna/svetlo, odtud je vyveze export.py.
Spuštění: blender -b byt.blend -P bake.py -- [vzorků] [strana atlasu] [jen tyhle atlasy, třeba objem]
Na rychlou zkoušku stačí 4 1024, do menšího atlasu se ostrovy nevejdou.

Světlo se peče ve třech vrstvách (okno, lampy, chodba), aby šlo ve hře zhasínat a střídat den s nocí.
Postavy v něm nejsou, ve hře chodí. Světlo na nich a na dveřích se čte z objemu (objem.py)."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from lib import *
import room, scene, objem

A = sys.argv[sys.argv.index('--') + 1:]
SPP, SIDE = int(A[0]) if A else 256, int(A[1]) if len(A) > 1 else 4096
LAYERS = {'okno': ('obloha', 'paprsky'), 'lampy': ('lampička', 'linka', 'stolní lampa', 'monitor', 'světýlka', 'pokoj', 'stojací lampa'), 'chodba': ('chodba',)}
ATLAS = {'objem': ['objem'], 'a': ['byt'], 'b': ['podlaha', 'židle', 'chodba'], 'c': ['drobnosti']}
ONLY = A[2:] or list(ATLAS)
CAM = Vector(room.S['kamera']['poloha']); T0 = time.time()
log = lambda *a: print(f'[{time.time() - T0:6.1f}]', *a, flush=True)


def root(o):
    while o.parent: o = o.parent
    return o.name


def owner(o):
    """Do které skupiny věc patří. Skupiny se ve hře chovají samostatně."""
    role = o.get('role')
    if role == 'pomocné': return None
    if role == 'sklo': return 'sklo'
    if o.get('bake') == 'none' or role in ('svítí', 'obrazovka', 'ledka'): return 'obrazovka' if role == 'obrazovka' else ('sklenice' if any(m and m.name.startswith('sklenice') for m in o.data.materials) else 'svítí')
    if role == 'podlaha': return 'podlaha'
    if root(o).startswith('dveře pant'): return 'dveře'
    if root(o).startswith('židle'): return 'židle'
    # Chodba je zvlášť, protože v ní svítí i za zavřenými dveřmi.
    # Zeď s dveřmi začíná v rohu D0. Nalevo od něj je i za její rovinou ještě byt (kout s regálem u okna).
    stred = o.matrix_world @ (sum((Vector(c) for c in o.bound_box), Vector()) / 8)
    if (stred - room.D0).dot(room.DN) < -0.1 and stred.x > room.D0.x + 0.05: return 'chodba'
    return 'byt' if max(o.dimensions) > 0.6 else 'drobnosti'


def density(o):
    """Metry na bod světelné mapy: velké plochy hrubší, drobnosti jemnější."""
    d = max(o.dimensions)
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


def get(coll, attr, n, dt):
    """Jedna vlastnost všech bodů, hran nebo ploch najednou jako pole."""
    a = np.empty(n, dt); coll.foreach_get(attr, a); return a


def islands(o):
    """Rozdělí plochy podle převládajícího směru na souvislé ostrovy a promítne je na rovinu."""
    me = o.data; nf, nl = len(me.polygons), len(me.loops)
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
    if (side // (2 * pad + 2)) ** 2 < len(size): raise ValueError(f'do atlasu {side} × {side} se {len(size)} ostrovů nevejde')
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


def bake(objs, img, margin=3, passes={'DIRECT', 'INDIRECT'}):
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
    bpy.ops.object.bake(type='DIFFUSE', pass_filter=passes, margin=margin, margin_type='EXTEND', use_clear=True, uv_layer='LM')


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


def save(px, path):
    """Uloží světlo jako EXR s poloviční přesností. První řádek pole je dole."""
    h, w, channels = px.shape; img = bpy.data.images.new('výstup', w, h, alpha=False, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
    full = np.ones((h, w, 4), np.float32); full[..., :channels] = px; img.pixels.foreach_set(full.ravel()); img.update()
    q = bpy.context.scene.render.image_settings; q.file_format = 'OPEN_EXR'; q.color_depth = '16'; q.exr_codec = 'ZIP'; q.color_mode = 'RGBA' if channels == 4 else 'RGB'
    img.save_render(path, scene=bpy.context.scene); bpy.data.images.remove(img)


def main():
    groups = {}
    src = [o for o in bpy.data.objects if o.type == 'MESH' and len(o.data.polygons)]
    for o in src:
        g = owner(o)
        if g is None: continue
        o['_h'] = density(o); groups.setdefault(g, []).append(o)
    log({g: len(v) for g, v in groups.items()})
    joined = {g: join(v, g) for g, v in groups.items()}
    for o in src:
        if owner(o) is not None: bpy.data.objects.remove(o)
    joined['dveře']['pant'] = bpy.data.objects['dveře pant'].matrix_world.translation
    for o in [o for o in bpy.data.objects if o.type == 'EMPTY']: bpy.data.objects.remove(o)
    for g, o in joined.items(): o.name = o.data.name = g
    for g in ('sklo',): joined[g].visible_shadow = joined[g].visible_diffuse = False
    if 'sklenice' in joined: joined['sklenice'].visible_shadow = False
    log('spojeno', {g: len(o.data.polygons) for g, o in joined.items()})
    for name, gs in ATLAS.items():
        if name == 'objem': continue
        parts = [islands(joined[g]) for g in gs]; k = write_uv(parts, SIDE); log('atlas', name, 'ostrovů', sum(p['n'] for p in parts), 'měřítko', round(k, 3))
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(DATA, 'blend', 'byt-lm.blend'))
    if 'objem' in ONLY: free = objem.volno(); log('mřížka objemu'); joined['objem'] = objem.teliska(1024)
    scene.setup(SPP, (64, 64)); s = bpy.context.scene; s.cycles.use_denoising = False; s.cycles.diffuse_bounces = 6; s.cycles.max_bounces = 8
    lamps = [o for o in bpy.data.objects if o.type == 'LIGHT']; bg = s.world.node_tree.nodes['Background']; sky = bg.inputs['Strength'].default_value
    glow = [(n.inputs['Emission Strength'], n.inputs['Emission Strength'].default_value) for m in bpy.data.materials if m.node_tree for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED' and n.inputs['Emission Strength'].default_value > 0]
    for name in ONLY:
        gs = ATLAS[name]; raw = {}; probes = name == 'objem'; side = 1024 if probes else SIDE; s.cycles.samples = SPP * 8 if probes else SPP
        for layer, names in (LAYERS | objem.PRIMO if probes else LAYERS).items():
            for o in lamps: o.hide_render = o.name.split('.')[0] not in names
            # Křídlo dveří se otáčí, jeho stín proto patří jen ke světlu z chodby, které se zavřením dveří zmizí.
            joined['dveře'].hide_render = layer != 'chodba'
            bg.inputs['Strength'].default_value = sky if layer == 'okno' else 0
            for inp, v in glow: inp.default_value = v if layer == 'lampy' else 0
            img = bpy.data.images.new(f'svetlo_{layer}_{name}', side, side, alpha=False, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
            bake([joined[g] for g in gs], img, *((0, {'DIRECT'}) if layer in objem.PRIMO else (0,) if probes else ()))
            px = np.empty(side * side * 4, np.float32); img.pixels.foreach_get(px); raw[layer] = px.reshape(side, side, 4)[..., :3].copy(); bpy.data.images.remove(img); log('upečeno', layer, name)
        to = os.path.join(DATA, 'svetlo')
        if probes:
            save(objem.sloz(raw, free)[::-1], os.path.join(to, 'objem.exr')); json.dump(objem.popis(), open(os.path.join(to, 'objem.json'), 'w'))
            log('uloženo objem'); continue
        mask = sum(r.sum(2) for r in raw.values()) > 0
        for layer, r in raw.items(): save(np.maximum(denoise(fill(r, mask)), 0), os.path.join(to, f'{layer}_{name}.exr'))
        log('uloženo', name, 'využití', round(float(mask.mean()), 3))
    for inp, v in glow: inp.default_value = v


if __name__ == '__main__': os.makedirs(os.path.join(DATA, 'svetlo'), exist_ok=True); main()
