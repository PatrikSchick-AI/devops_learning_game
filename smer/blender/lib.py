"""Pomůcky pro stavbu scény: materiály z textur, tělesa se sraženou hranou, dráty, látka. Na konci popis povrchů pro hru."""
import math, os, random, re, shutil, unicodedata
import bpy, bmesh
from mathutils import Matrix, Vector, Euler, noise

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get('SMER_DATA', os.path.join(HERE, '..', '..', '.dilna'))
TEX, MODELS, GEN = (os.path.join(DATA, *p) for p in (('ph', 'textures'), ('ph', 'models'), ('gen',)))
rnd = random.Random(1942)
_materials, _models, _images = {}, {}, {}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for cache in (_materials, _models, _images): cache.clear()


def image(path, srgb=True):
    key = (path, srgb)
    if key not in _images:
        img = bpy.data.images.load(path, check_existing=False)
        img.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
        _images[key] = img
    return _images[key]


def srgb(hex_or_rgb):
    if isinstance(hex_or_rgb, str):
        h = hex_or_rgb.lstrip('#')
        c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)
    return tuple(hex_or_rgb)


def material(name, tex=None, img=None, color=None, tint=None, rough=None, metal=0.0, normal=1.0, vcol=False, emit=None, power=1.0, alpha=None,
             coat=0.0, sheen=0.0, trans=0.0, ior=1.45, sss=0.0, double=False):
    """Povrch. `tex` je sada z Poly Haven, `img` vlastní obrázek, `tint` barva, kterou se textura vynásobí."""
    if name in _materials: return _materials[name]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = not double
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    link = nt.links.new
    node = nt.nodes.new
    base = None
    if tex or img:
        t = node('ShaderNodeTexImage')
        t.image = image(os.path.join(TEX, tex, 'Diffuse.jpg') if tex else os.path.join(GEN, img))
        base = t.outputs['Color']
        if alpha == 'img': link(t.outputs['Alpha'], bsdf.inputs['Alpha'])
    if tint and base:
        mix = node('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
        link(base, mix.inputs[6]); mix.inputs[7].default_value = (*srgb(tint), 1)
        base = mix.outputs[2]
    if vcol:
        attr = node('ShaderNodeVertexColor'); attr.layer_name = 'Color'
        if base:
            mix = node('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
            link(base, mix.inputs[6]); link(attr.outputs['Color'], mix.inputs[7]); base = mix.outputs[2]
        else: base = attr.outputs['Color']
    if base: link(base, bsdf.inputs['Base Color'])
    else: bsdf.inputs['Base Color'].default_value = (*srgb(color or '#808080'), 1)
    if tex:
        n = node('ShaderNodeTexImage'); n.image = image(os.path.join(TEX, tex, 'nor_gl.jpg'), False)
        nm = node('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = normal
        link(n.outputs['Color'], nm.inputs['Color']); link(nm.outputs['Normal'], bsdf.inputs['Normal'])
        arm = os.path.join(TEX, tex, 'arm.jpg')
        if os.path.exists(arm) and rough is None:
            a = node('ShaderNodeTexImage'); a.image = image(arm, False)
            sep = node('ShaderNodeSeparateColor'); link(a.outputs['Color'], sep.inputs['Color'])
            link(sep.outputs['Green'], bsdf.inputs['Roughness'])
    if rough is not None: bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Sheen Weight'].default_value = sheen
    bsdf.inputs['Transmission Weight'].default_value = trans
    bsdf.inputs['IOR'].default_value = ior
    bsdf.inputs['Subsurface Weight'].default_value = sss
    if isinstance(alpha, (int, float)): bsdf.inputs['Alpha'].default_value = alpha
    if emit:
        if emit == 'img': link(base, bsdf.inputs['Emission Color'])
        else: bsdf.inputs['Emission Color'].default_value = (*srgb(emit), 1)
        bsdf.inputs['Emission Strength'].default_value = power
    _materials[name] = mat
    return mat


def collect(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def add(obj, group='byt', bake='vc'):
    collect(group).objects.link(obj)
    obj['bake'] = bake
    return obj


def from_bmesh(bm, name, mats, group='byt', bake='vc', smooth=None):
    me = bpy.data.meshes.new(name)
    bm.normal_update(); bm.to_mesh(me); bm.free()
    for m in (mats if isinstance(mats, (list, tuple)) else [mats]): me.materials.append(m)
    obj = bpy.data.objects.new(name, me)
    if smooth is not None: shade(obj, smooth)
    return add(obj, group, bake)


def shade(obj, angle=35):
    me = obj.data
    me.shade_smooth()
    if angle < 180: me.set_sharp_from_angle(angle=math.radians(angle))


def boxuv(obj, size=1.0, offset=None, rot=False):
    """Mapování podle skutečných metrů, aby kresba dřeva i omítky držela měřítko."""
    me = obj.data
    uv = (me.uv_layers.get('UVMap') or me.uv_layers.new(name='UVMap')).data
    ox, oy = offset or (rnd.random() * 7, rnd.random() * 7)
    s = obj.scale
    for poly in me.polygons:
        n = poly.normal
        axis = max(range(3), key=lambda i: abs(n[i]))
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            c = (co.x * s.x, co.y * s.y, co.z * s.z)
            u, v = {0: (c[1], c[2]), 1: (c[0], c[2]), 2: (c[0], c[1])}[axis]
            if rot: u, v = v, u
            uv[li].uv = (u / size + ox, v / size + oy)
    return obj


def box(size, at, mat, rot=0, bevel=0.004, name='kvadr', uv=1.0, group='byt', bake='vc', uvrot=False, seg=2, euler=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, min(size) * 0.45), segments=seg, affect='EDGES', profile=0.6)
    obj = from_bmesh(bm, name, mat, group, bake, 40)
    boxuv(obj, uv, rot=uvrot)
    obj.location = at
    obj.rotation_euler = euler or (0, 0, rot)
    return obj


def cyl(r, h, at, mat, r2=None, seg=32, euler=(0, 0, 0), bevel=0.002, name='válec', uv=0.5, group='byt', bake='vc'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    if bevel:
        rims = [e for e in bm.edges if len(e.link_faces) == 2 and any(len(f.verts) > 4 for f in e.link_faces)]
        bmesh.ops.bevel(bm, geom=rims, offset=min(bevel, h * 0.4, r * 0.4), segments=2, affect='EDGES')
    obj = from_bmesh(bm, name, mat, group, bake, 40)
    boxuv(obj, uv)
    obj.location = at; obj.rotation_euler = euler
    return obj


def lathe(profile, at, mat, seg=40, name='nádoba', group='byt', bake='vc', euler=(0, 0, 0)):
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        rings.append([bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for a in (2 * math.pi * i / seg for i in range(seg))] if r > 1e-5 else [bm.verts.new((0, 0, z))])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg):
            j = (i + 1) % seg
            vs = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            vs = list(dict.fromkeys(vs))
            if len(vs) > 2: bm.faces.new(vs)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = from_bmesh(bm, name, mat, group, bake, 40)
    boxuv(obj, 0.3)
    obj.location = at; obj.rotation_euler = euler
    return obj


def tube(points, r, mat, name='trubka', seg=8, res=10, group='byt', bake='vc', smooth=True, cyclic=False):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'; cu.bevel_depth = r; cu.bevel_resolution = max(1, seg // 4); cu.resolution_u = res; cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER' if smooth else 'POLY')
    pts = sp.bezier_points if smooth else sp.points
    pts.add(len(points) - 1)
    for p, co in zip(pts, points):
        if smooth: p.co = co; p.handle_left_type = p.handle_right_type = 'AUTO'
        else: p.co = (*co, 1)
    sp.use_cyclic_u = cyclic
    tmp = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(tmp)
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(tmp)
    me.materials.clear(); me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    shade(obj, 60)
    add(obj, group, bake)
    boxuv(obj, 0.4)
    return obj


def cable(a, b, mat, sag=0.2, r=0.0035, floor=0.006, wobble=0.12, n=6, **kw):
    a, b = Vector(a), Vector(b)
    pts = [a]
    for i in range(1, n):
        t = i / n
        p = a.lerp(b, t)
        p += Vector((rnd.uniform(-1, 1) * wobble, rnd.uniform(-1, 1) * wobble, -sag * math.sin(math.pi * t) * 2))
        p.z = max(floor + rnd.random() * 0.01, p.z)
        pts.append(p)
    return tube([*pts, b], r, mat, 'kabel', **kw)


def label(index, size, at, euler, w=1, h=1, curl=0.0, name='lístek', group='byt', mat=None, sheet=8):
    """Lístek z archu potisků, mírně zkroucený."""
    mat = mat or material('potisky', img='labels.png', rough=0.75, double=True)
    bm = bmesh.new()
    n = 6
    uvl = bm.loops.layers.uv.new('UVMap')
    grid = [[bm.verts.new(((i / n - 0.5) * size[0], (j / n - 0.5) * size[1], curl * ((1 - j / n) ** 2) * (0.6 + 0.4 * i / n))) for i in range(n + 1)] for j in range(n + 1)]
    cx, cy = index % sheet, index // sheet
    for j in range(n):
        for i in range(n):
            f = bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
            for loop, (a, b) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))):
                loop[uvl].uv = ((cx + 0.01 + a / n * (w - 0.02)) / sheet, 1 - (cy + h - 0.01 - b / n * (h - 0.02)) / sheet)
    obj = from_bmesh(bm, name, mat, group, 'vc', 180)
    obj.location = at; obj.rotation_euler = euler
    return obj


def place(name, at, rot=0, scale=1.0, bake='vc', group='byt', keep=None, drop=None, tint=None, euler=None, center=False):
    """Model z Poly Haven jako jeden kus. `keep` a `drop` vybírají části podle jména."""
    key = (name, tuple(keep or ()), tuple(drop or ()))
    if key not in _models:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, name, name + '.gltf'))
        new = [o for o in bpy.data.objects if o not in before]
        meshes = []
        for o in new:
            if o.type != 'MESH': continue
            if keep and not any(k in o.name for k in keep): continue
            if drop and any(k in o.name for k in drop): continue
            o.data = o.data.copy(); o.data.transform(o.matrix_world); meshes.append(o.data)
        mats = []
        for me in meshes:
            remap = []
            for m in me.materials:
                if m not in mats: mats.append(m)
                remap.append(mats.index(m))
            for p in me.polygons: p.material_index = remap[p.material_index] if remap else 0
            if me.uv_layers: me.uv_layers[0].name = 'UVMap'
            while len(me.uv_layers) > 1: me.uv_layers.remove(me.uv_layers[-1])
            while me.color_attributes: me.color_attributes.remove(me.color_attributes[0])
        objs = []
        for me in meshes:
            o = bpy.data.objects.new('tmp', me); bpy.context.scene.collection.objects.link(o); objs.append(o)
        merged = bpy.data.meshes.new(name)
        for m in mats: merged.materials.append(m)
        target = bpy.data.objects.new(name, merged); bpy.context.scene.collection.objects.link(target)
        with bpy.context.temp_override(active_object=target, object=target, selected_objects=[target, *objs], selected_editable_objects=[target, *objs]):
            bpy.ops.object.join()
        result = target.data
        bpy.data.objects.remove(target)
        for o in new:
            if o.name in bpy.data.objects: bpy.data.objects.remove(o)
        for m in mats: m.use_backface_culling = False
        _models[key] = result
    me = _models[key].copy()
    if center:
        lo = [min(v.co[i] for v in me.vertices) for i in range(3)]; hi = [max(v.co[i] for v in me.vertices) for i in range(3)]
        me.transform(Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))
    if tint: _tint(me, tint)
    obj = bpy.data.objects.new(name, me)
    obj.location = at; obj.rotation_euler = euler or (0, 0, rot)
    obj.scale = (scale,) * 3 if isinstance(scale, (int, float)) else scale
    return add(obj, group, bake)


def _tint(me, tint):
    for i, m in enumerate(me.materials):
        key = f'{m.name}|{tint}'
        if key not in _materials:
            c = m.copy(); nt = c.node_tree
            bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
            inp = bsdf.inputs['Base Color']
            if inp.links:
                src = inp.links[0].from_socket
                mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
                nt.links.new(src, mix.inputs[6]); mix.inputs[7].default_value = (*srgb(tint), 1); nt.links.new(mix.outputs[2], inp)
            _materials[key] = c
        me.materials[i] = _materials[key]


def apply(obj):
    """Zapeče modifikátory do sítě."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    obj.modifiers.clear()
    obj.data = me
    return obj


def crumple(obj, amount=0.01, scale=6.0, seed=0.0, detail=0.35):
    """Zvlní povrch, aby látka ani papír nevypadaly jako z tiskárny."""
    me = obj.data
    normals = [v.normal.copy() for v in me.vertices]
    for v, n in zip(me.vertices, normals):
        p = v.co * scale + Vector((seed, seed * 2, 0))
        v.co += n * amount * (noise.noise(p) + detail * noise.noise(p * 2.7))
    me.update()
    return obj


def smooth(obj, factor=0.5, times=3):
    """Uhladí drobné hrbolky, které po sobě nechá simulace látky."""
    m = obj.modifiers.new('hladit', 'SMOOTH'); m.factor = factor; m.iterations = times
    return apply(obj)


def folds(obj, amount=0.03, scale=3.0, seed=0.0, stretch=(1.0, 2.0, 1.0)):
    """Měkké záhyby peřiny: ohnuté hřebeny, mezi nimi mělké prohlubně."""
    me = obj.data; ns = [v.normal.copy() for v in me.vertices]; off = Vector((seed, seed * 1.7, seed * 0.3))
    for v, n in zip(me.vertices, ns):
        p = v.co * scale + off; q = p + noise.noise_vector(p * 0.55) * 1.3; q = Vector((q.x * stretch[0], q.y * stretch[1], q.z * stretch[2]))
        ridge = max(0.0, 1 - abs(noise.noise(q)) * 2.6) ** 2; small = max(0.0, 1 - abs(noise.noise(q * 2.3 + off)) * 2.6) ** 2
        v.co += n * amount * (ridge * (0.65 + 0.6 * noise.noise(p * 0.5)) + small * 0.3)
    me.update(); return obj


def cushion(size, at, mat, rot=0, puff=1.0, name='polštář', uv=0.5, group='byt', euler=None, seed=0, sag=0.0, bake='vc', edge=0.62):
    """Polštář: kvádr s vydutými plochami, sešitými hranami a záhyby u rohů."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=22, use_grid_fill=True)
    sx, sy, sz = (s / 2 for s in size)
    for v in bm.verts:
        x, y, z = v.co
        k = 5
        def sup(a, b): return (1 - abs(a) ** k) * (1 - abs(b) ** k)
        fx, fy = (1 - 0.07 * (1 - abs(y) ** 2) * (abs(x) ** 6)), (1 - 0.07 * (1 - abs(x) ** 2) * (abs(y) ** 6))
        round_ = 1 - 0.09 * (abs(x) ** 8) * (abs(y) ** 8)
        fold = 0.02 * noise.noise(Vector((x * 5 + seed, y * 5, z * 2))) * (0.4 + abs(x * y))
        dip = sag * math.exp(-(x * x + y * y) * 2.2) * (z > 0)
        v.co = (x * sx * fx * round_, y * sy * fy * round_, z * sz * (edge + 0.5 * puff * sup(x, y) ** 0.45) + fold - dip)
    obj = from_bmesh(bm, name, mat, group, bake, 180)
    boxuv(obj, uv)
    obj.location = at; obj.rotation_euler = euler or (0, 0, rot)
    return obj


def cloth_drop(sheet, colliders, frames=70, quality=8, stiffness=8, mass=0.35, pin=None, thickness=0.012, self_collision=True):
    """Spustí látku na překážky a nechá ji ležet."""
    scene = bpy.context.scene
    for c in colliders:
        c.modifiers.new('kolize', 'COLLISION')
        c.collision.thickness_outer = 0.012; c.collision.cloth_friction = 18
    mod = sheet.modifiers.new('latka', 'CLOTH')
    s = mod.settings
    s.quality = quality; s.mass = mass; s.tension_stiffness = s.compression_stiffness = stiffness; s.shear_stiffness = stiffness * 0.6; s.bending_stiffness = 0.35; s.air_damping = 2.2
    mod.collision_settings.distance_min = 0.008; mod.collision_settings.use_self_collision = self_collision; mod.collision_settings.self_distance_min = 0.008
    if pin: s.vertex_group_mass = pin
    mod.point_cache.frame_start = 1; mod.point_cache.frame_end = frames
    scene.frame_start, scene.frame_end = 1, frames
    for f in range(1, frames + 1): scene.frame_set(f)
    apply(sheet)
    for c in colliders: c.modifiers.clear()
    if thickness:
        so = sheet.modifiers.new('tl', 'SOLIDIFY'); so.thickness = thickness; so.offset = 1
        su = sheet.modifiers.new('su', 'SUBSURF'); su.levels = su.render_levels = 1
        apply(sheet)
    shade(sheet, 180)
    scene.frame_set(1)
    return sheet


def look_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


def light(kind, at, power, color, target=None, size=0.1, size_y=None, spot=60, blend=0.5, name='světlo', spread=None):
    data = bpy.data.lights.new(name, kind)
    data.energy = power; data.color = srgb(color)
    if kind == 'AREA':
        data.size = size; data.shape = 'RECTANGLE' if size_y else 'DISK'
        if size_y: data.size_y = size_y
        if spread: data.spread = math.radians(spread)
    else: data.shadow_soft_size = size
    if kind == 'SPOT': data.spot_size = math.radians(spot); data.spot_blend = blend
    obj = bpy.data.objects.new(name, data)
    collect('světla').objects.link(obj)
    obj.location = at
    if target is not None: look_at(obj, target)
    return obj


# ---------------------------------------------------------------- popis povrchů pro hru

def slug(s):
    return re.sub(r'[^a-z0-9]+', '_', unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()).strip('_')


class Surfaces:
    """Popis povrchů pro povrchy.json: hra si z něj skládá vlastní materiály. Obrázky zkopíruje do složky textury.

    `res` je cesta k výstupu ve hře, `side` nejdelší strana obrázku (větší se zmenší), `bare` složky, které se do jména obrázku nepíšou."""

    def __init__(self, out, res, side=None, bare=('textures',)):
        self.dir, self.res, self.side, self.bare, self.used = os.path.join(out, 'textury'), res, side, bare, {}; os.makedirs(self.dir, exist_ok=True)

    def texture(self, img, kind):
        """Zkopíruje obrázek pod čitelným jménem. Pro každý druh použití zvlášť, protože se jinak komprimuje."""
        src = bpy.path.abspath(img.filepath_raw or img.filepath); key = (src or img.name, kind)
        if key in self.used: return self.used[key]
        folder = os.path.basename(os.path.dirname(src)); stem, ext = os.path.splitext(os.path.basename(src)) if src else (img.name, '.png'); ext = ext.lower()
        base = slug((folder + '_' if folder not in self.bare else '') + stem)[:60] + '_' + kind; name = base + ext; k = 1
        while name in self.used.values(): k += 1; name = f'{base}{k}{ext}'
        dst = os.path.join(self.dir, name)
        if self.side and max(img.size) > self.side:
            c = img.copy(); k = self.side / max(c.size); c.scale(round(c.size[0] * k), round(c.size[1] * k)); c.file_format = 'JPEG' if ext == '.jpg' else 'PNG'; c.filepath_raw = dst; c.save(quality=92); bpy.data.images.remove(c)
        elif img.packed_file: open(dst, 'wb').write(img.packed_file.data)
        else: shutil.copyfile(src, dst)
        # Nastavení importu: 3D textury potřebují mipmapy a kompresi pro grafiku, normály svůj formát.
        open(dst + '.import', 'w').write(f'''[remap]

importer="texture"
type="CompressedTexture2D"

[deps]

source_file="{self.res}/textury/{name}"

[params]

compress/mode=2
compress/high_quality={"true" if kind == "barva" else "false"}
compress/normal_map={1 if kind == "normala" else 2}
mipmaps/generate=true
detect_3d/compress_to=0
''')
        self.used[key] = name; return name

    def follow(self, sock):
        """Projde uzly před vstupem a vrátí obrázek, kanál, násobek a použití barvy vrcholů."""
        d = {}
        def walk(sock):
            if not sock.is_linked: return
            link = sock.links[0]; n, out = link.from_node, link.from_socket.name
            if n.type == 'TEX_IMAGE': d['img'] = n.image
            elif n.type == 'VERTEX_COLOR': d['vrcholy'] = True
            elif n.type == 'SEPARATE_COLOR': d['kanal'] = 'RGB'.index(out[0]); walk(n.inputs[0])
            elif n.type == 'NORMAL_MAP': d['sila'] = n.inputs['Strength'].default_value; walk(n.inputs['Color'])
            elif n.type == 'MATH':
                for i in n.inputs[:2]:
                    if i.is_linked: walk(i)
                    elif n.operation == 'MULTIPLY': d['krat'] = d.get('krat', 1) * i.default_value
            elif n.type == 'MIX' and n.blend_type == 'MULTIPLY':
                for i in (n.inputs[6], n.inputs[7]):
                    if i.is_linked: walk(i)
                    else: d['odstin'] = [a * b for a, b in zip(d.get('odstin', (1, 1, 1)), i.default_value[:3])]
            else: raise ValueError(f'neznámý uzel {n.type}')
        walk(sock); return d

    def surface(self, m):
        I = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs; r = {'nazev': m.name}; d = self.follow(I['Base Color'])
        if 'img' in d: r['t_barva'] = self.texture(d['img'], 'barva')
        r['barva'] = [round(x, 4) for x in (d.get('odstin', (1, 1, 1)) if I['Base Color'].is_linked else I['Base Color'].default_value[:3])]
        if 'vrcholy' in d: r['vrcholy'] = True
        d = self.follow(I['Normal'])
        if 'img' in d: r['t_normala'] = self.texture(d['img'], 'normala'); r['sila_normaly'] = round(d.get('sila', 1), 3)
        for key, name in (('drsnost', 'Roughness'), ('kov', 'Metallic')):
            d = self.follow(I[name])
            if 'img' in d: r['t_arm'] = self.texture(d['img'], 'arm'); r[key + '_kanal'] = d['kanal']; r[key] = round(d.get('krat', 1), 4)
            else: r[key] = round(I[name].default_value, 4)
        d = self.follow(I['Alpha'])
        if 'img' in d: r['vyrez'] = True; r['t_alfa'] = self.texture(d['img'], 'barva')
        elif I['Alpha'].default_value < 1: r['alfa'] = round(I['Alpha'].default_value, 3)
        power = I['Emission Strength'].default_value
        if power > 0 and (I['Emission Color'].is_linked or sum(I['Emission Color'].default_value[:3]) > 0):
            r['svit'] = round(power, 3); d = self.follow(I['Emission Color'])
            if 'img' in d: r['t_svit'] = self.texture(d['img'], 'barva')
            r['svit_barva'] = [round(x, 4) for x in ((1, 1, 1) if 'img' in d else I['Emission Color'].default_value[:3])]
        for key, name in (('lak', 'Coat Weight'), ('chmyri', 'Sheen Weight'), ('pruhlednost', 'Transmission Weight'), ('kuze', 'Subsurface Weight')):
            if I[name].default_value > 0: r[key] = round(I[name].default_value, 3)
        return r
