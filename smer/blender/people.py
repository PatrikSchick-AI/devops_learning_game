"""Postavy: hráč v hořčicové mikině u počítače a Karel ve dveřích. Těla a oblečení z MakeHuman (CC0), pózy, vlasy, vousy, čepice a tenisky vlastní.

Zkouška:  blender -b -P people.py -- Karel | hráč
Portrét:  blender -b -P people.py -- portrét Karel|hráč <obrázek.png> [vzorků] [strana]"""
import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from mathutils.bvhtree import BVHTree
from mathutils.geometry import convex_hull_2d
from lib import *

MH = os.path.join(DATA, 'mh')
PACK = {'sys': 'makehuman_system_assets', 'skins2': 'skins02', 'shirts': 'shirts01', 'hair1': 'hair01'}
UP = Vector((0, 0, 1))


def step(a, b, x):
    """Plynulý přechod z 0 do 1 mezi `a` a `b`."""
    t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- tělo a kostra

def services():
    from importlib import import_module
    import addon_utils
    base = next(m.__name__ for m in addon_utils.modules() if m.__name__.endswith('.mpfb'))
    addon_utils.enable(base)
    get = lambda mod, cls: getattr(import_module(f'{base}.services.{mod}'), cls)
    return get('humanservice', 'HumanService'), get('targetservice', 'TargetService'), get('humanservice', 'HumanService')


def asset(pack, kind, name, ext=None):
    root = os.path.join(MH, PACK[pack], kind, name)
    return next(os.path.join(root, f) for f in sorted(os.listdir(root)) if f.endswith(ext or ('.mhmat' if kind == 'skins' else '.mhclo')))


def human(name, macro, targets, skin, hair, clothes, brows=('sys', 'eyebrows', 'eyebrow010'), **_):
    HS, TS, _ = services()
    info = TS.get_default_macro_info_dict()
    info.update({k: v for k, v in macro.items() if k != 'race'})
    info['race'] = {'asian': 0.0, 'caucasian': 1.0, 'african': 0.0}
    body = HS.create_human(mask_helpers=True, macro_detail_dict=info)
    body.name = name
    for t, w in targets.items():
        path = TS.target_full_path(t)
        if path: TS.load_target(body, path, weight=w, name=t)
        else: print('chybí tvar', t)
    rig = HS.add_builtin_rig(body, 'game_engine')
    HS.set_character_skin(asset(*skin[0]), body, skin_type='MAKESKIN')
    parts = {'tělo': body}
    wear = lambda path, kind: HS.add_mhclo_asset(path, body, asset_type=kind, subdiv_levels=0, material_type='MAKESKIN')
    parts['oči'] = wear(os.path.join(MH, PACK['sys'], 'eyes', 'high-poly', 'high-poly.mhclo'), 'Eyes')
    parts['eyebrows'] = wear(asset(*brows), 'Eyebrows'); parts['eyelashes'] = wear(asset('sys', 'eyelashes', 'eyelashes02'), 'Eyelashes')
    parts['zuby'] = wear(asset('sys', 'teeth', 'teeth_base'), 'Teeth')
    if hair: parts['vlasy'] = wear(asset(*hair), 'Hair')
    for key, spec in clothes.items(): parts[key] = wear(asset(*spec), 'Clothes')
    return rig, parts


def turn(rig, bone, x=0, y=0, z=0):
    """Natočí kost o úhly ve stupních kolem os celé postavy, ne kolem os kosti."""
    pb = rig.pose.bones[bone]
    bpy.context.view_layer.update()
    m = pb.matrix.copy()
    r = Euler((math.radians(x), math.radians(y), math.radians(z))).to_matrix().to_4x4()
    head = m.to_translation()
    pb.matrix = Matrix.Translation(head) @ r @ Matrix.Translation(-head) @ m
    bpy.context.view_layer.update()


def swing(pb, q):
    """Otočí kost kvaternionem kolem jejího kořene."""
    h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
    bpy.context.view_layer.update()


def reach(rig, bones, target, pole):
    """Dotáhne ruku nebo nohu k cíli: dvoukostní řetězec spočtený přímo, loket nebo koleno míří k `pole`."""
    up, lo = (rig.pose.bones[b] for b in bones)
    bpy.context.view_layer.update()
    a, b, c = up.head.copy(), lo.head.copy(), lo.tail.copy()
    t, p = Vector(target), Vector(pole)
    l1, l2 = (b - a).length, (c - b).length
    d = min((t - a).length, (l1 + l2) * 0.999)
    if d < (t - a).length - 0.004: print('nedosáhne', bones[1], round((t - a).length - d, 3))
    dirn = (t - a).normalized()
    cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)
    side = (p - a) - dirn * (p - a).dot(dirn); side.normalize()
    joint = a + dirn * l1 * cosA + side * l1 * math.sqrt(max(0, 1 - cosA * cosA))
    end = a + dirn * d
    for pb, new_dir in ((up, joint - a), (lo, end - joint)):
        bpy.context.view_layer.update()
        swing(pb, (pb.tail - pb.head).rotation_difference(new_dir))


def aim(rig, bone, direction):
    """Namíří kost daným směrem."""
    pb = rig.pose.bones[bone]
    bpy.context.view_layer.update()
    swing(pb, (pb.tail - pb.head).rotation_difference(Vector(direction)))


def roll(rig, bone, degrees):
    pb = rig.pose.bones[bone]; bpy.context.view_layer.update()
    swing(pb, Matrix.Rotation(math.radians(degrees), 3, (pb.tail - pb.head).normalized()).to_quaternion())


def curl(rig, side, amounts, thumb=(0, 0), first=0.8):
    for f, a in zip(('index', 'middle', 'ring', 'pinky'), amounts):
        for k, w in ((1, first), (2, 1.0), (3, 0.7)):
            pb = rig.pose.bones.get(f'{f}_0{k}_{side}')
            if pb: pb.rotation_mode = 'XYZ'; pb.rotation_euler = (math.radians(a * w), 0, 0)
    for k, a in zip((1, 2, 3), (*thumb, thumb[-1])):
        pb = rig.pose.bones.get(f'thumb_0{k}_{side}')
        if pb: pb.rotation_mode = 'XYZ'; pb.rotation_euler = (math.radians(a), 0, 0)
    bpy.context.view_layer.update()


def palm(rig, side):
    """Osy dlaně: kam míří prsty, do strany a ven z dlaně."""
    b = rig.pose.bones; f = (b[f'middle_01_{side}'].head - b[f'hand_{side}'].head).normalized()
    n = f.cross(b[f'index_01_{side}'].head - b[f'pinky_01_{side}'].head).normalized() * (1 if side == 'l' else -1)
    return Matrix((f, n.cross(f), n)).transposed()


def orient(rig, side, fingers, normal, share=0.5):
    """Natočí ruku, aby prsty mířily k `fingers` a dlaň k `normal`. Polovinu zkrutu převezme předloktí, jinak se zápěstí zaškrtí."""
    f = Vector(fingers).normalized(); n = Vector(normal); n = (n - f * n.dot(f)).normalized()
    goal = Matrix((f, n.cross(f), n)).transposed()
    bpy.context.view_layer.update()
    lo = rig.pose.bones[f'lowerarm_{side}']; q = (goal @ palm(rig, side).transposed()).to_quaternion(); ax = (lo.tail - lo.head).normalized()
    a = math.degrees(2 * math.atan2(Vector((q.x, q.y, q.z)).dot(ax), q.w)); a = (a + 180) % 360 - 180
    roll(rig, f'lowerarm_{side}', a * share)
    swing(rig.pose.bones[f'hand_{side}'], (goal @ palm(rig, side).transposed()).to_quaternion())


def plant(rig, side, xy, yaw, pitch, knee, shoes, ground=0.0):
    """Postaví chodidlo na zem: `yaw` směr špičky, `pitch` zvednutá pata, `xy` místo kotníku. Podrážka se dotkne země přesně."""
    rb = rig.data.bones[f'foot_{side}'].matrix_local; ankle = rb.to_translation()
    pts = [v for v in shoes if (v.x > 0) == (side == 'l')]
    toe = max(pts, key=lambda v: -v.y); heel = max(pts, key=lambda v: v.y); d = toe - heel; yaw0 = math.atan2(d.x, -d.y)
    m = Matrix.Rotation(math.radians(yaw) - yaw0, 3, 'Z'); fwd = Vector((math.sin(math.radians(yaw)), -math.cos(math.radians(yaw)), 0))
    m = Matrix.Rotation(math.radians(pitch), 3, fwd.cross(UP)).inverted() @ m
    low = min((m @ (v - ankle)).z for v in pts)
    goal = Vector((*xy, ground - low))
    reach(rig, (f'thigh_{side}', f'calf_{side}'), goal, knee)
    pb = rig.pose.bones[f'foot_{side}']
    pb.matrix = Matrix.Translation(pb.head) @ m.to_4x4() @ Matrix.Translation(-ankle) @ rb
    bpy.context.view_layer.update()


def frames(rig):
    """Posun každé kosti proti klidové póze. Doplňky se staví v klidové póze a pak se posadí na místo."""
    bpy.context.view_layer.update()
    out = {b.name: b.matrix @ b.bone.matrix_local.inverted() for b in rig.pose.bones}
    out['delta'] = out['head']
    out['kosti'] = {b.name: (b.head.copy(), b.tail.copy()) for b in rig.pose.bones}
    out['klid'] = {b.name: b.head_local.copy() for b in rig.data.bones}
    return out


def freeze(rig, parts):
    """Zapeče pózu i tvary do sítí a kostru zahodí. Navíc nechá celé tělo bez výřezů pod oblečením jako překážku pro látku."""
    out = {}
    body = parts['tělo']
    for m in [m for m in body.modifiers if m.type == 'MASK' and 'helper' not in m.name.lower()]: body.modifiers.remove(m)
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(body.evaluated_get(dg), depsgraph=dg); me.transform(body.matrix_world)
    solid = bpy.data.objects.new('překážka', me); bpy.context.scene.collection.objects.link(solid)
    for key, obj in parts.items():
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        me.transform(obj.matrix_world)
        out[key] = bpy.data.objects.new(key, me)
    for obj in list(parts.values()): bpy.data.objects.remove(obj)
    bpy.data.objects.remove(rig)
    for o in out.values(): add(o, 'postavy', 'vc')
    return out, solid


def weights(obj, names):
    """Součet vah vybraných kostí pro každý bod."""
    idx = {g.index for g in obj.vertex_groups if g.name.startswith(tuple(names))}
    return [sum(g.weight for g in v.groups if g.group in idx) for v in obj.data.vertices]


# ---------------------------------------------------------------- úpravy sítí

def split(obj):
    """Rozdělí síť na souvislé kusy, seřazené od nejnižšího."""
    bm = bmesh.new(); bm.from_mesh(obj.data); bm.verts.ensure_lookup_table()
    seen, islands = set(), []
    for v in bm.verts:
        if v.index in seen: continue
        stack, isl = [v], []
        seen.add(v.index)
        while stack:
            a = stack.pop(); isl.append(a.index)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b.index not in seen: seen.add(b.index); stack.append(b)
        islands.append(isl)
    bm.free()
    return sorted(islands, key=lambda i: sum(obj.data.vertices[k].co.z for k in i) / len(i))


def only(obj, keep):
    keep = set(keep)
    bm = bmesh.new(); bm.from_mesh(obj.data); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context='VERTS')
    bm.to_mesh(obj.data); bm.free()


def refine(obj, levels=1):
    m = obj.modifiers.new('s', 'SUBSURF'); m.levels = m.render_levels = levels
    apply(obj); shade(obj, 180)


def reduce(obj, triangles):
    """Zjednoduší síť na daný počet trojúhelníků. Záhyby zůstanou, rovné plochy se slijí."""
    n = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    if n <= triangles: return
    m = obj.modifiers.new('d', 'DECIMATE'); m.ratio = triangles / n
    apply(obj); shade(obj, 180)


def tree(*objs):
    v, f = [], []
    for o in objs:
        k = len(v); v += [x.co.copy() for x in o.data.vertices]; f += [[i + k for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(v, f)


def simulate(cloth, bodies, frames=30, puff=0.012, pins=None, stiffness=12, bend=0.25, mass=0.32, gap=0.006, own=True):
    """Látka na těle: nafouknout, nechat spadnout, zapéct záhyby."""
    n = [v.normal.copy() for v in cloth.data.vertices]
    for v, d in zip(cloth.data.vertices, n): v.co += d * puff
    vg = cloth.vertex_groups.new(name='pin')
    for v in cloth.data.vertices: vg.add([v.index], pins(v) if pins else 0, 'REPLACE')
    for body in bodies: body.modifiers.new('kolize', 'COLLISION'); body.collision.thickness_outer = gap; body.collision.cloth_friction = 12
    m = cloth.modifiers.new('latka', 'CLOTH'); s = m.settings
    s.quality = 9; s.mass = mass; s.tension_stiffness = s.compression_stiffness = stiffness; s.shear_stiffness = stiffness * 0.4; s.bending_stiffness = bend; s.air_damping = 3; s.vertex_group_mass = 'pin'
    m.collision_settings.distance_min = 0.005; m.collision_settings.use_self_collision = own; m.collision_settings.self_distance_min = 0.004
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    sc = bpy.context.scene; sc.frame_start, sc.frame_end = 1, frames
    for f in range(1, frames + 1): sc.frame_set(f)
    apply(cloth); sc.frame_set(1); shade(cloth, 180)
    for body in bodies: body.modifiers.clear()


# ---------------------------------------------------------------- povrchy a obrázky počítané v paměti

def pixels(path):
    img = bpy.data.images.load(path, check_existing=False); w, h = img.size
    a = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img)
    return a.reshape(h, w, 4)


def made(name, a, data=False):
    """Obrázek z pole. Uloží se přímo do scény, takže vedle ní neleží žádný soubor navíc."""
    if a.shape[2] == 3: a = np.concatenate([a, np.ones_like(a[..., :1])], 2)
    img = bpy.data.images.new(name, a.shape[1], a.shape[0], alpha=bool(a[..., 3].min() < 1)); img.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
    img.pixels.foreach_set(np.clip(a, 0, 1).astype(np.float32).ravel()); img.pack()
    return img


def used(obj, side, n=512):
    """Kde na obrázku leží plochy, které jsou opravdu vidět."""
    uv = obj.data.uv_layers.active.data; mask = np.zeros((n, n), bool); obj.data.calc_loop_triangles()
    for t in obj.data.loop_triangles:
        p = np.array([uv[l].uv for l in t.loops]) * n; x0, y0 = np.maximum(np.floor(p.min(0)).astype(int) - 1, 0); x1, y1 = np.minimum(np.ceil(p.max(0)).astype(int) + 1, n)
        if x1 <= x0 or y1 <= y0: continue
        X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5); s = []
        for a, b in ((0, 1), (1, 2), (2, 0)): d = p[b] - p[a]; s.append((d[0] * (Y - p[a][1]) - d[1] * (X - p[a][0])) / (np.hypot(*d) + 1e-9))
        s = np.array(s); mask[y0:y1, x0:x1] |= (s > -1.2).all(0) | (s < 1.2).all(0)
    for _ in range(3): mask |= np.roll(mask, 1, 0) | np.roll(mask, -1, 0) | np.roll(mask, 1, 1) | np.roll(mask, -1, 1)
    return np.repeat(np.repeat(mask, side // n, 0), side // n, 1)


def repaint(name, obj, sources, color=None, contrast=1.0):
    """Smíchá obrázky, případně je přebarví, a smaže všechno, co na postavě není vidět (nahé tělo, cizí kusy oblečení)."""
    a = sum(pixels(p) * w for p, w in sources); m = used(obj, a.shape[0]); rgb = a[..., :3]
    if color:
        lum = rgb @ np.array([0.3, 0.6, 0.1], np.float32); lum = (lum / lum[m].mean()) ** contrast
        rgb = lum[..., None] * (np.array([int(color.lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255)
    rgb = np.where(m[..., None], rgb, np.median(rgb[m], 0)); a = np.concatenate([rgb, np.ones_like(rgb[..., :1])], 2)
    return made(name, a)


def normal_of(src, side=2048):
    n = next((n for n in src.node_tree.nodes if n.type == 'NORMAL_MAP'), None)
    if not (n and n.inputs['Color'].links): return None
    img = n.inputs['Color'].links[0].from_node.image
    if img.size[0] > side: img.scale(side, side); img.pack()
    return img


def base_of(src):
    return next((n.image for n in src.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and n.outputs['Color'].links and any(l.to_node.type != 'NORMAL_MAP' for l in n.outputs['Color'].links)), None)


def surface(name, img, normal=None, tint=None, rough=0.6, alpha=False, sheen=0.0, sss=0.0, bump=1.0):
    """Povrch z hotového obrázku."""
    mat = bpy.data.materials.new(name); mat.use_nodes = True; mat.use_backface_culling = False
    nt = mat.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img
    out = t.outputs['Color']
    if tint:
        mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
        nt.links.new(out, mix.inputs[6]); mix.inputs[7].default_value = (*srgb(tint), 1); out = mix.outputs[2]
    nt.links.new(out, b.inputs['Base Color'])
    if alpha: nt.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
    b.inputs['Roughness'].default_value = rough; b.inputs['Sheen Weight'].default_value = sheen
    b.inputs['Subsurface Weight'].default_value = sss; b.inputs['Subsurface Radius'].default_value = (0.012, 0.005, 0.003); b.inputs['Subsurface Scale'].default_value = 1
    if normal:
        normal.colorspace_settings.name = 'Non-Color'
        ti = nt.nodes.new('ShaderNodeTexImage'); ti.image = normal; nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = bump
        nt.links.new(ti.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    return mat


def jersey(name, color, **kw):
    """Bavlna v přesné barvě: podklad je béžový, tak ho násobek zároveň vyrovná."""
    return material(name, tex='cotton_jersey', tint=tuple(min(1.0, c / b) for c, b in zip(srgb(color), (0.539, 0.407, 0.337))), **kw)


def knit(name, color):
    """Hladký úplet: dva sloupky oček na dlaždici, čtyři řádky. Výška dá normály i stín mezi očky."""
    n = 256; y, x = np.mgrid[0:n, 0:n] / n; x = (x * 2) % 1; leg = np.abs(x - 0.5) * 2
    yy = (y * 4 - np.abs(x - 0.5) * 1.5) % 1
    h = np.sin(np.pi * yy) ** 0.7 * np.sin(np.pi * np.clip(leg * 0.94 + 0.03, 0, 1)) ** 0.55
    gy, gx = np.gradient(np.pad(h, 1, mode='wrap')); gx, gy = gx[1:-1, 1:-1] * 9, gy[1:-1, 1:-1] * 9
    l = np.sqrt(gx ** 2 + gy ** 2 + 1); nor = np.stack([-gx / l, -gy / l, 1 / l], 2) * 0.5 + 0.5
    r = np.random.default_rng(5); fuzz = 1 + 0.10 * (r.random((n, n)) - 0.5)
    return surface(name, made(name, np.repeat(((0.52 + 0.48 * h) * fuzz)[..., None], 3, 2).astype(np.float32)), made(name + ' normály', nor.astype(np.float32), True), color, 0.9, sheen=0.08)


# ---------------------------------------------------------------- pleť, oči, vlasy

def skin(out, who, rest, look=0.0, nod=0.0, fine=False):
    """Nechá jen viditelnou kůži, sjednotí povrchy a natočí oči. `look` a `nod` jsou stupně pohledu proti hlavě."""
    F = FEATURES[who]; o = out['tělo']
    w = weights(o, ('head', 'neck_01', 'hand_', 'index', 'middle', 'ring', 'pinky', 'thumb')); only(o, [i for i, x in enumerate(w) if x > 0.03])
    o.data.materials[0] = surface(f'{who} kůže', repaint(f'{who} kůže', o, [(asset(*s, ext='.png'), k) for s, k in zip(F['skin'], F['skin_mix'])]), rough=0.5, sss=0.12)
    for p in o.data.polygons: p.material_index = 0
    while len(o.data.materials) > 1: o.data.materials.pop()
    if fine: refine(o)
    # Ze zubů stačí ty, které odhalí úsměv.
    t = out['zuby']; back_ = rest['delta'].inverted(); mouth = min((back_ @ v.co).y for v in t.data.vertices); only(t, [v.index for v in t.data.vertices if (back_ @ v.co).y < mouth + 0.024])
    if not fine: reduce(t, 1400)
    e = out['oči']; balls = [i for i in split(e) if len(i) == 276]; only(e, [k for i in balls for k in i])
    root = os.path.join(MH, PACK['sys'], 'eyes', 'materials'); mix = [(os.path.join(root, f'{c}_eye.png'), k) for c, k in F['eyes']]
    e.data.materials[0] = surface(f'{who} oči', made(f'{who} oči', sum(pixels(p) * k for p, k in mix)[..., :3]), rough=0.08)
    R = rest['delta'].to_3x3(); spin = R @ Matrix.Rotation(math.radians(look), 3, 'Z') @ Matrix.Rotation(math.radians(nod), 3, 'X') @ R.inverted()
    for isl in split(e):
        vs = [e.data.vertices[k] for k in isl]; c = sum((v.co for v in vs), Vector()) / len(vs)
        back = c - R @ Vector((0, -1, 0)) * 0.001
        for v in vs: v.co = back + spin @ (v.co - back)
    shade(e, 180)
    for key, kw in (('eyebrows', dict(alpha=True, tint=F['brow'])), ('eyelashes', dict(alpha=True)), ('zuby', dict(rough=0.25, tint='#f4eee2'))):
        out[key].data.materials[0] = surface(f'{who} {key}', base_of(out[key].data.materials[0]), **kw)
    if 'vlasy' in out: out['vlasy'].data.materials[0] = surface(f'{who} vlasy', base_of(out['vlasy'].data.materials[0]), alpha=True, rough=0.75, tint=F['hair_tint'])


def anatomy(out, solid, rest):
    """Míry hlavy v klidových souřadnicích: rty, uši, oči, brada a povrch hlavy pro posazení čepice a vousů."""
    inv = rest['delta'].inverted(); me = solid.data; co = [inv @ v.co for v in me.vertices]
    names = [m.name if m else '' for m in me.materials]
    pick = lambda key: [co[i] for p in me.polygons if key in names[p.material_index] for i in p.vertices]
    lips = [v for v in pick('lips') if v.z > rest['klid']['head'].z - 0.06]; ears = pick('ears')
    lo = lambda vs, a: min(v[a] for v in vs)
    hi = lambda vs, a: max(v[a] for v in vs)
    faces = [list(p.vertices) for p in me.polygons if all(co[i].z > rest['klid']['neck_01'].z - 0.05 and abs(co[i].x) < 0.13 for i in p.vertices)]
    bvh = BVHTree.FromPolygons(co, faces); front = lo(lips, 1); zl = (lo(lips, 2) + hi(lips, 2)) / 2
    chin = bvh.ray_cast(Vector((0, front + 0.022, zl - 0.14)), UP)[0]
    eyes = [inv @ v.co for v in out['oči'].data.vertices]
    return dict(co=co, faces=faces, bvh=bvh, lips=lips, lip_z=zl, lip_top=hi(lips, 2), lip_low=lo(lips, 2), lip_w=hi(lips, 0), front=front, chin=chin.z if chin else zl - 0.05,
                ear_y=lo(ears, 1), ear_top=hi(ears, 2), ear_low=lo(ears, 2), ear_x=hi(ears, 0), eye_z=(lo(eyes, 2) + hi(eyes, 2)) / 2, top=max(co[i].z for f in faces for i in f))


def tresses(name, locks, mat, shape='plochý', segs=5, soft=0.65, over=None):
    """Prameny vlasů. Každý pramen: kořen, směr od hlavy, směr růstu, ohyb, délka, šířka, barva, zkroucení (poloměr, otáčky, fáze).
    Normály se přiklánějí ven od hlavy, aby se kštice stínovala jako jeden měkký objem a ne jako hromada ostnů."""
    verts, faces, cols, normals, uvs = [], [], [], [], []
    across = (-1.0, 1.0) if shape == 'plochý' else (-1.0, 0.0, 1.0)
    for p, out_, d, flow, L, w, c, (cr, turns, phase) in locks:
        q, d = p.copy(), d.normalized(); base = len(verts)
        for k in range(segs + 1):
            u = k / segs; side = d.cross(out_); side = side.normalized() if side.length > 1e-4 else d.orthogonal().normalized(); up_ = side.cross(d).normalized()
            wk = w * (0.55 + 0.45 * step(0, 0.25, u)) * (1 - step(0.6, 1.05, u) * 0.92); a = phase + turns * 2 * math.pi * u; r = cr * step(0, 0.5, u)
            mid = q + side * math.cos(a) * r + up_ * math.sin(a) * r; tilt = (side + up_ * math.sin(a) * 0.45).normalized(); face = tilt.cross(d); face = face if face.dot(out_) > 0 else -face
            for t in across:
                verts.append(mid + tilt * wk * t + face * wk * (0.5 if t == 0 else 0)); g = 0.62 + 0.55 * u + (0.12 if t == 0 else 0)
                cols.append((c[0] * g, c[1] * g, c[2] * g, 1)); normals.append((out_ * soft + (face + tilt * t * 0.6) * (1 - soft)).normalized()); uvs.append((t * 0.5 + 0.5, u))
            d = (d + flow * 1.6 / segs).normalized(); q = q + d * L / segs
            if over: q = over(q, (k + 1) / segs)
        m = len(across)
        for k in range(segs):
            for i in range(m - 1):
                f = [base + k * m + i, base + k * m + i + 1, base + (k + 1) * m + i + 1, base + (k + 1) * m + i]
                n = (verts[f[1]] - verts[f[0]]).cross(verts[f[3]] - verts[f[0]])
                faces.append(f if n.dot(normals[f[0]]) > 0 else f[::-1])
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.materials.append(mat)
    ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER'); uv = me.uv_layers.new(name='UVMap'); li = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', li)
    ca.data.foreach_set('color', np.array(cols, np.float32)[li].ravel()); uv.data.foreach_set('uv', np.array(uvs, np.float32)[li].ravel())
    o = bpy.data.objects.new(name, me); shade(o, 180); me.normals_split_custom_set_from_vertices(normals)
    return add(o, 'postavy', 'vc')


def scatter(tris, n, seed, density=None):
    """Náhodná místa na trojúhelnících, hustší tam, kde `density` vrací víc."""
    r = random.Random(seed); w = []
    for a, b, c in tris: w.append((b - a).cross(c - a).length * (density((a + b + c) / 3) if density else 1))
    for a, b, c in r.choices(tris, weights=w, k=n):
        u, v = sorted((r.random(), r.random())); yield a * u + b * (v - u) + c * (1 - v), (b - a).cross(c - a).normalized()


def triangles(co, faces): return [(co[f[0]], co[f[i]], co[f[i + 1]]) for f in faces for i in range(1, len(f) - 1)]


def beard_edge(A):
    """Hranice plnovousu v souřadnicích hlavy: od kotlety obloukem ke koutku, knír nad rtem, dole linie čelisti. Vrací vzdálenost od okraje, záporná je mimo vousy."""
    y0, y1 = A['front'] + 0.012, A['ear_y'] + 0.004
    def edge(p):
        ax = abs(p.x); t = min(1.0, max(0.0, (p.y - y0) / (y1 - y0)))
        top = A['lip_z'] + 0.004 + (A['eye_z'] - 0.012 - A['lip_z']) * t ** 2.0
        low = A['chin'] - 0.012 + (A['ear_low'] - 0.004 - A['chin']) * t ** 1.15
        m = min(top - p.z, p.z - low, (y1 + 0.006 - p.y))
        if ax < A['lip_w'] + 0.010 and p.y < y0 + 0.012:            # knír
            m = max(m, min(A['lip_top'] + 0.017 - 0.35 * max(0, ax - 0.012) - p.z, p.z - A['lip_top'] + 0.001))
        lip = min((p - l).length for l in A['lips'][::3]) if p.y < y0 + 0.02 else 1
        return min(m, lip - 0.0035)
    return edge, y0, y1


def shadow(out, who, rest, edge, tone=(0.42, 0.33, 0.27), strength=0.85):
    """Podbarví kůži pod vousy, aby mezi prameny neprosvítala holá brada."""
    o = out['tělo']; me = o.data; inv = rest['delta'].inverted(); uv = me.uv_layers.active.data; n = 1024; acc = np.zeros((n, n), np.float32)
    val = {v.index: step(-0.002, 0.006, edge(inv @ v.co)) for v in me.vertices if (inv @ v.co).y < rest['klid']['head'].y + 0.03 and v.co.z > rest['kosti']['neck_01'][0].z}; me.calc_loop_triangles()
    for t in me.loop_triangles:
        w = [val.get(i, 0.0) for i in t.vertices]
        if max(w) <= 0: continue
        p = np.array([uv[l].uv for l in t.loops]) * n; x0, y0 = np.maximum(np.floor(p.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(p.max(0)).astype(int) + 1, n)
        X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5); d = (p[1][1] - p[2][1]) * (p[0][0] - p[2][0]) + (p[2][0] - p[1][0]) * (p[0][1] - p[2][1])
        if abs(d) < 1e-9: continue
        a = ((p[1][1] - p[2][1]) * (X - p[2][0]) + (p[2][0] - p[1][0]) * (Y - p[2][1])) / d; b = ((p[2][1] - p[0][1]) * (X - p[2][0]) + (p[0][0] - p[2][0]) * (Y - p[2][1])) / d; c = 1 - a - b
        ins = (a > -0.02) & (b > -0.02) & (c > -0.02); acc[y0:y1, x0:x1] = np.where(ins, np.maximum(acc[y0:y1, x0:x1], a * w[0] + b * w[1] + c * w[2]), acc[y0:y1, x0:x1])
    for _ in range(3): acc = (acc + np.roll(acc, 1, 0) + np.roll(acc, -1, 0) + np.roll(acc, 1, 1) + np.roll(acc, -1, 1)) / 5
    img = base_of(o.data.materials[0]); w, h = img.size; a = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(a); a = a.reshape(h, w, 4)
    m = np.repeat(np.repeat(np.clip(acc, 0, 1), h // n, 0), w // n, 1)[..., None] * strength; a[..., :3] *= 1 - m + m * np.array(tone, np.float32)
    img.pixels.foreach_set(a.ravel()); img.update(); img.pack()


def beard(A, rest, n=1500, shades=((0.030, 0.016, 0.010), (0.135, 0.070, 0.038)), width=1.0, segs=3):
    """Plnovous z krátkých pramínků."""
    edge, y0, y1 = beard_edge(A); r = random.Random(3)
    tris = [t for t in triangles(A['co'], A['faces']) if edge((t[0] + t[1] + t[2]) / 3) > -0.004]
    locks = []
    for p, nor in scatter(tris, n * 2, 21, lambda p: 0.5 + step(-0.002, 0.01, edge(p))):
        e = edge(p)
        if e < 0.0005 * r.random() * 4 or len(locks) >= n: continue
        t = min(1.0, max(0.0, (p.y - y0) / (y1 - y0))); stache = p.z > A['lip_top'] - 0.002 and p.y < y0 + 0.012 and abs(p.x) < A['lip_w'] + 0.012; s = 1 if p.x > 0 else -1
        chin = step(A['lip_low'], A['chin'], p.z) * (1 - t)
        if stache: flow = Vector((s * min(1, abs(p.x) / 0.012) * 0.9, -0.15, -0.75)); L = 0.0125
        else: flow = Vector((-s * 0.12, -0.25 - 0.2 * chin, -1)); L = 0.0085 + 0.012 * chin
        swirl = noise.noise_vector(p * 60) * 0.55; L *= (0.45 + 0.55 * step(0, 0.010, e)) * r.uniform(0.75, 1.2)
        d = nor * 0.55 + flow.normalized() * 0.8 + swirl * 0.5; k = r.random() ** 1.7; c = tuple(x + (y - x) * k for x, y in zip(*shades))
        locks.append((p - nor * 0.0006, nor, d, flow.normalized() * 0.55 + swirl, L, r.uniform(0.0009, 0.0017) * width, c, (0.0008, r.uniform(0.2, 0.7), r.random() * 6)))
    o = tresses('vousy', locks, material('vousy', vcol=True, rough=0.55, sheen=0.15, double=True), segs=segs, soft=0.55); o.data.transform(rest['delta'])
    return o


def mop(scalp, rest, n=930, shades=((0.017, 0.009, 0.006), (0.080, 0.042, 0.024)), width=1.0, segs=7, keep=None, length=1.1, curl_=1.15, name='kštice'):
    """Rozcuchané vlnité vlasy. Pramen vyroste z hlavy, ohne se podél ní a zvlní; sousední prameny mají společný směr i fázi vlny, takže drží v chomáčích."""
    r = random.Random(11); inv = rest['delta'].inverted(); co = [inv @ v.co for v in scalp.data.vertices]
    c0 = rest['klid']['head'] + Vector((0, 0.012, 0.085)); tris = triangles(co, [list(p.vertices) for p in scalp.data.polygons]); locks = []
    for p, _ in scatter(tris, n, 11, keep):
        o_ = (p - c0).normalized(); top = max(0, o_.z); front = step(0.0, 0.09, c0.y - p.y)
        clump = noise.noise_vector(p * 19); clump -= o_ * clump.dot(o_); loose = noise.noise_vector(p * 70 + Vector((3, 1, 7)))
        L = length * (0.030 + 0.034 * step(-0.15, 0.7, o_.z) + 0.006 * front * top) * (1 - 0.38 * front * step(0.8, 0.5, top)) * r.uniform(0.75, 1.2)
        flow = Vector((0.25 * o_.x, -0.75 * top * (0.35 + front) + 0.35 * (1 - top) * (1 - front), -0.9 + 0.75 * top)); flow -= o_ * flow.dot(o_); flow = flow.normalized() + clump * 1.7 + loose * 0.3
        d = o_ * (0.75 + 0.35 * top) + flow * 0.8; k = r.random() ** 1.5; c = tuple(x + (y - x) * k for x, y in zip(*shades))
        locks.append((p - o_ * 0.007, o_, d, flow * 0.75 - o_ * 0.62, L, r.uniform(0.0030, 0.0052) * width, c, (0.0062 * curl_ * r.uniform(0.7, 1.25), 0.9 * curl_ * r.uniform(0.8, 1.25), noise.noise(p * 16) * 12)))
    # Pramen se nesmí zabořit do účesu pod sebou, jinak prosvítá holý povrch.
    big = max(split(scalp), key=len); mine = set(big); shell = BVHTree.FromPolygons(co, [list(p.vertices) for p in scalp.data.polygons if p.vertices[0] in mine])
    def over(q, u):
        loc, nor, _, _ = shell.find_nearest(q); nor = nor if nor.dot(loc - c0) > 0 else -nor; h = (q - loc).dot(nor); need = 0.002 + 0.004 * u
        return q + nor * (need - h) if h < need else q - nor * (h - 0.014) * 0.75 if h > 0.014 else q      # ani trčet jako anténa
    o = tresses(name, locks, material('kštice', vcol=True, rough=0.48, double=True), 'střecha', segs, 0.62, over); o.data.transform(rest['delta'])
    return o


# ---------------------------------------------------------------- oblečení a doplňky

def beanie(A, rest, mat, ribs=50, per=4, crown=15):
    """Pletená čepice střižená na míru hlavě: paprsky ze středu hlavy najdou povrch, na něj sedne ohrnutý lem a žebrovaný vršek."""
    C = Vector((0, rest['klid']['head'].y + 0.012, A['ear_top'] - 0.004)); nu = ribs * per; nf = 64
    phis = np.radians(np.linspace(-32, 90, nf)); az = 2 * np.pi * np.arange(nu) / nu; R = np.zeros((nu, nf))
    for i in range(0, nu, 2):
        for j, f in enumerate(phis):
            d = Vector((math.cos(f) * math.cos(az[i]), math.cos(f) * math.sin(az[i]), math.sin(f))); hit = A['bvh'].ray_cast(C + d * 0.3, -d)
            R[i, j] = 0.3 - hit[3] if hit[0] else 0.08
    R[1::2] = (R[::2] + np.roll(R[::2], -1, 0)) / 2
    for j in range(nf - 2, -1, -1): R[:, j] = np.minimum(R[:, j], R[:, j + 1] + 0.0016)      # uši nesmí lem vyboulit
    for _ in range(14): R = (np.roll(R, per, 0) + np.roll(R, -per, 0) + 2 * R) / 4
    for _ in range(4): R[:, 1:-1] = (R[:, :-2] + R[:, 2:] + 2 * R[:, 1:-1]) / 4
    R[:, -1] = R[:, -1].mean()
    side, front, back = A['ear_top'] - 0.007, A['eye_z'] + 0.035, A['ear_top'] - 0.030
    cuff = [(0.005, 0.003), (-0.002, 0.004), (-0.0055, 0.0075), (-0.004, 0.0115), (0.003, 0.0142), (0.015, 0.0152), (0.029, 0.0152), (0.041, 0.0144), (0.0475, 0.0122), (0.0500, 0.0098), (0.0485, 0.0076)]
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap'); rows = [[] for _ in range(len(cuff) + crown)]; arc = {}; run = np.concatenate([[0], np.cumsum([max(0.0025, math.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(cuff, cuff[1:])])])
    for i in range(nu):
        a = az[i]; s_ = math.sin(a); brim = side + (front - side) * max(0, -s_) ** 1.6 + (back - side) * max(0, s_) ** 1.3
        x, z = np.cos(phis) * R[i], np.sin(phis) * R[i] + C.z; j0 = int(np.argmax(z > brim)); xs, zs = x[max(0, j0 - 6):], z[max(0, j0 - 6):]
        s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(xs), np.diff(zs)))]); s0 = float(np.interp(brim, zs, s)); S = s[-1] - s0
        def at(q, off):
            xq, zq = float(np.interp(s0 + q, s, xs)), float(np.interp(s0 + q, s, zs)); x2, z2 = float(np.interp(s0 + q + 0.004, s, xs)), float(np.interp(s0 + q + 0.004, s, zs)); x1, z1 = float(np.interp(s0 + q - 0.004, s, xs)), float(np.interp(s0 + q - 0.004, s, zs))
            t = Vector((x2 - x1, z2 - z1)); t = t.normalized() if t.length > 1e-6 else Vector((-1, 0)); nx, nz = t.y, -t.x
            return max(0.0, xq + nx * off), zq + nz * off
        ridge = math.cos(a * ribs); prof = [(q, o + 0.0013 * ridge * step(0.004, 0.012, o)) for q, o in cuff]
        for k in range(crown):
            u = (k + 0.35) / (crown - 1 + 0.35); q = 0.046 + (S - 0.046) * u; fade = (1 - u) ** 0.6
            prof.append((q, 0.0068 + 0.0145 * step(-0.05, 0.6, u) + 0.0012 * ridge * fade + 0.003 * math.cos(a * 8) * step(0.62, 0.9, u) * (1 - step(0.93, 1, u))))
        for k, (q, off) in enumerate(prof):
            rr, zz = at(q, off); u = max(0.0, (q - 0.05) / (S - 0.05))
            v = Vector((rr * math.cos(a), rr * math.sin(a) + C.y, zz)); v += Vector((0, 0.010 * u ** 1.6, 0)); v += 0.0042 * noise.noise_vector(v * 21) * step(0.02, 0.5, u)
            nv = bm.verts.new(v); arc[nv] = float(run[k]) if k < len(cuff) else float(run[-1]) + q - 0.044; rows[k].append(nv)
    for k in range(len(rows) - 1):
        for i in range(nu):
            f = bm.faces.new((rows[k][i], rows[k][(i + 1) % nu], rows[k + 1][(i + 1) % nu], rows[k + 1][i]))
            for loop, col in zip(f.loops, (i, i + 1, i + 1, i)): loop[uvl].uv = (col / per + 0.5, arc[loop.vert] / 0.0135)
    bm.faces.new(rows[-1]); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = from_bmesh(bm, 'čepice', mat, 'postavy', 'vc', 180); o.data.transform(rest['delta'])
    return o, lambda p: side + (front - side) * max(0, -(p.y - C.y) / max(1e-4, math.hypot(p.x, p.y - C.y))) ** 1.6 + (back - side) * max(0, (p.y - C.y) / max(1e-4, math.hypot(p.x, p.y - C.y))) ** 1.3


def hood_down(neck, back, mat, size=1.0):
    """Shrnutá kapuce: silný límec kolem krku a pytel na zádech."""
    neck, back = Vector(neck), Vector(back)
    up = Vector((0, 0, 1)); side = up.cross(back).normalized()
    bm = bmesh.new(); nu, nv = 56, 22; rows = []
    for i in range(nu):
        a = 2 * math.pi * i / nu
        k = 0.5 + 0.5 * math.cos(a)                 # 1 vzadu, 0 pod bradou
        c = neck + (side * math.sin(a) * 0.092 + back * (math.cos(a) * 0.082 + 0.012)) * size + up * (0.018 - 0.055 * (1 - k) ** 1.5 - 0.012 * k)
        out_ = (side * math.sin(a) + back * math.cos(a)).normalized()
        r, h = (0.017 + 0.036 * k ** 1.6) * size, (0.024 + 0.022 * k ** 1.4) * size
        ring = []
        for j in range(nv):
            b = 2 * math.pi * j / nv
            sagx, sagz = 0.03 * k * max(0, -math.sin(b)), -0.075 * k ** 2 * max(0, math.cos(b)) * max(0, 0.6 - math.sin(b))
            fold = 0.006 * noise.noise(Vector((a * 2.6, b * 1.3, 4))) + 0.004 * math.sin(a * 9 + b * 2) * k
            ring.append(bm.verts.new(c + out_ * (math.cos(b) * (r + fold) + r * 0.55 + sagx) + up * (math.sin(b) * (h + fold) + sagz)))
        rows.append(ring)
    for i in range(nu):
        for j in range(nv): bm.faces.new((rows[i][j], rows[(i + 1) % nu][j], rows[(i + 1) % nu][(j + 1) % nv], rows[i][(j + 1) % nv]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = from_bmesh(bm, 'kapuce', mat, 'postavy', 'vc', 180); refine(o); boxuv(o, 0.16)
    return o


def sneakers(shoe, rest, who, canvas, stripe):
    """Plátěné tenisky na kopytě z MakeHuman: gumová podrážka, špička, proužek a tkaničky. Vlastní barvy, žádné cizí značky."""
    up = jersey(f'plátno {who}', canvas, normal=0.8, double=True); rubber = material('guma', color='#d6cfbf', rough=0.62); line = material(f'proužek {who}', color=stripe, rough=0.6); lace = material('tkaničky', color='#e2dccd', rough=0.9)
    made_ = []
    for isl in split(shoe):
        if len(isl) < 300: continue
        keep = set(isl); co = [v.co.copy() for v in shoe.data.vertices]; s = 'l' if sum(co[i].x for i in isl) > 0 else 'r'
        toe = min((co[i] for i in isl), key=lambda v: v.y); heel = max((co[i] for i in isl), key=lambda v: v.y); ax = Vector((toe.x - heel.x, toe.y - heel.y, 0)); size = ax.length; ax.normalize(); lat = UP.cross(ax)
        zb = min(co[i].z for i in isl); org = Vector((heel.x, heel.y, zb)); L = lambda p: ((p - org).dot(ax) / size, (p - org).dot(lat), p.z - zb)
        faces = [list(p.vertices) for p in shoe.data.polygons if p.vertices[0] in keep]; bvh = BVHTree.FromPolygons(co, faces)
        # Svršek; spodek zakryje podrážka.
        me = bpy.data.meshes.new('teniska'); idx = {i: k for k, i in enumerate(isl)}; me.from_pydata([co[i] for i in isl], [], [[idx[i] for i in f] for f in faces]); me.materials.append(up)
        o = bpy.data.objects.new('teniska', me); shade(o, 180); add(o, 'postavy', 'vc'); boxuv(o, 0.12); mine = [o]
        # Podrážka podle obrysu chodidla.
        flat = [Vector((co[i].x, co[i].y)) for i in isl if L(co[i])[2] < 0.045]; hull = [flat[i] for i in convex_hull_2d(flat)]; n = 44; per = [0.0]
        for a, b in zip(hull, hull[1:] + hull[:1]): per.append(per[-1] + (b - a).length)
        ring = []
        for k in range(n):
            t = per[-1] * k / n; j = next(j for j in range(len(hull)) if per[j + 1] >= t); a, b = hull[j], hull[(j + 1) % len(hull)]; ring.append(a.lerp(b, (t - per[j]) / max(1e-6, per[j + 1] - per[j])))
        for _ in range(2): ring = [(ring[k - 1] + ring[k] * 2 + ring[(k + 1) % n]) / 4 for k in range(n)]
        turn_ = sum((b - a).cross(c - b) for a, b, c in zip(ring, ring[1:], ring[2:])); sg = 1 if turn_ > 0 else -1
        nrm = [Vector(((ring[(k + 1) % n] - ring[k - 1]).y, -(ring[(k + 1) % n] - ring[k - 1]).x)).normalized() * sg for k in range(n)]
        def loop(off, z):
            r = []
            for p, m in zip(ring, nrm):
                u = (Vector((p.x, p.y, 0)) - org).dot(ax) / size; o_ = off + 0.004 * step(0.80, 1.0, u); q = Vector((p.x + m.x * o_, p.y + m.y * o_, 0)); r.append(Vector((q.x, q.y, zb + z + 0.008 * step(0.8, 1.05, u))))
            return r
        bm = bmesh.new(); rows = [[bm.verts.new(p) for p in loop(off, z)] for off, z in ((-0.008, -0.006), (-0.003, -0.005), (-0.0012, -0.002), (-0.0008, 0.018), (-0.002, 0.0215), (-0.012, 0.0235))]
        for a, b in zip(rows, rows[1:]):
            for k in range(n): bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
        bm.faces.new(rows[0]); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); mine.append(from_bmesh(bm, 'podrážka', rubber, 'postavy', 'vc', 45))
        mine.append(tube(loop(-0.0009, 0.0145), 0.0012, line, 'proužek', seg=4, res=1, group='postavy', cyclic=True, smooth=False))
        # Gumová špička.
        cap = [f for f in faces if (lambda q: q[0] > 0.80 + 3.2 * q[1] ** 2 * 10 and q[2] > 0.008)(L(sum((co[i] for i in f), Vector()) / len(f)))]; ids = sorted({i for f in cap for i in f}); idx = {i: k for k, i in enumerate(ids)}
        me = bpy.data.meshes.new('špička'); me.from_pydata([co[i] + shoe.data.vertices[i].normal * 0.0016 for i in ids], [], [[idx[i] for i in f] for f in cap]); me.materials.append(rubber); o = bpy.data.objects.new('špička', me); shade(o, 180); mine.append(add(o, 'postavy', 'vc'))
        # Tkaničky přes nárt.
        for k in range(6):
            u = 0.735 - 0.048 * k; pts = []
            for v in (-0.021, -0.012, 0.0, 0.012, 0.021):
                p = org + ax * (u * size + (0.004 if k % 2 else -0.004) * (v / 0.021)) + lat * v + UP * 0.25; h = bvh.ray_cast(p, -UP)
                if h[0]: pts.append(h[0] + h[1] * 0.0014)
            if len(pts) == 5: mine.append(tube(pts, 0.0021, lace, 'tkanička', seg=4, res=2, group='postavy'))
        for o in mine: o.data.transform(rest[f'foot_{s}'])
        made_ += mine
    return made_


def strap(name, path, cover, mat, width=0.045, thick=0.008, lift=0.007, samples=34):
    """Popruh přitisknutý k oblečení. Každý bod cesty má i směr, odkud se na látku dívá, takže popruh nikdy neskončí pod ní."""
    dense = []
    for i in range(samples + 1):
        t = i / samples * (len(path) - 1); k = min(int(t), len(path) - 2); f = t - k; q = []
        for c in (0, 1):
            p0, p1, p2, p3 = (Vector(path[min(len(path) - 1, max(0, j))][c]) for j in (k - 1, k, k + 1, k + 2))
            q.append(0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f ** 3))
        dense.append((q[0], q[1].normalized()))
    pos, nor = [], []
    for p, d in dense:
        h = cover.ray_cast(p + d * 0.075, -d, 0.16); n = h[1] if h[0] and h[1].dot(d) > 0 else (-h[1] if h[0] else d)
        pos.append((h[0] if h[0] else p) + d * lift); nor.append((n + d).normalized())
    for _ in range(5):
        pos = [pos[0], *[(a + b * 2 + c) / 4 for a, b, c in zip(pos, pos[1:], pos[2:])], pos[-1]]; nor = [nor[0], *[(a + b * 2 + c).normalized() for a, b, c in zip(nor, nor[1:], nor[2:])], nor[-1]]
    for k in range(5): pos[-1 - k] = dense[-1 - k][0].lerp(pos[-1 - k], k / 5)          # spodní konec vede volně k batohu
    # Vyhlazení mohlo popruh zabořit do záhybu, proto se ještě jednou zvedne nad látku.
    for i, (p, d) in enumerate(dense[:-5]):
        h = cover.ray_cast(pos[i] + d * 0.05, -d, 0.06)
        if h[0] and (h[0] - pos[i]).dot(d) > -lift: pos[i] = h[0] + d * lift
    bm = bmesh.new(); rows = []
    for i, (p, n) in enumerate(zip(pos, nor)):
        t = (pos[min(i + 1, samples)] - pos[max(i - 1, 0)]).normalized(); s = t.cross(n).normalized(); n = s.cross(t).normalized(); n = n if n.dot(dense[i][1]) > 0 else -n
        rows.append([bm.verts.new(p + s * width / 2 * x + n * thick * y) for x, y in ((-1, -0.4), (-1, 0.6), (-0.82, 1), (0.82, 1), (1, 0.6), (1, -0.4))])
    for a, b in zip(rows, rows[1:]):
        for k in range(5): bm.faces.new((a[k], a[k + 1], b[k + 1], b[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); o = from_bmesh(bm, name, mat, 'postavy', 'vc', 50); boxuv(o, 0.14)
    return o


def rucksack(rest, coat):
    """Batoh na zádech, z předku jsou vidět hlavně popruhy. Popruhy leží na bundě v její konečné podobě."""
    m = jersey('batoh', '#2b2d31', normal=0.9); dark = jersey('batoh tmavý', '#1c1d20', normal=0.9)
    D = rest['spine_03']; made_ = []; back = D @ Vector((0, 0.165, 1.27))
    hit = coat.ray_cast(D @ Vector((0, 0.5, 1.30)), (D.to_3x3() @ Vector((0, -1, 0))).normalized()); y = (D.inverted() @ hit[0]).y if hit[0] else 0.15
    for size, at, mat, puff in (((0.29, 0.13, 0.43), (0, y + 0.068, 1.265), m, 0.02), ((0.23, 0.06, 0.20), (0, y + 0.15, 1.17), dark, 0.012)):
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=7, use_grid_fill=True)
        for v in bm.verts:
            c = v.co * 2; k = (1 - abs(c.x) ** 4) * (1 - abs(c.y) ** 4) * (1 - abs(c.z) ** 4); q = Vector((c.x * math.sqrt(1 - 0.42 * c.y ** 2 - 0.3 * c.z ** 2 + 0.2 * c.y ** 2 * c.z ** 2), c.y * math.sqrt(1 - 0.42 * c.x ** 2 - 0.3 * c.z ** 2 + 0.2 * c.x ** 2 * c.z ** 2), c.z * math.sqrt(1 - 0.3 * c.y ** 2 - 0.3 * c.x ** 2 + 0.2 * c.y ** 2 * c.x ** 2)))
            v.co = Vector((q.x * size[0], q.y * size[1], q.z * size[2])) / 2 + Vector(at); v.co += noise.noise_vector(v.co * 11) * 0.007
        o = from_bmesh(bm, 'batoh', mat, 'postavy', 'vc', 180); boxuv(o, 0.16); o.data.transform(D); made_.append(o)
    for s in (-1, 1):
        path = [((s * 0.080, y + 0.03, 1.44), (0, 1, 0.3)), ((s * 0.090, 0.085, 1.485), (0, 0.8, 0.8)), ((s * 0.108, 0.03, 1.515), (0, 0.2, 1)), ((s * 0.118, -0.04, 1.495), (0, -0.4, 0.9)), ((s * 0.127, -0.10, 1.42), (0, -0.95, 0.35)),
                ((s * 0.137, -0.125, 1.33), (s * 0.1, -1, 0)), ((s * 0.150, -0.11, 1.24), (s * 0.4, -0.9, 0)), ((s * 0.160, -0.05, 1.17), (s * 0.85, -0.5, 0)), ((s * 0.165, 0.03, 1.13), (s, 0, 0)), ((s * 0.13, y + 0.03, 1.09), (s * 0.6, 0.8, 0))]
        made_.append(strap('popruh', [(D @ Vector(p), D.to_3x3() @ Vector(d).normalized()) for p, d in path], coat, dark))
    return made_


def neckphones(rest, torso):
    """Sluchátka shozená kolem krku: mušle leží na klíčních kostech, most jde za krkem."""
    black = material('sluchátka černá', color='#1b1c1f', rough=0.42); soft = material('náušníky', color='#26262a', rough=0.75); steel = material('sluchátka kov', color='#8d9096', rough=0.35, metal=0.9)
    D = rest['spine_03']; made_ = []; cups = []
    for s in (-1, 1):
        axis = Vector((s * 0.50, -0.80, 0.34)).normalized(); p = D @ Vector((s * 0.080, -0.30, 1.445)); h = torso.ray_cast(p, D.to_3x3() @ Vector((0, 1, 0)))
        c = (D.inverted() @ h[0] if h[0] else Vector((s * 0.08, -0.12, 1.445))) + axis * 0.012; q = Vector((0, 0, 1)).rotation_difference(axis).to_matrix().to_4x4(); cups.append(c)
        for prof, mat in (([(0, 0.0), (0.030, 0.0), (0.039, 0.004), (0.041, 0.011), (0.037, 0.017), (0.030, 0.018)], soft), ([(0.034, 0.016), (0.037, 0.018), (0.037, 0.028), (0.032, 0.034), (0.018, 0.0365), (0, 0.037)], black), ([(0.0195, 0.0360), (0.0205, 0.0382), (0.0225, 0.0380), (0.0235, 0.0350)], steel)):
            o = lathe(prof, (0, 0, 0), mat, seg=26, name='sluchátka', group='postavy'); shade(o, 40); o.data.transform(Matrix.Translation(c) @ q); made_.append(o)
    r, l = cups
    arc_ = [l + Vector((0.012, 0.0, 0.040)), Vector((0.108, -0.050, 1.512)), Vector((0.092, 0.018, 1.540)), Vector((0.052, 0.062, 1.553)), Vector((0, 0.076, 1.556)), Vector((-0.052, 0.062, 1.553)), Vector((-0.092, 0.018, 1.540)), Vector((-0.108, -0.050, 1.512)), r + Vector((-0.012, 0.0, 0.040))]
    made_.append(tube(arc_, 0.0075, black, 'sluchátka', seg=8, res=6, group='postavy')); made_.append(tube(arc_[2:7], 0.011, soft, 'sluchátka', seg=8, res=6, group='postavy'))
    for c, e in ((l, arc_[0]), (r, arc_[-1])): made_.append(tube([e + Vector((0, 0, 0.02)), e, c + Vector((0.030 if c.x > 0 else -0.030, -0.018, 0.018)), c + Vector((0.012 if c.x > 0 else -0.012, -0.022, 0.004))], 0.0045, black, 'sluchátka', seg=6, res=5, group='postavy'))
    for o in made_: o.data.transform(D)
    return made_


FEATURES = {
    'hráč': dict(macro=dict(gender=1.0, age=0.5, muscle=0.48, weight=0.42, height=0.52, proportions=0.66),
                 targets={'mouth-corner-puller': 0.72, 'mouth-dimples-in': 0.35, 'eyebrows-left-inner-up': 0.25, 'eyebrows-right-inner-up': 0.25, 'eyebrows-left-up': 0.2, 'eyebrows-right-up': 0.2, 'head-oval': 0.55, 'nose-scale-horiz-decr': 0.35},
                 skin=(('skins2', 'skins', 'jartur69_old_slavic_male_with_genitals_and_beard'), ('skins2', 'skins', 'jartur69_middleage_slavic_male_with_genitals_and_beard')), skin_mix=(0.5, 0.5), hair=('sys', 'hair', 'short02'), hair_tint='#4a3a30',
                 brows=('sys', 'eyebrows', 'eyebrow012'), brow='#6b5040', eyes=(('brownlight', 0.45), ('brown', 0.30), ('green', 0.25)),
                 clothes={'mikina': ('shirts', 'clothes', 'toigo_fisherman_sweater'), 'džíny': ('sys', 'clothes', 'male_casualsuit04'), 'boty': ('sys', 'clothes', 'shoes06')}),
    'Karel': dict(macro=dict(gender=1.0, age=0.55, muscle=0.55, weight=0.58, height=0.56, proportions=0.5),
                  targets={'mouth-corner-puller': 0.9, 'mouth-elevation': 0.16, 'mouth-part-later': 0.16, 'eyebrows-left-up': 0.32, 'eyebrows-right-up': 0.32, 'eye-left-slit': 0.12, 'eye-right-slit': 0.12, 'head-round': 0.4, 'l-cheek-volume-incr': 0.2, 'r-cheek-volume-incr': 0.2},
                  skin=(('skins2', 'skins', 'jartur69_old_slavic_male_with_genitals_and_beard'),), skin_mix=(1.0,), hair=('sys', 'hair', 'short04'), hair_tint='#8a6a55',
                  brows=('sys', 'eyebrows', 'eyebrow001'), brow='#6b5040', eyes=(('brown', 0.40), ('brownlight', 0.40), ('green', 0.20)),
                  clothes={'bunda': ('sys', 'clothes', 'male_casualsuit05'), 'tričko': ('shirts', 'clothes', 'toigo_fisherman_sweater'), 'džíny': ('sys', 'clothes', 'male_casualsuit01'), 'boty': ('sys', 'clothes', 'shoes06')}),
}


# Výraz jen pro portrét, herní tvář zůstává.
SMILE = {'hráč': {'mouth-corner-puller': 0.85},
         'Karel': {'mouth-part-later': 0.0, 'mouth-elevation': 0.0, 'mouth-corner-puller': 1.0, 'eyebrows-left-inner-up': 0.3, 'eyebrows-right-inner-up': 0.3, 'eye-left-slit': 0.0, 'eye-right-slit': 0.0}}


def spawn(who, smile=None):
    F = FEATURES[who]; rig, parts = human(who, **{**F, 'targets': {**F['targets'], **(smile or {})}})
    shoes = bpy.data.objects.new('kopyto', parts['boty'].data.copy()); bpy.context.scene.collection.objects.link(shoes)
    only(parts['boty'], [i for s in split(parts['boty']) if len(s) < 300 for i in s if parts['boty'].data.vertices[i].co.z < 0.17])      # z původních bot zůstanou ponožky
    return rig, parts, shoes


def seat(out, world, who):
    e = bpy.data.objects.new(who, None); collect('postavy').objects.link(e); e.matrix_world = world
    for o in out.values():
        for x in (o if isinstance(o, list) else [o]): x.parent = e; x['who'] = who
    return e, out


def wear_player(out, solid, rest, shoes, hands, fine=False):
    """Mikina s kapucí, džíny, tenisky a vlasy hráče."""
    A = anatomy(out, solid, rest)
    only(out['džíny'], split(out['džíny'])[0]); src = out['džíny'].data.materials[0]; refine(out['džíny'])
    out['džíny'].data.materials[0] = surface('hráč džíny', repaint('hráč džíny', out['džíny'], [(base_of(src).filepath_from_user(), 1)]), rough=0.85, tint='#8f98a8')
    out['ponožky'] = out.pop('boty'); out['ponožky'].data.materials[0] = jersey('ponožky', '#77797d')
    out['tenisky'] = sneakers(shoes, rest, 'hráč', '#474d58', '#2b3a55')
    sweater = out['mikina']; sweater.data.materials[0] = cloth = jersey('mikina', '#b9852a', sheen=0.08, normal=0.8)
    refine(sweater); neck = rest['kosti']['neck_01'][0]; low = min(v.co.z for v in sweater.data.vertices)
    def pins(v):
        if min((v.co - h).length for h in hands) < 0.06 or (v.co - neck).length < 0.11: return 1.0
        return 0.75 if v.co.z < low + 0.05 else 0.0
    t = time.time(); simulate(sweater, [solid], frames=40, puff=0.02, pins=pins); print('látka', round(time.time() - t, 1), 's', flush=True); refine(sweater); crumple(sweater, 0.007, 12, 2); crumple(sweater, 0.0025, 31, 5)
    if not fine: reduce(sweater, 20000)
    boxuv(sweater, 0.16)
    back = rest['neck_01'].to_3x3() @ Vector((0, 1, 0)); back.z = 0; back.normalize(); out['kapuce'] = hood_down(neck + Vector((0, 0.02, 0.02)), back, cloth, 0.86)
    cords(out, rest, sweater)
    if not fine: reduce(out['kapuce'], 5200)
    out['kštice'] = mop(out['vlasy'], rest, *((6500, ((0.017, 0.009, 0.006), (0.080, 0.042, 0.024)), 0.36, 11) if fine else ()))
    out['jeans'] = out.pop('džíny'); bpy.data.objects.remove(solid); bpy.data.objects.remove(shoes)


def cords(out, rest, sweater):
    """Tkanice kapuce visí na hrudi."""
    t = tree(sweater); m = material('tkanice', color='#e8dfc8', rough=0.9); D = rest['spine_03']; out['tkanice'] = []
    for s in (-1, 1):
        pts = []
        for k in range(6):
            h = t.ray_cast(D @ Vector((s * (0.034 + 0.004 * math.sin(k * 1.7)), -0.4, 1.445 - 0.031 * k)), D.to_3x3() @ Vector((0, 1, 0)))
            if h[0] and (not pts or (h[0] - pts[-1]).length < 0.05): pts.append(h[0] + h[1] * 0.004)
        if len(pts) > 2: out['tkanice'].append(tube(pts, 0.0026, m, 'tkanice', seg=6, res=4, group='postavy'))


def wear_karel(out, solid, rest, shoes, hands, fine=False):
    """Čepice, vousy, rozepnutá bunda přes tričko, sluchátka, batoh, džíny a tenisky Karla."""
    A = anatomy(out, solid, rest)
    shirt = out['tričko']
    shirt.data.materials[0] = jersey('tričko', '#80838a', normal=0.7); refine(shirt); crumple(shirt, 0.004, 14, 5)
    if not fine: reduce(shirt, 4500)
    boxuv(shirt, 0.16)
    legs = out['džíny']; src = legs.data.materials[0]
    legs.data.materials[0] = surface('Karel džíny', repaint('Karel džíny', legs, [(base_of(src).filepath_from_user(), 1)]), normal_of(src), '#8d95a6', 0.85); shade(legs, 180)
    coat = out['bunda']; src = coat.data.materials[0]; only(coat, max(split(coat), key=len))
    coat.data.materials[0] = surface('Karel bunda', repaint('Karel bunda', coat, [(base_of(src).filepath_from_user(), 1)], '#1b414a', 1.25), normal_of(src), rough=0.72, sheen=0.12)
    # Simulace by kapsy a lem zmuchlala, bunda drží tvar střihu a záhyby dostane jen na rukávech a u pasu.
    refine(coat); sleeve = weights(coat, ('upperarm', 'lowerarm')); normals = [v.normal.copy() for v in coat.data.vertices]
    for v, n, w in zip(coat.data.vertices, normals, sleeve): v.co += n * (noise.noise(v.co * 15) * 0.006 + (noise.noise(v.co * 24 + Vector((4, 0, 0))) * 0.010 + 0.002) * w)
    out['ponožky'] = out.pop('boty'); out['ponožky'].data.materials[0] = jersey('ponožky', '#77797d')
    out['tenisky'] = sneakers(shoes, rest, 'Karel', '#4a4e55', '#8c2f2a')
    out['čepice'], brim = beanie(A, rest, knit('čepice', '#7c2326'), per=8 if fine else 4, crown=26 if fine else 15)
    inv = rest['delta'].inverted(); hair = out['vlasy']
    # Vlasy nad lemem čepice zmizí, dole vykukují.
    only(hair, [v.index for v in hair.data.vertices if (inv @ v.co).z < brim(inv @ v.co) + 0.022 and (inv @ v.co).y > A['ear_y'] - 0.012])
    out['kštice'] = mop(hair, rest, 900 if fine else 260, width=0.5 if fine else 0.7, segs=4, keep=lambda p: 1.0 if p.z < brim(p) + 0.004 and p.y > A['ear_y'] + 0.012 else 0.0, length=0.62)
    shadow(out, 'Karel', rest, beard_edge(A)[0])
    out['vousy'] = beard(A, rest, *((6500, ((0.030, 0.016, 0.010), (0.135, 0.070, 0.038)), 0.55, 5) if fine else (2500, ((0.030, 0.016, 0.010), (0.135, 0.070, 0.038)), 0.85)))
    out['sluchátka'] = neckphones(rest, tree(coat, shirt)); out['batoh'] = rucksack(rest, tree(coat))
    bpy.data.objects.remove(solid); bpy.data.objects.remove(shoes)


def fit_karel(parts):
    """Úpravy střihu v klidové póze, než oblečení ohne kostra: rozhrnutá bunda, tričko přes pásek, džíny bez košile z původní sady."""
    legs, shirt, coat = parts['džíny'], parts['tričko'], parts['bunda']
    only(legs, [v.index for v in legs.data.vertices if v.co.z < 0.985 and abs(v.co.x) < 0.3])
    arm = weights(shirt, ('upperarm', 'lowerarm', 'hand')); only(shirt, [i for i, w in enumerate(arm) if w < 0.35])
    for v in shirt.data.vertices:
        k = step(1.10, 0.97, v.co.z); v.co += Vector((-v.co.x * 0.04, 0.0 if v.co.y > 0 else -0.011 * step(0.13, 0.08, abs(v.co.x)), -0.022)) * k
    arm = weights(coat, ('upperarm', 'lowerarm', 'hand'))
    for v, w in zip(coat.data.vertices, arm):
        x, y, z = v.co
        if y > 0.02 or w > 0.5 or abs(x) > 0.2 or z < 0.85: continue
        k = (0.012 + 0.040 * step(1.5, 1.1, z) if z < 1.5 else 0.012) * (1 - (abs(x) / 0.2) ** 1.5) * (1 - w * 2) * step(0.02, -0.03, y); nx = x + (k if x > 0 else -k)
        v.co.x = nx; v.co.y += (nx * nx - x * x) / 0.34


def sit(rig, last, keys):
    """Posadí kostru ke stolu. `last` jsou body bot v klidové póze, `keys` místa pravé a levé ruky v souřadnicích postavy. Vrací zápěstí."""
    root = rig.pose.bones['pelvis']; bpy.context.view_layer.update()
    hip = rig.pose.bones['thigh_l'].head.z
    root.matrix = Matrix.Translation((0, 0.05, 0.575 - hip)) @ root.matrix; bpy.context.view_layer.update()
    turn(rig, 'spine_01', x=4); turn(rig, 'spine_02', x=6, z=-3); turn(rig, 'spine_03', x=7, z=-4)
    turn(rig, 'neck_01', x=3, z=-10); turn(rig, 'head', x=-10, y=2, z=-20)
    wrists = []
    for side, sx, foot, yaw, pitch in (('l', 1, (0.175, -0.37), 10, 0), ('r', -1, (-0.165, -0.27), -8, 12)):
        plant(rig, side, foot, yaw, pitch, (sx * 0.2, -1.3, 0.9), last, 0.006)
        # Konečky prstů dosednou přesně na klávesy: zápěstí se posouvá, dokud prsty nejsou na místě.
        key = Vector(keys[0 if side == 'r' else 1]); wrist = key + Vector((sx * 0.02, 0.14, 0.06))
        for _ in range(5):
            reach(rig, (f'upperarm_{side}', f'lowerarm_{side}'), wrist, (sx * 0.62, 0.25, 0.60)); orient(rig, side, (-sx * 0.16, -1, -0.10), (0, -0.1, -1)); curl(rig, side, (20, 24, 25, 22), thumb=(4, 8))
            tips = [rig.pose.bones[f'{f}_03_{side}'].tail.copy() for f in ('index', 'middle', 'ring', 'pinky')]; c = sum(tips, Vector()) / 4
            wrist += Vector((key.x - c.x, key.y - c.y, key.z + 0.001 - min(t.z for t in tips)))
        wrists.append(rig.pose.bones[f'hand_{side}'].head + Vector((0, 0.025, 0.0)))
    return wrists


def on_keys(S):
    """Místa pravé a levé ruky na klávesnici ve světě."""
    kb = S['veci']['klavesnice']; r = math.radians(kb['otoceni']); side, toward = Vector((math.cos(r), math.sin(r), 0)), Vector((math.sin(r), -math.cos(r), 0))
    c = Vector((kb['x'], kb['y'], 0.796)) + toward * 0.012
    return c + side * 0.085, c - side * 0.085


def player(at, heading, keys):
    """Sedí u stolu. `at` je střed sedáku na zemi, `heading` směr pohledu těla, `keys` místa obou rukou ve světě."""
    rig, parts, shoes = spawn('hráč')
    world = Matrix.Translation((*at, 0)) @ Matrix.Rotation(heading + math.pi, 4, 'Z')
    wrists = sit(rig, [v.co.copy() for v in shoes.data.vertices], [world.inverted() @ Vector(k) for k in keys])
    rest = frames(rig); out, solid = freeze(rig, parts); skin(out, 'hráč', rest, look=-6, nod=-4)
    wear_player(out, solid, rest, shoes, wrists)
    return seat(out, world, 'hráč')


def carry(rig, last):
    """Krok do dveří: levá ruka nese krabici od pizzy, pravá zdraví. Vrací zápěstí."""
    root = rig.pose.bones['pelvis']; bpy.context.view_layer.update()
    root.matrix = Matrix.Translation((0.01, 0, -0.030)) @ root.matrix; bpy.context.view_layer.update()
    turn(rig, 'pelvis', z=5, y=1.5); turn(rig, 'spine_01', x=2, y=-1.5); turn(rig, 'spine_02', x=3, z=-6); turn(rig, 'spine_03', x=2, z=-5)
    turn(rig, 'neck_01', x=2, z=-7); turn(rig, 'head', x=1, y=-5, z=-13)
    plant(rig, 'l', (0.095, -0.22), 6, -2, (0.16, -1.6, 0.6), last, 0.006); plant(rig, 'r', (-0.105, 0.25), -10, 32, (-0.14, -1.4, 0.5), last, 0.006)
    # Levá ruka: předloktí dopředu, dlaň nahoru pod okrajem krabice, palec přes hranu.
    reach(rig, ('upperarm_l', 'lowerarm_l'), (0.262, -0.225, 1.045), (0.62, 0.45, 0.85)); orient(rig, 'l', (-0.50, -0.86, 0.04), (-0.10, 0.02, 1)); curl(rig, 'l', (8, 8, 9, 10), first=0.4)
    aim(rig, 'thumb_01_l', (0.08, -0.38, 0.92)); aim(rig, 'thumb_02_l', (-0.14, -0.30, 0.94)); aim(rig, 'thumb_03_l', (-0.82, -0.52, -0.10))
    # Pravá ruka zdraví zvednutou dlaní.
    reach(rig, ('upperarm_r', 'lowerarm_r'), (-0.40, -0.23, 1.405), (-0.62, 0.35, 0.95)); orient(rig, 'r', (-0.16, -0.10, 0.98), (0.10, -0.98, -0.05)); curl(rig, 'r', (9, 5, 9, 15), thumb=(-6, 4), first=0.6)
    return [rig.pose.bones[f'hand_{s}'].head.copy() for s in 'lr']


def on_fingers(body, wrist):
    """Místo a natočení krabice: dosedne na prsty, které jsou pod ní, a bokem se opře o palec."""
    near = lambda names: [v.co.copy() for v, w in zip(body.data.vertices, weights(body, names)) if w > 0.5 and (v.co - wrist).length < 0.25]
    pads, thumb = near(('index', 'middle', 'ring', 'pinky')), near(('thumb',)); tilt = math.radians(28); inward = Vector((-math.cos(tilt), -math.sin(tilt), 0))
    mid = sum(pads, Vector()) / len(pads); mid.z = sorted(v.z for v in pads)[-max(1, len(pads) // 12)]
    for _ in range(3):
        edge = max(v.dot(inward) for v in thumb if mid.z < v.z < mid.z + 0.030) + 0.001; mid.z = max(v.z for v in pads if v.dot(inward) > edge + 0.006) - 0.001
    mid += inward * (edge + 0.165 - mid.dot(inward))
    print('palec nad víkem', round(max(v.z for v in thumb) - mid.z - 0.040, 3))
    return mid, tilt


def karel(at, heading, box_hand=None):
    """Vchází dveřmi, v levé ruce nese krabici od pizzy, pravou zdraví."""
    rig, parts, shoes = spawn('Karel'); fit_karel(parts)
    world = Matrix.Translation((*at, 0)) @ Matrix.Rotation(heading + math.pi, 4, 'Z')
    wrists = carry(rig, [v.co.copy() for v in shoes.data.vertices]); rest = frames(rig)
    out, solid = freeze(rig, parts); mid, tilt = on_fingers(out['tělo'], wrists[0])
    skin(out, 'Karel', rest, look=-15, nod=-2); wear_karel(out, solid, rest, shoes, wrists)
    e, out = seat(out, world, 'Karel')
    from things import pizza_box
    import room
    pizza_box(room.mats(), mid, tilt, group='postavy', parent=e)
    return e, out


def cast(M):
    """Obsadí scénu podle scena.json."""
    import room
    S = room.S; p, k = S['postavy']['hrac'], S['postavy']['karel']
    player((p['x'], p['y']), math.radians(p['otoceni']), on_keys(S)); karel((k['x'], k['y']), math.radians(k['otoceni']))


# ---------------------------------------------------------------- portréty

def portrait(who, path, samples=256, side=512):
    """Hlava a ramena ve vlastní póze: teplé světlo zepředu, studené od okna, tmavé rozostřené pozadí."""
    import scene
    rig, parts, shoes = spawn(who, SMILE[who]); s = 1 if who == 'hráč' else -1
    if who == 'Karel': fit_karel(parts)
    turn(rig, 'spine_02', x=1, z=4 * s); turn(rig, 'neck_01', x=2, y=1.5 * s, z=5 * s); turn(rig, 'head', x=-1, y=3 * s, z=8 * s)
    for k, sx in (('l', 1), ('r', -1)): turn(rig, f'clavicle_{k}', y=sx * 3); reach(rig, (f'upperarm_{k}', f'lowerarm_{k}'), (sx * 0.27, -0.07, 0.97), (sx * 0.6, 0.6, 1.1)); orient(rig, k, (-sx * 0.05, -0.2, -1), (-sx, 0, 0))
    wrists = [rig.pose.bones[f'hand_{k}'].head.copy() for k in 'lr']; rest = frames(rig); out, solid = freeze(rig, parts)
    skin(out, who, rest, look=9 * s, nod=0, fine=True); (wear_player if who == 'hráč' else wear_karel)(out, solid, rest, shoes, wrists, True)
    seat(out, Matrix(), who)
    eyes = sum((v.co for v in out['oči'].data.vertices), Vector()) / len(out['oči'].data.vertices)
    look = eyes + Vector((0, 0.03, -0.028 if who == 'hráč' else -0.018)); az = math.radians(24 * s)
    data = bpy.data.cameras.new('portrét'); data.lens = 85; data.sensor_width = 36; cam = bpy.data.objects.new('portrét', data); bpy.context.scene.collection.objects.link(cam)
    cam.location = look + Vector((math.sin(az), -math.cos(az), 0.045)) * 0.98; look_at(cam, look); bpy.context.scene.camera = cam
    data.dof.use_dof = True; data.dof.focus_distance = (cam.location - eyes).length - 0.012; data.dof.aperture_fstop = 6.3
    warm, cold = (Vector((math.sin(az + a), -math.cos(az + a), 0)) for a in (math.radians(40 * s), math.radians(-112 * s)))
    light('AREA', eyes + warm * 1.0 + Vector((0, 0, 0.34)), 26, '#ffcb98', target=eyes, size=0.5, name='teplé'); light('AREA', eyes + cold * 0.95 + Vector((0, 0, 0.24)), 26, '#6f9fff', target=eyes, size=0.55, name='studené')
    light('AREA', cam.location + Vector((0, 0, 0.42)), 6.0, '#ffe2c8', target=eyes, size=0.4, name='výplň')
    back = (look - cam.location).normalized(); back.z = 0; back.normalize(); right = Vector((math.cos(az), math.sin(az), 0)); r = random.Random(7); far = look + back * 2.4
    # Pozadí: tmavá stěna s teplou a studenou skvrnou a pár vzdálených světýlek, všechno mimo ostrost.
    box((7, 0.02, 5), far + back * 0.5, material('pozadí', color='#3a424e', rough=1.0), rot=az, bevel=0, name='pozadí')
    light('AREA', far + right * 0.75 * s + UP * 0.2 - back * 0.3, 16, '#ff9a4a', target=far + right * 0.75 * s + back, size=0.5, name='skvrna'); light('AREA', far - right * 0.8 * s + UP * 0.3 - back * 0.3, 11, '#3f72d8', target=far - right * 0.8 * s + back, size=0.7, name='skvrna')
    for k in range(16):
        c = '#5f95ff' if k % 4 == 0 else '#ffae5c'; cyl(0.011 * r.uniform(0.6, 1.3), 0.004, far + right * r.uniform(-0.62, 0.62) + UP * r.uniform(-0.32, 0.50), material(f'bod {c}', color='#000000', emit=c, power=5), euler=(math.pi / 2, 0, az), name='bod', bevel=0)
    w = bpy.data.worlds.new('svět'); bpy.context.scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.030, 0.038, 0.055, 1)
    scene.setup(samples, (side, side)); bpy.context.scene.cycles.sample_clamp_indirect = 4
    bpy.context.scene.render.image_settings.file_format = 'PNG'; bpy.context.scene.render.image_settings.color_mode = 'RGB'; bpy.context.scene.render.filepath = path; bpy.ops.render.render(write_still=True)


def count():
    """Trojúhelníky podle postav."""
    tot = {}
    for o in bpy.data.objects:
        p = o
        while p.parent: p = p.parent
        if o.type == 'MESH' and p.name in FEATURES: d = tot.setdefault(p.name, {}); k = o.name.split('.')[0]; d[k] = d.get(k, 0) + sum(len(f.vertices) - 2 for f in o.data.polygons)
    for k, d in tot.items(): print(k, sum(d.values()), 'trojúhelníků', d)


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:]; reset()
    if args[0] == 'portrét':
        portrait(args[1], args[2], *(int(a) for a in args[3:])); sys.exit()
    which = args[0]
    if which == 'hráč':
        player((0, 0), math.radians(-31), ((0.365, 0.4, 0.795), (0.195, 0.46, 0.795)))
        import room, things
        M = room.mats(); things.chair(M, (0, 0), math.radians(-31)); box((1.6, 0.7, 0.03), (0.45, 0.68, 0.74), M['door'])
    else: karel((0, 0), math.pi)
    count()
    box((6, 6, 0.02), (0, 0, -0.01), material('zem', color='#555048'), bevel=0)
    light('AREA', (2, -3, 3), 220, '#ffe0c0', target=(0, 0, 1.2), size=1.5); light('AREA', (-3, 1, 2), 90, '#a0c8ff', target=(0, 0, 1.2), size=1.5)
    w = bpy.data.worlds.new('svět'); bpy.context.scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.06, 0.07, 0.09, 1)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(DATA, 'blend', which + '.blend'))
