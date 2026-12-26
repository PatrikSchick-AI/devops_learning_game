"""Postavy: hráč v hořčicové mikině u počítače a Karel ve dveřích. Těla a oblečení z MakeHuman (CC0), pózy vlastní."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *

MH = os.path.join(DATA, 'mh')
PACK = {'sys': 'makehuman_system_assets', 'skins2': 'skins02', 'shirts': 'shirts01', 'hair1': 'hair01'}


def services():
    from importlib import import_module
    import addon_utils
    base = next(m.__name__ for m in addon_utils.modules() if m.__name__.endswith('.mpfb'))
    addon_utils.enable(base)
    get = lambda mod, cls: getattr(import_module(f'{base}.services.{mod}'), cls)
    return get('humanservice', 'HumanService'), get('targetservice', 'TargetService'), get('humanservice', 'HumanService')


def asset(pack, kind, name):
    root = os.path.join(MH, PACK[pack], kind, name)
    return next(os.path.join(root, f) for f in sorted(os.listdir(root)) if f.endswith('.mhmat' if kind == 'skins' else '.mhclo'))


def human(name, macro, targets, skin, hair, clothes, height=None):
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
    skin_path = asset(*skin)
    HS.set_character_skin(skin_path, body, skin_type='MAKESKIN')
    parts = {'tělo': body}
    eyes = os.path.join(MH, PACK['sys'], 'eyes', 'high-poly', 'high-poly.mhclo')
    parts['oči'] = HS.add_mhclo_asset(eyes, body, asset_type='Eyes', subdiv_levels=0, material_type='MAKESKIN')
    for kind, n in (('eyebrows', 'eyebrow010'), ('eyelashes', 'eyelashes02')): parts[kind] = HS.add_mhclo_asset(asset('sys', kind, n), body, asset_type=kind.capitalize(), subdiv_levels=0, material_type='MAKESKIN')
    if hair: parts['vlasy'] = HS.add_mhclo_asset(asset(*hair), body, asset_type='Hair', subdiv_levels=0, material_type='MAKESKIN')
    for key, spec in clothes.items(): parts[key] = HS.add_mhclo_asset(asset(*spec), body, asset_type='Clothes', subdiv_levels=0, material_type='MAKESKIN')
    return rig, parts


def empty(name, at, rot=(0, 0, 0)):
    e = bpy.data.objects.new(name, None); bpy.context.scene.collection.objects.link(e)
    e.location = at; e.rotation_euler = rot; e.empty_display_size = 0.05
    return e


def turn(rig, bone, x=0, y=0, z=0, space='global'):
    """Natočí kost o úhly ve stupních kolem os celé postavy, ne kolem os kosti."""
    pb = rig.pose.bones[bone]
    bpy.context.view_layer.update()
    m = pb.matrix.copy()
    r = Euler((math.radians(x), math.radians(y), math.radians(z))).to_matrix().to_4x4()
    head = m.to_translation()
    pb.matrix = Matrix.Translation(head) @ r @ Matrix.Translation(-head) @ m
    bpy.context.view_layer.update()


def reach(rig, bones, target, pole, pole_angle=None):
    """Dotáhne ruku nebo nohu k cíli: dvoukostní řetězec spočtený přímo, loket nebo koleno míří k `pole`."""
    up, lo = (rig.pose.bones[b] for b in bones)
    bpy.context.view_layer.update()
    a, b, c = up.head.copy(), lo.head.copy(), lo.tail.copy()
    if len(bones) == 2: pass
    t, p = Vector(target), Vector(pole)
    l1, l2 = (b - a).length, (c - b).length
    d = min((t - a).length, (l1 + l2) * 0.999)
    dirn = (t - a).normalized()
    cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)
    side = (p - a) - dirn * (p - a).dot(dirn); side.normalize()
    joint = a + dirn * l1 * cosA + side * l1 * math.sqrt(max(0, 1 - cosA * cosA))
    end = a + dirn * d
    for pb, new_dir in ((up, joint - a), (lo, end - joint)):
        bpy.context.view_layer.update()
        q = (pb.tail - pb.head).rotation_difference(new_dir)
        h = pb.head.copy()
        pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
    bpy.context.view_layer.update()


def aim(rig, bone, direction, up=None, up_axis=None):
    """Namíří kost daným směrem."""
    pb = rig.pose.bones[bone]
    bpy.context.view_layer.update()
    q = (pb.tail - pb.head).rotation_difference(Vector(direction))
    h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
    bpy.context.view_layer.update()


def roll(rig, bone, degrees):
    pb = rig.pose.bones[bone]; bpy.context.view_layer.update()
    axis = (pb.tail - pb.head).normalized(); h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ Matrix.Rotation(math.radians(degrees), 4, axis) @ Matrix.Translation(-h) @ pb.matrix
    bpy.context.view_layer.update()


def curl(rig, side, amounts, spread=0, thumb=(0, 0)):
    for f, a in zip(('index', 'middle', 'ring', 'pinky'), amounts):
        for k, w in ((1, 0.8), (2, 1.0), (3, 0.7)):
            pb = rig.pose.bones.get(f'{f}_0{k}_{side}')
            if pb: pb.rotation_mode = 'XYZ'; pb.rotation_euler = (math.radians(a * w), 0, 0)
    for k, a in zip((1, 2, 3), (*thumb, thumb[-1])):
        pb = rig.pose.bones.get(f'thumb_0{k}_{side}')
        if pb: pb.rotation_mode = 'XYZ'; pb.rotation_euler = (math.radians(a), 0, 0)
    bpy.context.view_layer.update()


def freeze(rig, parts):
    """Zapeče pózu i tvary do sítí a kostru zahodí. Navíc nechá celé tělo bez výřezů pod oblečením jako překážku pro látku."""
    out = {}
    body = parts['tělo']; masks = [m for m in body.modifiers if m.type == 'MASK' and 'helper' not in m.name.lower()]
    for m in masks: m.show_viewport = False
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(body.evaluated_get(dg), depsgraph=dg); me.transform(body.matrix_world)
    solid = bpy.data.objects.new('překážka', me); bpy.context.scene.collection.objects.link(solid)
    for m in masks: m.show_viewport = True
    for key, obj in parts.items():
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        me.transform(obj.matrix_world)
        o = bpy.data.objects.new(key, me)
        out[key] = o
    for obj in list(parts.values()): bpy.data.objects.remove(obj)
    bpy.data.objects.remove(rig)
    for o in out.values(): add(o, 'postavy', 'vc')
    return out, solid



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


def simple_material(name, src, **kw):
    """Nahradí materiál z MakeHuman obyčejným povrchem s jeho obrázkem."""
    img = next((n.image for n in src.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and n.outputs['Color'].links and any(l.to_node.type != 'NORMAL_MAP' for l in n.outputs['Color'].links)), None)
    mat = bpy.data.materials.new(name); mat.use_nodes = True; mat.use_backface_culling = False
    nt = mat.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img
    out = t.outputs['Color']
    if kw.get('tint'):
        mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
        nt.links.new(out, mix.inputs[6]); mix.inputs[7].default_value = (*srgb(kw['tint']), 1); out = mix.outputs[2]
    nt.links.new(out, b.inputs['Base Color'])
    if kw.get('alpha'): nt.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
    b.inputs['Roughness'].default_value = kw.get('rough', 0.6); b.inputs['Sheen Weight'].default_value = kw.get('sheen', 0)
    b.inputs['Subsurface Weight'].default_value = kw.get('sss', 0); b.inputs['Subsurface Radius'].default_value = (0.012, 0.005, 0.003); b.inputs['Subsurface Scale'].default_value = 1
    if kw.get('normal'):
        n = next((n for n in src.node_tree.nodes if n.type == 'NORMAL_MAP'), None)
        if n and n.inputs['Color'].links:
            ti = nt.nodes.new('ShaderNodeTexImage'); ti.image = n.inputs['Color'].links[0].from_node.image; ti.image.colorspace_settings.name = 'Non-Color'
            nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(ti.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    return mat


def dress(out, who):
    """Sjednotí materiály těla, vlasů a očí."""
    o = out['tělo']; o.data.materials[0] = simple_material(f'{who} kůže', o.data.materials[0], rough=0.52, sss=0.12)
    for i in range(1, len(o.data.materials)): o.data.materials[i] = o.data.materials[0]
    for key, kw in (('vlasy', dict(alpha=True, rough=0.45, sheen=0.2)), ('eyebrows', dict(alpha=True)), ('eyelashes', dict(alpha=True)), ('oči', dict(rough=0.06))):
        if key in out: out[key].data.materials[0] = simple_material(f'{who} {key}', out[key].data.materials[0], **kw)


def simulate(cloth, body, frames=30, puff=0.012, pins=None, stiffness=12, name='latka'):
    """Látka na těle: nafouknout, nechat spadnout, zapéct záhyby."""
    n = [v.normal.copy() for v in cloth.data.vertices]
    for v, d in zip(cloth.data.vertices, n): v.co += d * puff
    vg = cloth.vertex_groups.new(name='pin')
    for v in cloth.data.vertices: vg.add([v.index], pins(v.co) if pins else 0, 'REPLACE')
    c = body.modifiers.new('kolize', 'COLLISION'); body.collision.thickness_outer = 0.006; body.collision.cloth_friction = 12
    m = cloth.modifiers.new(name, 'CLOTH'); s = m.settings
    s.quality = 9; s.mass = 0.32; s.tension_stiffness = s.compression_stiffness = stiffness; s.shear_stiffness = stiffness * 0.4; s.bending_stiffness = 0.25; s.air_damping = 3; s.vertex_group_mass = 'pin'
    m.collision_settings.distance_min = 0.005; m.collision_settings.use_self_collision = True; m.collision_settings.self_distance_min = 0.004
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    sc = bpy.context.scene; sc.frame_start, sc.frame_end = 1, frames
    for f in range(1, frames + 1): sc.frame_set(f)
    apply(cloth); body.modifiers.clear(); sc.frame_set(1); shade(cloth, 180)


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


FEATURES = {
    'hráč': dict(macro=dict(gender=1.0, age=0.5, muscle=0.48, weight=0.47, height=0.52, proportions=0.62),
                 targets={'mouth-corner-puller': 0.35, 'eyebrows-left-up': 0.3, 'eyebrows-right-up': 0.3, 'head-oval': 0.3, 'nose-scale-horiz-decr': 0.25},
                 skin=('skins2', 'skins', 'jartur69_old_slavic_male_with_genitals_and_beard'), hair=('sys', 'hair', 'short02'),
                 clothes={'mikina': ('shirts', 'clothes', 'toigo_fisherman_sweater'), 'džíny': ('sys', 'clothes', 'male_casualsuit04'), 'boty': ('sys', 'clothes', 'shoes01')}),
    'Karel': dict(macro=dict(gender=1.0, age=0.55, muscle=0.55, weight=0.58, height=0.56, proportions=0.5),
                  targets={'mouth-corner-puller': 0.95, 'mouth-parling': 0.35, 'eyebrows-left-up': 0.6, 'eyebrows-right-up': 0.6, 'eye-left-slit': 0.15, 'eye-right-slit': 0.15, 'head-round': 0.45, 'chin-width-incr': 0.2},
                  skin=('skins2', 'skins', 'jartur69_middleage_slavic_male_with_genitals_and_beard'), hair=('sys', 'hair', 'short04'),
                  clothes={'bunda': ('sys', 'clothes', 'male_casualsuit05'), 'boty': ('sys', 'clothes', 'shoes01')}),
}


def spawn(who): return human(who, **FEATURES[who])


def player(at, heading, keys):
    """Sedí u stolu. `at` je střed sedáku na zemi, `heading` směr pohledu těla, `keys` místa obou rukou ve světě."""
    rig, parts = spawn('hráč')
    world = Matrix.Translation((*at, 0)) @ Matrix.Rotation(heading + math.pi, 4, 'Z')
    local = world.inverted()
    root = rig.pose.bones['pelvis']; bpy.context.view_layer.update()
    hip = rig.pose.bones['thigh_l'].head.z
    root.matrix = Matrix.Translation((0, 0.05, 0.575 - hip)) @ root.matrix; bpy.context.view_layer.update()
    turn(rig, 'spine_01', x=4); turn(rig, 'spine_02', x=6, z=-3); turn(rig, 'spine_03', x=7, z=-4)
    turn(rig, 'neck_01', x=3, z=-10); turn(rig, 'head', x=-10, y=2, z=-20)
    for side, sx, foot in (('l', 1, (0.17, -0.3, 0.085)), ('r', -1, (-0.14, -0.08, 0.1))):
        reach(rig, (f'thigh_{side}', f'calf_{side}'), foot, (sx * 0.2, -1.3, 0.9)); aim(rig, f'foot_{side}', (sx * 0.12, -0.86, -0.5 if side == 'l' else -0.62))
        hand = local @ Vector(keys[0 if side == 'r' else 1])
        reach(rig, (f'upperarm_{side}', f'lowerarm_{side}'), hand + Vector((sx * 0.006, 0.105, 0.012)), (sx * 0.62, 0.25, 0.55))
        aim(rig, f'hand_{side}', (-sx * 0.16, -1, -0.16))
        curl(rig, side, (24, 28, 30, 30), thumb=(6, 10))
    grab = head_frame(rig)
    out, solid = freeze(rig, parts); dress(out, 'hráč')
    only(out['džíny'], split(out['džíny'])[0]); refine(out['džíny'])
    out['džíny'].data.materials[0] = simple_material('hráč džíny', out['džíny'].data.materials[0], rough=0.85, tint='#8f98a8')
    out['boty'].data.materials[0] = simple_material('hráč boty', out['boty'].data.materials[0], rough=0.6)
    sweater = out['mikina']; sweater.data.materials[0] = material('mikina', tex='cotton_jersey', tint='#d8931a', sheen=0.08, normal=0.8)
    refine(sweater, 2)
    neck, head = grab['neck'], grab['head']
    hands = [local @ Vector(k) for k in keys]
    def pins(co):
        cuff = min((co - (h + Vector((0, 0.13, 0.02)))).length for h in hands)
        if cuff < 0.06 or (co - neck).length < 0.11: return 1.0
        return 0.75 if co.z < low + 0.05 else 0.0
    low = min(v.co.z for v in sweater.data.vertices)
    simulate(sweater, solid, frames=40, puff=0.02, pins=pins); crumple(sweater, 0.005, 13, 2); boxuv(sweater, 0.16)
    back = Vector((0.05, 1, 0)); out['kapuce'] = hood_down(neck + Vector((0, 0.02, 0.02)), back, sweater.data.materials[0], 0.86)
    out['kštice'] = mop(out['vlasy'], material('kštice', vcol=True, rough=0.5, sheen=0.3, double=True), ((0.045, 0.024, 0.013), (0.13, 0.072, 0.038)), 1500, 0.05, grab)
    bpy.data.objects.remove(solid)
    cord = material('tkanice', color='#e8dfc8', rough=0.9)
    out['jeans'] = out.pop('džíny')
    return seat(out, world, 'hráč')


def cast(M):
    """Obsadí scénu podle scena.json."""
    import room
    S = room.S; p, k, kb = S['postavy']['hrac'], S['postavy']['karel'], S['veci']['klavesnice']
    r = math.radians(kb['otoceni']); side, toward = Vector((math.cos(r), math.sin(r), 0)), Vector((math.sin(r), -math.cos(r), 0))
    c = Vector((kb['x'], kb['y'], 0.796)) + toward * 0.012
    player((p['x'], p['y']), math.radians(p['otoceni']), (c + side * 0.085, c - side * 0.085)); karel((k['x'], k['y']), math.radians(k['otoceni']))


def head_frame(rig):
    bpy.context.view_layer.update()
    h, n = rig.pose.bones['head'], rig.pose.bones['neck_01']
    rest = rig.data.bones['head'].matrix_local
    return {'head': h.head.copy(), 'neck': n.head.copy(), 'delta': h.matrix @ rest.inverted(), 'rest_head': rig.data.bones['head'].head_local.copy()}


def seat(out, world, who):
    e = bpy.data.objects.new(who, None); collect('postavy').objects.link(e); e.matrix_world = world
    for o in out.values(): o.parent = e; o['who'] = who
    return e, out


def mop(scalp, mat, shades, n, length, frame):
    """Rozcuchané vlasy: prohnuté pramínky vyrůstající z povrchu účesu."""
    r = random.Random(11); me = scalp.data; me.calc_loop_triangles()
    tris = [t for t in me.loop_triangles]; areas = [t.area for t in tris]; head = frame['head'] + Vector((0, 0, 0.09))
    bm = bmesh.new(); col = bm.loops.layers.color.new('Color'); fwd = frame['delta'].to_3x3() @ Vector((0, -1, 0)); down = Vector((0, 0, -1))
    for t in r.choices(tris, weights=areas, k=n):
        a, b = sorted((r.random(), r.random())); p = me.vertices[t.vertices[0]].co * a + me.vertices[t.vertices[1]].co * (b - a) + me.vertices[t.vertices[2]].co * (1 - b)
        out_ = (p - head).normalized(); top = max(0, out_.z)
        swirl = noise.noise_vector(p * 17)
        flow = (down * (0.75 - 0.4 * top) + fwd * (0.5 * top) + swirl * 1.1 + out_ * 0.35).normalized()
        L = length * r.uniform(0.55, 1.15) * (0.55 + 0.6 * max(0, out_.z + 0.25)); w = r.uniform(0.0035, 0.0065)
        d = (out_ * 0.75 + flow * 0.6).normalized(); q = p - out_ * 0.004; curl = noise.noise_vector(p * 31) * 0.7
        side = d.cross(out_ + Vector((0.01, 0.02, 0))).normalized(); rings = []
        shade_ = r.random() ** 1.5; c = tuple(x + (y - x) * shade_ for x, y in zip(*shades))
        for k in range(6):
            u = k / 5; wk = w * (1 - u) ** 0.7 + 0.0002; up_ = side.cross(d).normalized()
            rings.append([bm.verts.new(q + side * wk), bm.verts.new(q + up_ * wk * 0.6), bm.verts.new(q - side * wk)])
            d = (d + (flow + curl) * 0.42).normalized(); q = q + d * L / 5
        for k in range(5):
            for i in range(3):
                f = bm.faces.new((rings[k][i], rings[k][(i + 1) % 3], rings[k + 1][(i + 1) % 3], rings[k + 1][i])); g = 0.75 + 0.5 * k / 5
                for loop in f.loops: loop[col] = (c[0] * g, c[1] * g, c[2] * g, 1)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = from_bmesh(bm, 'kštice', mat, 'postavy', 'vc', 180); boxuv(o, 0.1)
    return o


def beanie(frame, body_rest_top, mat):
    """Pletená čepice: žebra, ohrnutý lem, vršek trochu spadlý dozadu."""
    c0, r = body_rest_top
    bm = bmesh.new(); nu, nv = 88, 30; rows = []
    for j in range(nv + 1):
        t = j / nv
        ring = []
        for i in range(nu):
            a = 2 * math.pi * i / nu
            rib = 0.0034 * math.sin(a * 40)
            if t < 0.3:                              # lem
                u = t / 0.3; z = 0.052 - 0.056 * u if u < 0.5 else -0.004 + 0.05 * (u - 0.5) * 2
                k = 1.09 if u < 0.5 else 1.055
            else:
                u = (t - 0.3) / 0.7; z = 0.046 + (r.z * 0.98 - 0.02) * math.sin(u * math.pi / 2); k = 1.055 * math.cos(u * math.pi / 2) ** 0.72 + 0.0001
            p = Vector((math.cos(a) * (r.x * k + rib), math.sin(a) * (r.y * k + rib), z))
            if t > 0.3: p.y += 0.035 * ((t - 0.3) / 0.7) ** 2; p += 0.006 * noise.noise_vector(p * 14) * ((t - 0.3) / 0.7)
            p.z += 0.022 * (p.y < 0) * (-p.y / r.y) + 0.0 - 0.01 * (p.y > 0) * (p.y / r.y)
            ring.append(bm.verts.new(c0 + p))
        rows.append(ring)
    for j in range(nv):
        for i in range(nu): bm.faces.new((rows[j][i], rows[j][(i + 1) % nu], rows[j + 1][(i + 1) % nu], rows[j + 1][i]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0004); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = from_bmesh(bm, 'čepice', mat, 'postavy', 'vc', 180); boxuv(o, 0.12)
    o.data.transform(frame['delta'])
    return o


def karel(at, heading, box_hand=None):
    """Vchází dveřmi, v levé ruce krabice, pravou zdraví."""
    rig, parts = spawn('Karel')
    body = parts['tělo']
    world = Matrix.Translation((*at, 0)) @ Matrix.Rotation(heading + math.pi, 4, 'Z')
    dg = bpy.context.evaluated_depsgraph_get(); me = body.evaluated_get(dg).to_mesh()
    top = max(v.co.z for v in me.vertices)
    skull = [v.co.copy() for v in me.vertices if v.co.z > top - 0.115]
    lo = Vector([min(v[i] for v in skull) for i in range(3)]); hi = Vector([max(v[i] for v in skull) for i in range(3)])
    cap = (Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, top - 0.1)), Vector(((hi.x - lo.x) / 2, (hi.y - lo.y) / 2, 0.1)))
    root = rig.pose.bones['pelvis']; bpy.context.view_layer.update()
    root.matrix = Matrix.Translation((0, 0, -0.022)) @ root.matrix; bpy.context.view_layer.update()
    turn(rig, 'pelvis', z=4, y=1.5); turn(rig, 'spine_01', x=-1, y=-1.5); turn(rig, 'spine_02', x=3, z=-7); turn(rig, 'spine_03', x=3, z=-6)
    turn(rig, 'neck_01', x=2, z=-10); turn(rig, 'head', x=2, y=-4, z=-14)
    rest = {s: rig.pose.bones[f'foot_{s}'].head.copy() for s in 'lr'}
    reach(rig, ('thigh_l', 'calf_l'), (0.1, -0.2, 0.082), (0.16, -1.6, 0.6)); aim(rig, 'foot_l', (0.12, -0.86, -0.5))
    reach(rig, ('thigh_r', 'calf_r'), (-0.11, 0.2, 0.115), (-0.14, -1.4, 0.5)); aim(rig, 'foot_r', (-0.1, -0.7, -0.72))
    # Levá ruka nese krabici na dlani, pravá se zvedá na pozdrav.
    carry = Vector((0.17, -0.36, 1.06))
    reach(rig, ('upperarm_l', 'lowerarm_l'), carry + Vector((0.07, 0.12, 0.0)), (0.75, 0.3, 0.75)); aim(rig, 'hand_l', (-0.45, -0.88, 0.08)); roll(rig, 'hand_l', 85); curl(rig, 'l', (6, 6, 8, 10), thumb=(-6, 0))
    reach(rig, ('upperarm_r', 'lowerarm_r'), (-0.37, -0.22, 1.4), (-0.7, 0.2, 0.8)); aim(rig, 'hand_r', (-0.12, -0.22, 0.96)); roll(rig, 'hand_r', -70); curl(rig, 'r', (8, 6, 10, 16), thumb=(-4, 6))
    frame = head_frame(rig)
    out, solid = freeze(rig, parts); dress(out, 'Karel')
    # Bunda a džíny jsou v jedné síti s jednou texturou, barva se liší podle kusu.
    coat = out['bunda']; src = coat.data.materials[0]
    isl = split(coat); jeans = coat.copy(); jeans.data = coat.data.copy(); add(jeans, 'postavy', 'vc')
    only(jeans, isl[0]); only(coat, [i for part in isl[1:] for i in part])
    coat.data.materials[0] = simple_material('Karel bunda', src, rough=0.7, tint='#62b9cc', normal=True); jeans.data.materials[0] = simple_material('Karel džíny', src, rough=0.85, tint='#c9cbd4', normal=True)
    refine(coat); refine(jeans); crumple(coat, 0.006, 16, 3)
    out['jeans'] = jeans; bpy.data.objects.remove(solid)
    out['boty'].data.materials[0] = simple_material('Karel boty', out['boty'].data.materials[0], rough=0.6, tint='#d8c8b0')
    out['čepice'] = beanie(frame, cap, material('čepice', tex='knitted_fleece', tint='#ff3b26', sheen=0.5, normal=0.9))
    if 'vlasy' in out:
        # Vlasy nad lemem čepice zmizí, dole vykukují.
        inv = frame['delta'].inverted(); limit = cap[0].z + 0.03
        only(out['vlasy'], [v.index for v in out['vlasy'].data.vertices if (inv @ v.co).z < limit])
    e, out = seat(out, world, 'Karel')
    from things import pizza_box
    import room
    pizza_box(room.mats(), carry + Vector((-0.02, -0.03, 0.035)), 0.12, group='postavy', parent=e)
    return e, out


if __name__ == '__main__':
    reset()
    which = sys.argv[sys.argv.index('--') + 1]
    if which == 'hráč':
        player((0, 0), math.radians(-31), ((0.365, 0.4, 0.795), (0.195, 0.46, 0.795)))
        import room, things
        M = room.mats(); things.chair(M, (0, 0), math.radians(-31)); box((1.6, 0.7, 0.03), (0.45, 0.68, 0.74), M['door'])
    else: karel((0, 0), math.pi)
    box((6, 6, 0.02), (0, 0, -0.01), material('zem', color='#555048'), bevel=0)
    light('AREA', (2, -3, 3), 220, '#ffe0c0', target=(0, 0, 1.2), size=1.5); light('AREA', (-3, 1, 2), 90, '#a0c8ff', target=(0, 0, 1.2), size=1.5)
    w = bpy.data.worlds.new('svět'); bpy.context.scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.06, 0.07, 0.09, 1)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(DATA, 'blend', which + '.blend'))
