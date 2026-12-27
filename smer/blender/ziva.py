"""Živé postavy: těla a oblečení z people.py navázané na kostru, s pohyby z pohyby.py. Výstup je hrac.glb, karel.glb a popis povrchů.

Spuštění: blender -b -P ziva.py -- <složka podklady/postavy> [hrac] [karel]
Ladění pohybů bez nové stavby těl: přidat na konec slovo „pohyby“ (těla se vezmou z .dilna/blend/ziva-*.blend).

Oblečení se skládá do záhybů ve volném postoji, který se pak přesně vrátí do klidové pózy kostry. V tom postoji proto vypadá stejně jako v Blenderu."""
import sys, os, json, gzip, re, shutil, unicodedata
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mathutils.interpolate import poly_3d_calc
from mathutils.bvhtree import BVHTree
from people import *

WHO = {'hrac': 'hráč', 'karel': 'Karel'}
SIDE = 2048                       # nejdelší strana textury
SPEED = 1.1                       # m/s, stejná hodnota je v godot/postavy/postava.gd


def slug(s):
    return re.sub(r'[^a-z0-9]+', '_', unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()).strip('_')


# ---------------------------------------------------------------- váhy

def read_w(o, bones):
    """Váhy bodů jako tabulka body × kosti, nejvýš čtyři kosti na bod (víc hra neumí)."""
    idx = {g.index: bones.index(g.name) for g in o.vertex_groups if g.name in bones}; W = np.zeros((len(o.data.vertices), len(bones)))
    for v in o.data.vertices:
        for g in v.groups:
            if g.group in idx: W[v.index, idx[g.group]] = g.weight
    return four(W)


def four(W):
    W = np.where(W >= np.sort(W, 1)[:, -4:-3], W, 0); s = W.sum(1, keepdims=True); assert (s > 0).all(), 'bod bez kosti'
    return W / s


def write_w(o, W, bones):
    o.vertex_groups.clear()
    for j in np.flatnonzero(W.any(0)):
        g = o.vertex_groups.new(name=bones[j])
        for i in np.flatnonzero(W[:, j]): g.add([int(i)], float(W[i, j]), 'REPLACE')


def borrow(o, src, W):
    """Váhy podle nejbližšího místa na zdrojové síti."""
    me = src.data; co = [v.co for v in me.vertices]; t = BVHTree.FromPolygons(co, [p.vertices for p in me.polygons]); out = np.zeros((len(o.data.vertices), W.shape[1]))
    for v in o.data.vertices:
        loc, _, i, _ = t.find_nearest(v.co); vs = me.polygons[i].vertices
        for k, w in zip(vs, poly_3d_calc([co[k] for k in vs], loc)): out[v.index] += W[k] * max(0.0, w)
    return out


def merge(W, bones, table):
    """Přesune váhu kostí na jiné: {odkud: (kam, podíl)}."""
    W = W.copy()
    for a, (b, k) in table.items(): i, j = bones.index(a), bones.index(b); W[:, j] += W[:, i] * k; W[:, i] *= 1 - k
    return W


def unpose(co, W, rest, bones):
    """Vrátí body z pózy do klidové polohy kostry: přesný opak toho, co pak s nimi udělá kostra ve hře."""
    M = np.einsum('ij,jkl->ikl', W, np.array([np.array(rest[b]) for b in bones])); h = np.concatenate([co, np.ones((len(co), 1))], 1)
    return np.einsum('ikl,il->ik', np.linalg.inv(M), h)[:, :3]


# ---------------------------------------------------------------- tělo

def relax(rig):
    """Volný postoj s rukama mírně od těla."""
    for side, sx in (('l', 1), ('r', -1)):
        s = rig.pose.bones[f'upperarm_{side}'].head
        reach(rig, (f'upperarm_{side}', f'lowerarm_{side}'), s + Vector((sx * 0.17, -0.075, -0.46)), s + Vector((sx * 0.6, 0.8, -0.3))); orient(rig, side, (-sx * 0.10, -0.22, -1), (-sx, 0.15, 0)); curl(rig, side, (10, 13, 15, 17), thumb=(2, 6))


def face(name, body):
    """Posuny bodů obličeje z cílového tvaru MakeHuman, v metrech a osách Blenderu."""
    _, TS, _ = services(); d = {}
    for t in name:
        for line in gzip.open(TS.target_full_path(t), 'rt'):
            if line.strip() and not line.startswith('#'): i, x, y, z = line.split(); d[int(i)] = d.get(int(i), Vector()) + Vector((float(x), -float(z), float(y))) * 0.1
    return d


SHAPES = {'mrk': ('eye-left-closure', 'eye-right-closure'), 'usta': ('mouth-open',)}


def attribute(o, name, values):
    a = o.data.attributes.new(name, 'FLOAT_VECTOR', 'POINT'); a.data.foreach_set('vector', np.asarray(values, np.float32).ravel())


def build(who):
    """Postaví postavu ve volném postoji a vrátí kostru a díly navázané na kosti v klidové póze."""
    name = WHO[who]; rig, parts, shoes = spawn(name)
    if who == 'karel': fit_karel(parts)
    body = parts['tělo']; n = body.data.attributes.new('puvod', 'INT', 'POINT'); n.data.foreach_set('value', range(len(body.data.vertices)))
    shapes = {k: face(v, body) for k, v in SHAPES.items()}
    relax(rig); wrists = [rig.pose.bones[f'hand_{s}'].head.copy() for s in 'lr']; rest = frames(rig)
    live = rig.copy(); live.data = rig.data.copy(); collect('postavy').objects.link(live); live.name = live.data.name = who
    for pb in live.pose.bones: pb.matrix_basis = Matrix()
    bones = [b.name for b in live.data.bones]
    out, solid = freeze(rig, parts); full = bpy.data.objects.new('celé tělo', out['tělo'].data.copy()); full_w = read_w(full, bones)
    skin(out, name, rest); (wear_player if who == 'hrac' else wear_karel)(out, solid, rest, shoes, wrists)
    head = lambda o: np.eye(len(bones))[[bones.index('head')] * len(o.data.vertices)]; back = lambda o: np.eye(len(bones))[[bones.index('spine_03')] * len(o.data.vertices)]
    torso = out['mikina' if who == 'hrac' else 'bunda']; torso_w = read_w(torso, bones); calm = {'head': ('spine_03', 1), 'neck_01': ('spine_03', 0.8)}
    how = {'oči': head, 'zuby': head, 'vlasy': head, 'kštice': head, 'čepice': head, 'eyebrows': head, 'eyelashes': head, 'sluchátka': back, 'batoh': back,
           'vousy': lambda o: borrow(o, full, full_w), 'kapuce': lambda o: merge(borrow(o, torso, torso_w), bones, calm), 'tkanice': lambda o: borrow(o, torso, torso_w),
           'popruh': lambda o: merge(borrow(o, torso, torso_w), bones, {**calm, 'pelvis': ('spine_03', 1), 'spine_01': ('spine_03', 1), 'spine_02': ('spine_03', 1)}), 'tenisky': lambda o: merge(borrow(o, full, full_w), bones, {'calf_l': ('foot_l', 1), 'calf_r': ('foot_r', 1)})}
    done = {}
    for key, objs in out.items():
        for o in objs if isinstance(objs, list) else [objs]:
            kind = 'popruh' if o.name.startswith('popruh') else key; W = four(how[kind](o)) if kind in how else read_w(o, bones)
            me = o.data; co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
            if kind in ('tělo', 'eyelashes', 'vousy'):
                for s, d in shapes.items(): attribute(o, s, follow_face(o, full, d, kind))
            me.vertices.foreach_set('co', unpose(co, W, rest, bones).ravel()); write_w(o, W, bones); me.update(); done.setdefault(kind, []).append(o)
    bpy.data.objects.remove(full)
    return live, done


def follow_face(o, full, d, kind):
    """Posun každého bodu dílu: kůže má svůj, řasy a vousy si ho vezmou od nejbližší kůže."""
    if kind == 'tělo': return [d.get(a.value, Vector()) for a in o.data.attributes['puvod'].data]
    from mathutils.kdtree import KDTree
    ids = [a.value for a in full.data.attributes['puvod'].data]; t = KDTree(len(ids))
    for i, v in enumerate(full.data.vertices): t.insert(v.co, i)
    t.balance(); r = []
    for v in o.data.vertices:
        near = t.find_n(v.co, 3); w = [1 / (x[2] + 1e-4) for x in near]; r.append(sum((d.get(ids[x[1]], Vector()) * k for x, k in zip(near, w)), Vector()) / sum(w))
    return r


def join(name, objs, rig, shapes=()):
    """Spojí díly do jedné sítě na kostře. Tvary obličeje se do té doby drží jako vlastnost bodů."""
    for o in objs:
        me = o.data; uv = (me.uv_layers.active or me.uv_layers.new(name='UVMap')).name
        for l in [l.name for l in me.uv_layers if l.name != uv]: me.uv_layers.remove(me.uv_layers[l])
        me.uv_layers[0].name = 'UVMap'
        if 'Color' not in me.color_attributes:
            for c in [c.name for c in me.color_attributes]: me.color_attributes.remove(me.color_attributes[c])
            c = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER'); c.data.foreach_set('color', np.ones(len(me.loops) * 4, np.float32))
        o.parent = None
    a = objs[0]
    with bpy.context.temp_override(active_object=a, object=a, selected_objects=objs, selected_editable_objects=objs): bpy.ops.object.join()
    a.name = a.data.name = name; me = a.data
    if shapes:
        a.shape_key_add(name='Basis'); co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co)
        for s in shapes:
            d = np.empty_like(co); me.attributes[s].data.foreach_get('vector', d); k = a.shape_key_add(name=s); k.value = 0; k.data.foreach_set('co', co + d)
    for x in [x.name for x in me.attributes if x.name in ('puvod', *SHAPES)]: me.attributes.remove(me.attributes[x])
    a.parent = rig; m = a.modifiers.new('kostra', 'ARMATURE'); m.object = rig
    return a


def shade_self(rig, rays=40, far=0.30):
    """Zastínění tělem samotným (podpaží, kapuce, pod bradou) do průhlednosti barvy vrcholů, čte ho ziva.gd.
    Počítá se ve volném postoji, aby ruce nedělaly stín do boků. Nejtmavší je 0.3: v jiné póze se záhyb může otevřít."""
    relax(rig); objs = [o for o in rig.children if o.name in ('telo', 'obleceni')]; dg = bpy.context.evaluated_depsgraph_get(); V, N, F, first = [], [], [], []
    for o in objs:
        me = o.evaluated_get(dg).to_mesh(); first.append(len(V)); k = len(V); F += [[i + k for i in p.vertices] for p in me.polygons]; V += [v.co.copy() for v in me.vertices]; N += [v.normal.copy() for v in me.vertices]
    tree_ = BVHTree.FromPolygons(V, F); g = math.pi * (3 - math.sqrt(5)); dome = [Vector((math.sqrt(u) * math.cos(i * g), math.sqrt(u) * math.sin(i * g), math.sqrt(1 - u))) for i in range(rays) for u in [(i + 0.5) / rays]]; light = np.empty(len(V))
    for i, (v, n) in enumerate(zip(V, N)):
        q = n.to_track_quat('Z', 'Y'); at = v + n * 0.004; lost = 0
        for d in dome:
            t = tree_.ray_cast(at, q @ d, far)[3]
            if t is not None: lost += 1 - t / far
        light[i] = 1 - lost / rays
    for o, a in zip(objs, first):
        me = o.data; x = light[a:a + len(me.vertices)]; e = np.empty(len(me.edges) * 2, int); me.edges.foreach_get('vertices', e); e = e.reshape(-1, 2); s, c = x.copy(), np.ones(len(x))
        for i, j in ((0, 1), (1, 0)): np.add.at(s, e[:, i], x[e[:, j]]); np.add.at(c, e[:, i], 1)
        x = 0.3 + 0.7 * (s / c) ** 1.25; loop = np.empty(len(me.loops), int); me.loops.foreach_get('vertex_index', loop); col = me.color_attributes['Color']; assert col.domain == 'CORNER'
        rgba = np.empty(len(loop) * 4, np.float32); col.data.foreach_get('color', rgba); rgba[3::4] = x[loop]; col.data.foreach_set('color', rgba); print(o.name, 'vlastní stín', np.percentile(x, [2, 25, 50, 75]).round(2))
    for pb in rig.pose.bones: pb.matrix_basis = Matrix()
    bpy.context.view_layer.update()


def held(name, objs, rig, bone):
    """Věc držená v ruce: celá visí na jedné kosti a do klidové pózy se vrátí s ní."""
    bpy.context.view_layer.update(); back = rig.data.bones[bone].matrix_local @ rig.pose.bones[bone].matrix.inverted()
    for o in objs: o.data.transform(back @ o.matrix_world); o.parent = None; o.matrix_world = Matrix()
    o = join(name, objs, rig); o.vertex_groups.new(name=bone).add(range(len(o.data.vertices)), 1, 'REPLACE'); return o


def pizza(rig):
    """Krabice od pizzy na prstech levé ruky, posazená v póze ze schváleného obrázku."""
    from things import pizza_box
    import room
    wrists = carry(rig, [v.co.copy() for v in shoe_points(rig)]); telo = next(o for o in rig.children if o.name == 'telo')
    body = bpy.data.objects.new('t', bpy.data.meshes.new_from_object(telo.evaluated_get(bpy.context.evaluated_depsgraph_get()))); bpy.context.collection.objects.link(body)
    if not body.vertex_groups: [body.vertex_groups.new(name=g.name) for g in telo.vertex_groups]
    mid, tilt = on_fingers(body, wrists[0]); bpy.data.objects.remove(body); e = pizza_box(room.mats(), mid, tilt, group='postavy'); bpy.context.view_layer.update()
    held('pizza', [o for o in e.children_recursive if o.type == 'MESH'], rig, 'hand_l')
    for o in [e, *e.children_recursive]: bpy.data.objects.remove(o)
    for pb in rig.pose.bones: pb.matrix_basis = Matrix()
    bpy.context.view_layer.update()


def shoe_points(rig):
    """Body podrážek v klidové póze."""
    o = next(o for o in rig.children if o.name == 'obleceni'); low = min(v.co.z for v in o.data.vertices); return [v for v in o.data.vertices if v.co.z < low + 0.05]


def handfuls(rig):
    """Telefon a kousek pizzy do pravé ruky."""
    m = palm(rig, 'r'); f, n = m.col[0], m.col[2]; index = -m.col[1]; h = rig.pose.bones['hand_r'].head.copy()
    long_ = (f * 0.75 + index * 0.66).normalized(); at = Matrix((n.cross(long_), long_, n)).transposed().to_4x4(); at.translation = h + f * 0.088 + n * 0.030 + index * 0.012
    phone = box((0.072, 0.150, 0.008), (0, 0, 0), material('telefon', color=(0.015, 0.016, 0.018), rough=0.25), bevel=0.003, name='telefon', group='postavy'); phone.data.transform(phone.matrix_basis); phone.matrix_basis = at
    held('telefon', [phone], rig, 'hand_r')
    # Výseč z kulaté pizzy na archu potisků (políčko 32), špička míří od prstů.
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('UVMap'); cell = lambda p: ((0.5 + p.x / 0.30) / 8, 1 - (4 + 0.5 - p.y / 0.30) / 8)
    rim = [Vector((0.140 * math.sin(a), 0.140 * math.cos(a), 0)) for a in np.linspace(-0.40, 0.40, 7)]; top = [bm.verts.new((0, 0, 0.005))] + [bm.verts.new(p + Vector((0, 0, 0.008))) for p in rim]; low = [bm.verts.new(v.co - Vector((0, 0, 0.009))) for v in top]
    bm.faces.new(top[::-1]); bm.faces.new(low)
    for i in range(len(top)): j = (i + 1) % len(top); bm.faces.new((top[i], top[j], low[j], low[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for x in bm.faces:
        for l in x.loops: l[uv].uv = cell(l.vert.co)
    slice_ = from_bmesh(bm, 'kousek', material('potisky', img='labels.png', rough=0.75, double=True), 'postavy'); at = Matrix((-n.cross(f), -f, -n)).transposed().to_4x4(); at.translation = h + f * 0.265 + n * 0.022; slice_.matrix_basis = at
    held('kousek', [slice_], rig, 'hand_r')


def assemble(who):
    rig, parts = build(who); face_ = [o for k in ('tělo', 'eyelashes', 'vousy') for o in parts.pop(k, [])]
    join('telo', face_, rig, SHAPES); join('obleceni', [o for v in parts.values() for o in v], rig)
    shade_self(rig)
    if who == 'karel': pizza(rig)
    handfuls(rig)
    low = min(v.co.z for o in rig.children for v in o.data.vertices); print(who, 'podrážka pod nulou', round(low, 4))
    # Podrážka je silnější než bosé chodidlo: celá postava se zvedne, aby v klidové póze stála přesně na zemi.
    up = Matrix.Translation((0, 0, -low)); rig.data.transform(up)
    for o in rig.children: o.data.transform(up, shape_keys=True)
    print(who, {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in rig.children}, 'trojúhelníků')
    return rig


# ---------------------------------------------------------------- povrchy a vývoz

class Surfaces:
    """Popis povrchů ve stejném tvaru jako export.py; textury se zmenší na nejvýš SIDE bodů."""

    def __init__(self, out): self.dir = os.path.join(out, 'textury'); self.out, self.used, self.names = out, {}, {}; os.makedirs(self.dir, exist_ok=True)

    def texture(self, img, kind):
        src = bpy.path.abspath(img.filepath_raw or img.filepath); key = (src or img.name, kind)
        if key in self.used: return self.used[key]
        folder = os.path.basename(os.path.dirname(src)); stem = os.path.splitext(os.path.basename(src))[0] if src else img.name; jpg = src.lower().endswith('.jpg')
        name = slug((folder + ' ' if src and folder != 'textures' else '') + stem)[:60] + f'_{kind}' + ('.jpg' if jpg else '.png'); dst = os.path.join(self.dir, name)
        if max(img.size) > SIDE:
            c = img.copy(); k = SIDE / max(c.size); c.scale(round(c.size[0] * k), round(c.size[1] * k)); c.file_format = 'JPEG' if jpg else 'PNG'; c.filepath_raw = dst; c.save(quality=92); bpy.data.images.remove(c)
        elif img.packed_file: open(dst, 'wb').write(img.packed_file.data)
        else: shutil.copyfile(src, dst)
        open(dst + '.import', 'w').write(f'''[remap]

importer="texture"
type="CompressedTexture2D"

[deps]

source_file="res://podklady/postavy/textury/{name}"

[params]

compress/mode=2
compress/high_quality={"true" if kind == "barva" else "false"}
compress/normal_map={1 if kind == "normala" else 2}
mipmaps/generate=true
detect_3d/compress_to=0
''')
        self.used[key] = name; return name

    def follow(self, sock, d):
        """Projde uzly před vstupem: obrázek, kanál, násobek barvy a barva vrcholů."""
        if not sock.is_linked: return d
        link = sock.links[0]; n, out = link.from_node, link.from_socket.name
        if n.type == 'TEX_IMAGE': d['img'] = n.image
        elif n.type == 'VERTEX_COLOR': d['vrcholy'] = True
        elif n.type == 'SEPARATE_COLOR': d['kanal'] = 'RGB'.index(out[0]); self.follow(n.inputs[0], d)
        elif n.type == 'NORMAL_MAP': d['sila'] = n.inputs['Strength'].default_value; self.follow(n.inputs['Color'], d)
        elif n.type == 'MIX' and n.blend_type == 'MULTIPLY':
            for i in (n.inputs[6], n.inputs[7]):
                if i.is_linked: self.follow(i, d)
                else: d['odstin'] = list(i.default_value[:3])
        else: raise ValueError(f'neznámý uzel {n.type}')
        return d

    def surface(self, m):
        I = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs; d = self.follow(I['Base Color'], {}); r = {'nazev': m.name}
        if 'img' in d: r['t_barva'] = self.texture(d['img'], 'barva')
        r['barva'] = [round(x, 4) for x in (d.get('odstin', (1, 1, 1)) if I['Base Color'].is_linked else I['Base Color'].default_value[:3])]
        if 'vrcholy' in d: r['vrcholy'] = True
        d = self.follow(I['Normal'], {})
        if 'img' in d: r['t_normala'] = self.texture(d['img'], 'normala'); r['sila_normaly'] = round(d['sila'], 3)
        d = self.follow(I['Roughness'], {}); r['kov'] = round(I['Metallic'].default_value, 4)
        if 'img' in d: r['t_arm'] = self.texture(d['img'], 'arm'); r['drsnost_kanal'] = d['kanal']; r['drsnost'] = 1
        else: r['drsnost'] = round(I['Roughness'].default_value, 4)
        d = self.follow(I['Alpha'], {})
        if 'img' in d: r['vyrez'] = True; r['t_alfa'] = self.texture(d['img'], 'barva')
        for key, name in (('chmyri', 'Sheen Weight'), ('kuze', 'Subsurface Weight')):
            if I[name].default_value > 0: r[key] = round(I[name].default_value, 3)
        if not m.use_backface_culling: r['dvojite'] = True
        r['vlastni_stin'] = True
        return r

    def rename(self, objs):
        """Zapíše povrchy a materiály přejmenuje na klíče."""
        for m in {m for o in objs for m in o.data.materials}:
            key = slug(m.name); r = self.surface(m); assert self.names.setdefault(key, r) == r, key; m.node_tree.nodes.clear(); m.name = key


def export(rig, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in (rig, *rig.children): o.select_set(True)
    props = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
    want = dict(export_format='GLB', use_selection=True, export_image_format='NONE', export_materials='EXPORT', export_yup=True, export_apply=False, export_skins=True, export_influence_nb=4, export_all_influences=False, export_def_bones=False,
                export_morph=True, export_morph_normal=True, export_morph_animation=False, export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True, export_frame_step=1, export_optimize_animation_size=False, export_anim_slide_to_zero=True,
                export_lights=False, export_cameras=False, export_tangents=False, export_vertex_color='NAME', export_vertex_color_name='Color', export_all_vertex_colors=False, export_extras=False)
    print('vývoz bez voleb', set(want) - props); bpy.ops.export_scene.gltf(filepath=path, **{k: v for k, v in want.items() if k in props})
    open(path + '.import', 'w').write(f'''[remap]

importer="scene"
importer_version=1
type="PackedScene"

[deps]

source_file="res://podklady/postavy/{os.path.basename(path)}"

[params]

nodes/root_type="Node3D"
meshes/ensure_tangents=true
meshes/generate_lods=false
meshes/create_shadow_meshes=true
meshes/light_baking=0
skins/use_named_skins=true
animation/import=true
animation/fps={FPS}
animation/trimming=false
animation/remove_immutable_tracks=false
_subresources={{"nodes": {{"PATH:AnimationPlayer": {{"optimizer/enabled": false}}}}}}
''')


if __name__ == '__main__':
    from pohyby import FPS, bake, moves
    args = sys.argv[sys.argv.index('--') + 1:]; OUT = args[0]; table = os.path.join(OUT, 'povrchy.json')
    for who in [w for w in WHO if w in args[1:]] or WHO:
        blend = os.path.join(DATA, 'blend', f'ziva-{who}.blend')
        if 'pohyby' in args: bpy.ops.wm.open_mainfile(filepath=blend); rig = bpy.data.objects[who]
        else: reset(); rig = assemble(who); bpy.ops.wm.save_as_mainfile(filepath=blend)
        bake(rig, moves(rig, who, SPEED)); S = Surfaces(OUT); S.names = json.load(open(table))['povrchy'] if os.path.exists(table) else {}
        S.rename(rig.children); json.dump({'povrchy': dict(sorted(S.names.items()))}, open(table, 'w'), ensure_ascii=False, indent=1); export(rig, os.path.join(OUT, who + '.glb'))
        print(who, 'vyvezeno', sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs) // 2 ** 20, 'MB celkem')
