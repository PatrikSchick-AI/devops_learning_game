"""Vybavení bytu. Každá věc má své místo ve scena.json a důvod: málo peněz, velké plány, špatný spánek."""
from lib import *
import room
from room import S, V, WEST, NORTH, EAST, WIN, WALL_ROT, on_wall

HALF = math.pi / 2


def spot(name): return V[name]['x'], V[name]['y'], math.radians(V[name].get('otoceni', 0))


def fabric():
    return dict(
        duvet=material('peřina', tex='cotton_jersey', tint='#8c4a34', sheen=0.12),
        sheet=material('prostěradlo', tex='cotton_jersey', tint='#d9d2c4'),
        pillow=material('povlak', tex='cotton_jersey', tint='#cfc3ae'),
        couch=material('gauč', tex='poly_wool_herringbone', tint='#8f9a80', normal=1.4, sheen=0.3),
        plaid=material('deka', img='kostka.png', rough=0.95, sheen=0.35),
        wool=material('vlna', tex='wool_boucle', tint='#c9b79c', sheen=0.35),
        mustard=material('polštář hořčice', tex='knitted_fleece', tint='#ffbf4a', sheen=0.4),
        rust=material('polštář rez', tex='cotton_jersey', tint='#8e3b26', sheen=0.3),
        canvas=material('batoh', tex='denim_fabric', tint='#2b2d30'),
        leather=material('kůže', tex='brown_leather', tint='#b98a62'),
    )


def glass(M, at, water=False, h=0.12, r=0.032):
    g = material('sklenice', color='#e8f2f2', rough=0.05, trans=0.95, ior=1.3)
    lathe([(0, 0), (r * 0.85, 0), (r, h), (r - 0.002, h), (r * 0.82, 0.006), (0, 0.006)], at, g, seg=28, name='sklenice', bake='none')


def mug(at, color, rot=0, coffee=True, scale=1.0, tilt=None):
    m = material('hrnek ' + color, color=color, rough=0.28, coat=0.5)
    e = bpy.data.objects.new('hrnek', None); collect('byt').objects.link(e)
    e.location = at; e.rotation_euler = tilt or (0, 0, rot); e.scale = (scale,) * 3
    for o in (lathe([(0, 0), (0.034, 0), (0.0385, 0.005), (0.04, 0.09), (0.0388, 0.093), (0.0365, 0.09), (0.035, 0.012), (0, 0.01)], (0, 0, 0), m, name='hrnek'),
              tube([(0.037, 0, 0.075), (0.062, 0, 0.07), (0.066, 0, 0.045), (0.056, 0, 0.022), (0.037, 0, 0.02)], 0.0052, m, name='ouško')): o.parent = e
    if coffee: cyl(0.0355, 0.002, (0, 0, 0.07), material('káva', color='#1c0d05', rough=0.06), seg=28, bevel=0, name='káva').parent = e
    return e


def book(at, size, rot, spine, flat=False, lean=0.0):
    """Kniha: desky, papír a hřbet s názvem z archu."""
    w, d, t = size if flat else (size[0], size[1], size[2])
    cover = material('desky', img='spines.png', rough=0.55)
    paper = material('papír', color='#d8cdb4', rough=0.95)
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    # Kniha stojí: tloušťka v x, hloubka v y, výška v z. Hřbet míří k divákovi (-y).
    T, D, H = (t, w, d) if flat else (w, d, t)
    def slab(x0, x1, y0, y1, z0, z1, mi, back=False):
        vs = [bm.verts.new(p) for p in ((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))]
        for idx, face in enumerate(((0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0))):
            f = bm.faces.new([vs[k] for k in face]); f.material_index = mi
            u0 = (spine % 40) / 40
            for loop, (a, b) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
                if idx == 0 and back: loop[uvl].uv = (u0 + (0.04 + a * 0.92) / 40, b)
                else: loop[uvl].uv = (u0 + (0.3 + a * 0.4) / 40, 0.02 + b * 0.03)
    c = 0.0022
    slab(0, T, 0, c * 1.4, 0, H, 0, True); slab(0, c, 0, D, 0, H, 0); slab(T - c, T, 0, D, 0, H, 0); slab(c, T - c, c, D - 0.004, 0.003, H - 0.004, 1)
    obj = from_bmesh(bm, 'kniha', [cover, paper], 'byt', 'vc', 30)
    if flat: obj.data.transform(Matrix.Translation((-H / 2, 0, -T / 2)) @ Matrix.Rotation(HALF, 4, 'Y') @ Matrix.Translation((-T, -D / 2, 0))); obj.data.transform(Matrix.Translation((0, 0, T / 2)))
    obj.location = at; obj.rotation_euler = (0, lean, rot)
    return obj


def tower(M, at):
    x, y, z = at
    shell_ = material('skříň PC', color='#b9b3a2', rough=0.5)
    for size, off in (((0.19, 0.42, 0.006), (0, 0, 0.05)), ((0.19, 0.42, 0.006), (0, 0, 0.44)), ((0.006, 0.42, 0.39), (0.092, 0, 0.245)), ((0.19, 0.006, 0.39), (0, 0.207, 0.245)), ((0.19, 0.02, 0.4), (0, -0.21, 0.245))): box(size, (x + off[0], y + off[1], z + off[2]), shell_, bevel=0.002, name='skříň PC')
    place('circuit_board', (x + 0.07, y + 0.02, z + 0.25), scale=0.8, euler=(0, -HALF, 0))
    for k, c in enumerate(('#23262b', '#23262b', '#6b665a')): box((0.15, 0.016, 0.04), (x, y - 0.216, z + 0.4 - k * 0.048), material('mechanika ' + c, color=c, rough=0.45), bevel=0.002, name='mechanika')
    box((0.012, 0.004, 0.012), (x + 0.06, y - 0.222, z + 0.14), material('kontrolka', color='#0c2018', emit='#57ffc0', power=8), bevel=0, name='kontrolka')
    for k in range(6): cable((x + 0.03, y - 0.1 + k * 0.03, z + 0.4), (x + 0.05, y + 0.08 - k * 0.03, z + 0.14), material('drát ' + str(k % 3), color=('#b0302a', '#d2b12c', '#1a1c20')[k % 3], rough=0.5), sag=0.02, r=0.002, wobble=0.03, floor=0.06)


def quad(size, at, rot, img, name, euler=None, emit=None):
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    f = bm.faces.new([bm.verts.new((x * size[0] / 2, y * size[1] / 2, 0)) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
    for loop, uv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): loop[uvl].uv = uv
    m = material('list ' + img, img=img, rough=0.8) if not emit else material('svítí ' + img, img=img, rough=0.25, emit='img', power=emit)
    o = from_bmesh(bm, name, m, 'byt', 'none' if emit else 'vc')
    o.location = at; o.rotation_euler = euler or (0, 0, rot)
    return o


def screen(size, at, euler, img, name, power):
    o = quad(size, at, 0, img, name, euler=(HALF + euler[0], 0, euler[2]), emit=power)
    o['role'] = name
    return o


def keyboard(M, at, rot=0.02):
    x0, y0, z0 = at
    grp = bpy.data.objects.new('klávesnice', None); collect('byt').objects.link(grp); grp.location = at; grp.rotation_euler = (0.05, 0, rot)
    parts = [box((0.36, 0.135, 0.016), (0, 0, 0.009), material('klávesnice', color='#1d2125', rough=0.5), bevel=0.005, name='klávesnice'),
             box((0.345, 0.118, 0.001), (0, 0, 0.0176), material('podsvícení', color='#04110d', emit='#5fe8c8', power=2.2), bevel=0, name='podsvícení', bake='none')]
    dark, light_, accent = material('klávesy', color='#2b3036', rough=0.55), material('klávesy světlé', color='#c9c3b4', rough=0.55), material('klávesa enter', color='#e08a2e', rough=0.5)
    p = 0.0212
    for r in range(5):
        x = -0.17
        widths = {0: [1] * 13 + [2], 1: [1.5] + [1] * 12 + [1.5], 2: [1.75] + [1] * 11 + [2.25], 3: [2.25] + [1] * 10 + [1.75, 1], 4: [1.25, 1.25, 1.25, 6.25, 1.25, 1, 1, 1]}[r]
        for k, w in enumerate(widths):
            m = accent if (r == 2 and k == len(widths) - 1) or (r == 0 and k == 0) else (light_ if k in (0, len(widths) - 1) or r == 4 else dark)
            o = box((w * p - 0.0032, p - 0.0034, 0.009), (x + w * p / 2, 0.0445 - r * p, 0.0235 + abs(r - 2) * 0.0007), m, bevel=0.0018, seg=1, name='klávesa')
            parts.append(o); x += w * p
    for o in parts: o.parent = grp


def headphones(M, at, rot):
    e = bpy.data.objects.new('sluchátka', None); collect('byt').objects.link(e); e.location = at; e.rotation_euler = (0, 0, rot)
    pts = [(-0.085, 0, 0.0), (-0.09, 0.07, 0.004), (-0.06, 0.14, 0.008), (0, 0.17, 0.01), (0.06, 0.14, 0.008), (0.09, 0.07, 0.004), (0.085, 0, 0.0)]
    parts = [tube(pts, 0.008, M['black'], name='sluchátka'), tube([(x * 0.93, y - 0.01, z) for x, y, z in pts[1:-1]], 0.011, material('kůže', tex='brown_leather', tint='#b98a62'), name='sluchátka')]
    for sx in (-1, 1): parts += [cyl(0.042, 0.03, (sx * 0.085, -0.01, 0.006), M['black'], euler=(0.12, sx * 0.25, 0), name='mušle', bevel=0.008), cyl(0.038, 0.014, (sx * 0.085, -0.01, 0.026), material('kůže', tex='brown_leather', tint='#b98a62'), euler=(0.12, sx * 0.25, 0), name='náušník', bevel=0.006)]
    for o in parts: o.parent = e


def chair(M, at, rot):
    """Levná kancelářská židle: pět koleček, píst, sedák, síťované opěradlo."""
    e = bpy.data.objects.new('židle', None); collect('byt').objects.link(e); e.location = (*at, 0); e.rotation_euler = (0, 0, rot)
    fab = material('potah židle', tex='poly_wool_herringbone', tint='#17181a'); P = []
    for k in range(5):
        a = k * 2 * math.pi / 5 + 0.3
        P.append(tube([(0, 0, 0.1), (0.15 * math.cos(a), 0.15 * math.sin(a), 0.095), (0.27 * math.cos(a), 0.27 * math.sin(a), 0.07)], 0.017, M['black'], name='kříž židle'))
        P.append(cyl(0.026, 0.045, (0.27 * math.cos(a), 0.27 * math.sin(a), 0.027), M['black'], euler=(HALF, 0, a + 0.6), seg=20, name='kolečko', bevel=0.006))
    P.append(cyl(0.024, 0.3, (0, 0, 0.24), M['chrome'], name='píst')); P.append(cyl(0.035, 0.12, (0, 0, 0.16), M['black'], name='píst')); P.append(box((0.2, 0.2, 0.03), (0, 0, 0.4), M['black'], bevel=0.01, name='mechanika židle'))
    P.append(cushion((0.47, 0.46, 0.1), (0, 0.02, 0.45), fab, puff=0.5, name='sedák', seed=2, sag=0.012))
    back = cushion((0.42, 0.075, 0.46), (0, -0.235, 0.83), fab, puff=0.5, name='opěradlo', seed=5, euler=(0.12, 0, 0)); P.append(back)
    P.append(tube([(0, -0.05, 0.4), (0, -0.2, 0.41), (0, -0.275, 0.5), (0, -0.285, 0.8)], 0.016, M['black'], name='rameno opěradla'))
    for sx in (-1, 1):
        P.append(tube([(sx * 0.12, 0.0, 0.4), (sx * 0.27, 0.0, 0.42), (sx * 0.285, 0.0, 0.6)], 0.012, M['black'], name='područka')); P.append(box((0.05, 0.22, 0.026), (sx * 0.285, 0.03, 0.615), M['black'], bevel=0.01, name='područka'))
    for o in P: o.parent = e
    return e


def backpack(M, F, at):
    e = bpy.data.objects.new('batoh', None); collect('byt').objects.link(e); e.location = at; e.rotation_euler = (-0.2, 0.0, 0.35)
    P = [cushion((0.32, 0.17, 0.46), (0, 0, 0.23), F['canvas'], puff=1.1, name='batoh', seed=44), cushion((0.24, 0.08, 0.2), (0, -0.1, 0.14), F['canvas'], puff=1.0, name='kapsa', seed=9), cushion((0.31, 0.19, 0.12), (0, -0.01, 0.43), F['canvas'], puff=1.0, name='víko batohu', seed=21)]
    P.append(tube([(-0.05, 0.05, 0.47), (0, 0.05, 0.53), (0.05, 0.05, 0.47)], 0.008, F['leather'], name='poutko'))
    for sx in (-1, 1): P.append(tube([(sx * 0.09, 0.08, 0.44), (sx * 0.13, 0.15, 0.3), (sx * 0.12, 0.13, 0.12), (sx * 0.12, 0.07, 0.05)], 0.013, F['leather'], name='popruh')); P.append(box((0.022, 0.012, 0.1), (sx * 0.07, -0.108, 0.36), F['leather'], bevel=0.003, name='přezka'))
    P.append(label(24, (0.06, 0.06), (0.06, -0.151, 0.16), (HALF, 0, 0.1)))
    for o in P: o.parent = e


def couch(M, F, at, rot):
    """Stojí zády ke kameře, takže je vidět hlavně opěradlo, polštáře a deka."""
    e = bpy.data.objects.new('gauč', None); collect('byt').objects.link(e); e.location = (*at, 0); e.rotation_euler = (0, 0, rot)
    fab, P = F['couch'], []
    w = 1.86
    soft = lambda size, pos, seed, puff=0.45, sag=0.0, eul=None: P.append(cushion(size, pos, fab, puff=puff, seed=seed, sag=sag, euler=eul, name='gauč', uv=0.42))
    soft((w, 0.8, 0.26), (0, 0, 0.25), 1, 0.2); soft((w, 0.2, 0.62), (0, 0.33, 0.5), 2, 0.25, eul=(-0.12, 0, 0))
    for sx in (-1, 1):
        soft((0.2, 0.84, 0.5), (sx * (w / 2 - 0.05), -0.01, 0.36), 5 + sx, 0.35)
        soft((0.78, 0.68, 0.2), (sx * 0.39, -0.06, 0.45), 8 + sx, 0.75, 0.05 if sx < 0 else 0.025); soft((0.76, 0.24, 0.46), (sx * 0.39, 0.2, 0.68), 11 + sx, 0.85, eul=(-0.24, 0, sx * 0.03))
        for y in (-0.33, 0.33): P.append(cyl(0.022, 0.12, (sx * (w / 2 - 0.12), y, 0.06), material('nožka gauče', tex='wood_table_worn', tint='#7a5234'), r2=0.03, seg=16, name='nožka gauče'))
    P.append(cushion((0.42, 0.13, 0.42), (-0.56, 0.0, 0.74), F['mustard'], seed=71, euler=(-0.42, 0.12, 0.2), name='polštářek')); P.append(cushion((0.4, 0.13, 0.4), (0.62, 0.02, 0.73), F['rust'], seed=77, euler=(-0.42, -0.1, -0.25), name='polštářek'))
    for o in P: o.parent = e
    bpy.context.view_layer.update()
    # Deka přehozená přes roh.
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=70, y_segments=90, size=0.5)
    d = from_bmesh(bm, 'deka', F['plaid'], 'byt', 'vc', 180); d.data.transform(Matrix.Diagonal((0.82, 1.35, 1, 1))); boxuv(d, 0.5)
    crumple(d, 0.03, 5, 2); d.location = (at[0] + 0.62, at[1] - 0.14, 1.12); d.rotation_euler = (0.0, 0.0, 0.3)
    bpy.context.view_layer.update()
    ground = box((4, 4, 0.02), (*at, -0.012), M['dark'], bevel=0, name='dočasná zem')
    cloth_drop(d, [*P[:-2], ground], frames=65, thickness=0.009, stiffness=6, mass=0.3)
    bpy.data.objects.remove(ground)


def plate(M, at):
    lathe([(0, 0.004), (0.05, 0.004), (0.065, 0.006), (0.098, 0.017), (0.1, 0.019), (0.096, 0.021), (0.064, 0.011), (0, 0.009)], at, material('talíř', color='#d9d5c9', rough=0.25, coat=0.4), name='talíř')
    x, y, z = at
    slice_ = label(32, (0.17, 0.17), (x + 0.01, y, z + 0.022), (0, 0, 0.4), name='pizza')
    bm = bmesh.new(); bm.from_mesh(slice_.data)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(math.sin(0.4), math.cos(0.4), 0), clear_inner=True); bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(math.sin(0.4), -math.cos(0.4), 0), clear_inner=True)
    keep_round(bm, 0.082); bm.to_mesh(slice_.data); bm.free()


def keep_round(bm, r, n=28):
    for i in range(n):
        a = 2 * math.pi * i / n
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(math.cos(a) * r, math.sin(a) * r, 0), plane_no=(math.cos(a), math.sin(a), 0), clear_outer=True)


def pizza_box(M, at, rot, open_=False, group='byt', parent=None, size=0.33):
    card = material('karton', tex='cotton_jersey', tint='#c99c67', normal=0.35, rough=0.9, double=True)
    e = bpy.data.objects.new('krabice od pizzy', None); collect(group).objects.link(e); e.location = at; e.rotation_euler = (0, 0, rot)
    s, h, t = size, 0.038, 0.0022
    P = [box((s, s, t), (0, 0, t / 2), card, bevel=0, uv=0.2, name='krabice', group=group)]
    for sx, sy in ((1, 0), (-1, 0), (0, 1), (0, -1)): P.append(box((t if sx else s, t if sy else s, h), (sx * s / 2, sy * s / 2, h / 2), card, bevel=0, uv=0.2, name='krabice', group=group))
    lid = bpy.data.objects.new('víko', None); collect(group).objects.link(lid); lid.parent = e; lid.location = (0, s / 2, h); lid.rotation_euler = (math.radians(-108), 0, 0) if open_ else (0, 0, 0)
    P2 = [box((s, s, t), (0, -s / 2, 0), card, bevel=0, uv=0.2, name='víko', group=group), label(33, (s * 0.94, s * 0.94), (0, -s / 2, t / 2 + 0.0006), (0, 0, 0), name='víko', group=group)]
    if open_:
        for sx in (-1, 1): P2.append(box((t, s, 0.03), (sx * s / 2, -s / 2, -0.015), card, bevel=0, uv=0.2, name='víko', group=group))
        P2.append(box((s, t, 0.03), (0, -s, -0.015), card, bevel=0, uv=0.2, name='víko', group=group))
        pie = label(32, (0.3, 0.3), (0, 0, 0.014), (0, 0, 0.3), name='pizza', group=group)
        bm = bmesh.new(); bm.from_mesh(pie.data); keep_round(bm, 0.147)
        # Tři kousky už někdo snědl.
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, 0), plane_no=(0, 1, 0)); geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, 0), plane_no=(1, 0.18, 0))
        gone = [f for f in bm.faces if f.calc_center_median().y < 0 and f.calc_center_median().dot(Vector((1, 0.18, 0))) > 0]
        bmesh.ops.delete(bm, geom=gone, context='FACES')
        bm.to_mesh(pie.data); bm.free(); pie.data.shade_flat(); P.append(pie)
        so = pie.modifiers.new('t', 'SOLIDIFY'); so.thickness = 0.011; so.offset = -1; apply(pie)
    for o in P: o.parent = e
    for o in P2: o.parent = lid
    if parent: e.parent = parent
    return e


def record_player(M, at, rot):
    e = bpy.data.objects.new('gramofon', None); collect('byt').objects.link(e); e.location = at; e.rotation_euler = (0, 0, rot)
    wood = material('gramofon', tex='wood_table_worn', tint='#c98a58')
    P = [box((0.44, 0.35, 0.1), (0, 0, 0.062), wood, bevel=0.006, uv=0.8, uvrot=True, name='gramofon'), box((0.425, 0.335, 0.004), (0, 0, 0.114), M['black'], bevel=0.001, name='gramofon'), cyl(0.152, 0.016, (-0.055, 0, 0.124), M['chrome'], seg=64, name='talíř gramofonu')]
    P.append(cyl(0.149, 0.003, (-0.055, 0, 0.1335), material('vinyl', color='#0c0c0e', rough=0.22), seg=72, bevel=0.0008, name='vinyl')); P[-1]['role'] = 'vinyl'
    P.append(cyl(0.05, 0.0006, (-0.055, 0, 0.1355), material('etiketa', color='#c9572b', rough=0.6), seg=40, bevel=0, name='etiketa')); P.append(cyl(0.003, 0.012, (-0.055, 0, 0.141), M['chrome'], seg=10, name='osička'))
    P += [cyl(0.02, 0.03, (0.165, 0.11, 0.13), M['chrome'], seg=24, name='rameno'), tube([(0.165, 0.14, 0.148), (0.165, 0.1, 0.15), (0.15, -0.03, 0.148), (0.105, -0.085, 0.142)], 0.0042, M['chrome'], name='rameno'), box((0.018, 0.03, 0.01), (0.1, -0.092, 0.14), M['black'], rot=-0.6, bevel=0.002, name='přenoska')]
    for k in range(3): P.append(cyl(0.011, 0.012, (0.11 + k * 0.035, -0.145, 0.121), M['chrome'], seg=20, name='knoflík'))
    for sx in (-1, 1):
        for sy in (-1, 1): P.append(cyl(0.016, 0.014, (sx * 0.18, sy * 0.14, 0.006), M['black'], seg=16, name='nožka'))
    for o in P: o.parent = e


def fridge(M, at):
    """Stojí čelem k místnosti; staví se u počátku a pak se celá otočí na místo."""
    before = set(bpy.data.objects); x, y = 0.0, 0.0
    body = material('lednice', color='#c9c4b4', rough=0.32, coat=0.5)
    o = box((0.56, 0.58, 1.42), (x, y, 0.76), body, bevel=0.06, seg=6, name='lednice', bake='lm'); shade(o, 60)
    d1 = box((0.06, 0.575, 1.0), (x + 0.3, y, 0.56), body, bevel=0.028, seg=5, name='dveře lednice', bake='lm'); d2 = box((0.06, 0.575, 0.36), (x + 0.3, y, 1.255), body, bevel=0.028, seg=5, name='dveře lednice', bake='lm')
    for d in (d1, d2): shade(d, 60)
    for z, h in ((0.9, 0.2), (1.2, 0.13)): tube([(x + 0.325, y - 0.235, z - h / 2), (x + 0.37, y - 0.235, z - h / 2 + 0.02), (x + 0.37, y - 0.235, z + h / 2 - 0.02), (x + 0.325, y - 0.235, z + h / 2)], 0.009, M['chrome'], name='madlo lednice', smooth=False)
    box((0.004, 0.12, 0.022), (x + 0.332, y + 0.16, 1.37), M['chrome'], bevel=0.001, name='znak lednice')
    face = x + 0.3325
    for i, dy, z, s, r in ((6, 0.12, 0.86, 0.13, 0.05), (21, -0.03, 0.72, 0.15, -0.06), (22, 0.14, 0.62, 0.15, 0.04), (20, -0.06, 0.93, 0.15, -0.03), (16, 0.14, 1.24, 0.09, 0.08), (18, 0.03, 1.3, 0.09, -0.05), (2, -0.02, 1.17, 0.08, 0.1), (19, 0.17, 0.44, 0.09, -0.1), (23, -0.1, 0.5, 0.1, 0.02)):
        label(i, (s, s), (face + rnd.random() * 0.002, y + dy, z), (Matrix.Rotation(HALF, 4, 'Z') @ Matrix.Rotation(HALF, 4, 'X') @ Matrix.Rotation(r, 4, 'Z')).to_euler(), curl=0.012, name='vzkaz')
        cyl(0.011, 0.008, (face + 0.006, y + dy + rnd.gauss(0, 0.01), z + s * 0.4), material('magnet ' + str(i % 4), color=('#c23b2b', '#2d6fa3', '#e0b02e', '#2f8a63')[i % 4], rough=0.35), euler=(0, HALF, 0), seg=16, name='magnet')
    e = bpy.data.objects.new('lednice', None); collect('byt').objects.link(e); e.location = at; e.rotation_euler = (0, 0, -HALF)
    for o in set(bpy.data.objects) - before - {e}:
        if o.parent is None: o.parent = e


def poster(i, at, rot, k=1.0):
    label(i, (0.5 * k, 0.75 * k), at, (Matrix.Rotation(rot, 4, 'Z') @ Matrix.Rotation(HALF, 4, 'X')).to_euler(), w=2, h=3, name='plakát')
    tape = material('páska', color='#cfc7a8', rough=0.5, alpha=0.75, double=True)
    c, s = math.cos(rot), math.sin(rot)
    for dx, dz, r in ((-0.24 * k, 0.365 * k, 0.7), (0.24 * k, 0.365 * k, -0.7), (-0.24 * k, -0.365 * k, -0.6), (0.24 * k, -0.365 * k, 0.8)): box((0.07, 0.0006, 0.022), (at[0] + dx * c + s * 0.002, at[1] + dx * s - c * 0.002, at[2] + dz), tape, bevel=0, name='páska', euler=(0, r, rot))


def pot(M, at, model, part, scale, size=1.0, rot=0.0, tint=None):
    place('planter_pot_clay', at, scale=size, rot=rot)
    cyl(0.1 * size, 0.01, (at[0], at[1] + 0.0, at[2] + 0.185 * size), material('hlína', tex='dirty_carpet', tint='#5a4632'), name='hlína', bevel=0)
    place(model, (at[0], at[1], at[2] + 0.185 * size), scale=scale, keep=(part,), center=True, rot=rot, tint=tint)


def sneaker(M, F, at, rot, tip=0.0):
    e = bpy.data.objects.new('teniska', None); collect('byt').objects.link(e); e.location = at; e.rotation_euler = (tip, 0, rot)
    sole = material('podrážka', color='#d9d2c0', rough=0.7); up = material('teniska', tex='denim_fabric', tint='#b0543a')
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=18, radius=1)
    for v in bm.verts:
        x, y, z = v.co
        w = 0.042 + 0.008 * (y < 0)
        top = 0.055 + 0.05 * max(0, y) ** 0.7
        v.co = (x * w, y * 0.14, 0.02 + max(0, z) * top * 1.15)
    u = from_bmesh(bm, 'teniska', up, 'byt', 'vc', 180); boxuv(u, 0.25); u.parent = e
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=1, radius2=1, depth=1)
    s = from_bmesh(bm, 'podrážka', sole, 'byt', 'vc', 40); s.scale = (0.047, 0.146, 0.026); s.location = (0, 0, 0.013); s.parent = e; boxuv(s, 1)
    hole = cyl(0.028, 0.012, (0, 0.075, 0.121), M['dark'], seg=20, name='teniska', bevel=0.004); hole.scale = (0.9, 1.5, 1); hole.parent = e
    for k in range(4): tube([(-0.02, -0.03 + k * 0.022, 0.082 + k * 0.009), (0, -0.032 + k * 0.022, 0.09 + k * 0.009), (0.02, -0.03 + k * 0.022, 0.082 + k * 0.009)], 0.0024, sole, seg=6, res=4, name='tkanička').parent = e


def bed(M, F):
    """Postel čelem k západní stěně, peřina odhrnutá, jak z ní někdo vylezl."""
    cx, cy = V['postel']['x'], V['postel']['y']; L, W = V['postel']['delka'], V['postel']['sirka']
    frame = material('rám postele', tex='wood_table_worn', tint='#b98a63')
    rails = [box((L, 0.04, 0.2), (cx, cy + s * (W / 2 + 0.01), 0.27), frame, bevel=0.007, uv=1.3, name='bočnice', bake='lm') for s in (-1, 1)]
    for x, h in ((cx - L / 2 - 0.02, 0.98), (cx + L / 2 + 0.02, 0.44)):
        box((0.045, W + 0.06, h - 0.14), (x, cy, 0.14 + (h - 0.14) / 2), frame, bevel=0.009, uv=1.3, uvrot=True, name='čelo postele', bake='lm')
        for y in (cy - W / 2, cy + W / 2): box((0.07, 0.07, h + 0.02), (x, y, h / 2 + 0.01), frame, bevel=0.01, uv=1.3, name='noha postele', bake='lm')
    mattress = cushion((L - 0.04, W - 0.04, 0.26), (cx, cy, 0.45), F['sheet'], puff=0.4, name='matrace', seed=3)
    p = [cushion((0.5, 0.7, 0.24), (cx - 0.7, cy + 0.34, 0.68), F['pillow'], name='polštář', seed=8, sag=0.05, edge=0.1, puff=1.5, euler=(0.03, -0.3, 0.1)), cushion((0.5, 0.7, 0.24), (cx - 0.72, cy - 0.34, 0.67), F['pillow'], name='polštář', seed=15, sag=0.04, edge=0.1, puff=1.5, euler=(-0.03, -0.26, -0.16))]
    d = sheet(F['duvet'], 1.95, 1.98, (cx + 0.2, cy + 0.02, 1.0), 0.12, 110, 112, 'peřina', 0.42, wave=0.13, fold=0.22)
    ground = box((4, 4, 0.02), (cx, cy, -0.012), M['dark'], bevel=0, name='dočasná zem')
    cloth_drop(d, [mattress, *p, *rails, ground], frames=80, thickness=0.055, stiffness=3, mass=0.5)
    folds(d, 0.036, 2.6, 3); smooth(d, 0.5, 3); shade(d, 180)
    k = sheet(F['plaid'], 0.62, 1.9, (cx + 0.66, cy - 0.12, 1.02), -0.12, 56, 130, 'deka', 0.5, wave=0.03)
    cloth_drop(k, [mattress, d, ground], frames=80, thickness=0.008, stiffness=6, mass=0.35); smooth(k, 0.6, 7); shade(k, 180)
    bpy.data.objects.remove(ground)
    # Noční stolek, lampa, budík a sklenice.
    nx, ny, _ = spot('nocni_stolek')
    place('painted_wooden_nightstand', (nx, ny, 0), rot=HALF, scale=(0.95, 0.95, 0.9), tint='#8d7355')
    z = 0.555
    base = (nx - 0.04, ny + 0.08, z)
    lathe([(0, 0), (0.075, 0), (0.078, 0.012), (0.03, 0.03), (0.018, 0.06), (0.022, 0.16), (0.012, 0.18), (0.01, 0.3)], base, M['brass'], name='lampička')
    dome = lathe([(0.168, 0.2), (0.172, 0.215), (0.16, 0.29), (0.125, 0.35), (0.07, 0.385), (0.02, 0.395), (0.018, 0.39), (0.068, 0.378), (0.12, 0.343), (0.154, 0.287), (0.164, 0.213)], base, material('stínítko', color='#ffe2b0', emit='#ffb05a', power=4.5, double=True), name='stínítko', bake='none'); dome['role'] = 'svítí'
    place('alarm_clock_01', (nx + 0.13, ny - 0.12, z), rot=1.1, scale=0.8); glass(M, (nx + 0.16, ny + 0.12, z), water=True)
    for i in range(3): book((nx - 0.1, ny - 0.13, z + 0.002 + i * 0.033), (0.14, 0.2, 0.031), 0.2 - i * 0.24, i * 7 + 2, flat=True)
    # Plakáty nad postelí a světýlka pod pozednicí.
    for i, y, k_ in ((42, 1.32, 0.86), (40, 2.0, 0.86), (44, 2.66, 0.86)): poster(i, (WEST + 0.012, y, 1.36), HALF, k_)


def sheet(mat, lx, ly, at, rot, nx, ny, name, uv, wave=0.05, fold=0.0):
    """Kus látky připravený ke spuštění na nábytek."""
    bm = bmesh.new(); vs = [[None] * (ny + 1) for _ in range(nx + 1)]
    sd = rnd.random() * 40
    for i in range(nx + 1):
        for j in range(ny + 1):
            u, v = i / nx, j / ny
            x, y = (u - 0.5) * lx, (v - 0.5) * ly
            f = fold * max(0, (0.26 - u) / 0.26) * (0.6 + 0.4 * math.sin(v * 5 + 1))
            z = wave * math.sin(x * 8 + 2.4 * y + sd) * math.sin(y * 5 + 1) + wave * 0.7 * noise.noise(Vector((x * 4 + sd, y * 4, 2))) + f * 0.55
            vs[i][j] = bm.verts.new((x + f, y, z))
    for i in range(nx):
        for j in range(ny): bm.faces.new((vs[i][j], vs[i + 1][j], vs[i + 1][j + 1], vs[i][j + 1]))
    d = from_bmesh(bm, name, mat, 'byt', 'vc', 180); boxuv(d, uv); d.location = at; d.rotation_euler = (0, 0, rot)
    bpy.context.view_layer.update()
    return d


def workstation(M, F):
    cx, cy, w = V['stul']['x'], V['stul']['y'], V['stul']['sirka']
    top = 0.755
    wood = material('stůl', tex='oak_wood_planks', tint='#cfa06a'); legs = material('ocelové nohy', color='#17191c', rough=0.5, metal=0.5)
    for i in range(4): box((w, 0.178, 0.04), (cx + rnd.gauss(0, 0.003), cy - 0.27 + i * 0.18, top - 0.02), wood, bevel=0.005, uv=1.5, name='deska stolu', bake='lm')
    for sx in (-1, 1):
        for sy in (-0.31, 0.31): box((0.05, 0.05, top - 0.04), (cx + sx * (w / 2 - 0.07), cy + sy, (top - 0.04) / 2), legs, bevel=0.003, name='noha stolu', bake='lm')
        for z in (0.06, top - 0.066): box((0.05, 0.6, 0.05), (cx + sx * (w / 2 - 0.07), cy, z), legs, bevel=0.003, name='příčka stolu', bake='lm')
    box((w - 0.2, 0.05, 0.05), (cx, cy + 0.31, top - 0.066), legs, bevel=0.003, name='příčka stolu', bake='lm')
    kx, ky, kr = spot('klavesnice')
    box((0.92, 0.36, 0.004), (kx + 0.12, ky + 0.0, top + 0.002), material('podložka', tex='cotton_jersey', tint='#262b30'), rot=kr, bevel=0.0015, uv=0.3, name='podložka')
    # Monitor.
    mx, my, mr = spot('monitor')
    e = bpy.data.objects.new('monitor', None); collect('byt').objects.link(e); e.location = (mx, my, top); e.rotation_euler = (0, 0, mr)
    tilt = (-0.06, 0, 0)
    P = [cyl(0.11, 0.012, (0, 0.05, 0.006), M['black'], name='noha monitoru'), box((0.05, 0.022, 0.24), (0, 0.06, 0.12), M['black'], name='sloupek monitoru'), box((0.73, 0.034, 0.43), (0, 0.022, 0.34), M['black'], bevel=0.007, name='monitor', euler=tilt, bake='lm')]
    P.append(screen((0.706, 0.397), (0, 0.0022, 0.3435), tilt, 'monitor.png', 'obrazovka', 4.0))
    for i, dx, dz, r in ((0, -0.31, 0.115, 0.05), (4, -0.235, 0.108, -0.08)): P.append(label(i, (0.066, 0.066), (dx, -0.006, dz), (HALF - 0.06, 0, r), curl=0.012))
    for o in P: o.parent = e
    lap = place('classic_laptop', (cx - 0.83, cy + 0.06, top), rot=0.32, scale=0.62)
    for k in range(3): book((cx - 1.0 + rnd.gauss(0, 0.01), cy - 0.24, top + 0.002 + k * 0.03), (0.15, 0.21, 0.028), 0.5 - k * 0.2, k * 6 + 3, flat=True)
    keyboard(M, (kx, ky, top + 0.004), kr)
    R = Matrix.Rotation(kr, 3, 'Z')
    at = lambda dx, dy, dz=0.0: Vector((kx, ky, top + dz)) + R @ Vector((dx, dy, 0))
    mouse = lathe([(0, 0), (0.03, 0), (0.0335, 0.008), (0.031, 0.022), (0.02, 0.032), (0, 0.036)], at(0.3, 0.0, 0.004), M['black'], seg=28, name='myš'); mouse.scale = (0.95, 1.75, 1); mouse.rotation_euler = (0, 0, kr)
    cable(at(0.3, 0.055, 0.018), (mx + 0.1, my + 0.1, top + 0.01), M['black'], sag=0, r=0.0022, floor=top + 0.006, wobble=0.03); cable(at(-0.1, 0.07, 0.012), (mx - 0.1, my + 0.1, top + 0.01), M['black'], sag=0, r=0.0026, floor=top + 0.006, wobble=0.03)
    mug((mx + 0.12, my - 0.36, top), '#e2ddd0', rot=-0.5, scale=1.15)
    headphones(M, (cx + 0.66, cy - 0.12, top + 0.018), -0.5)
    lamp = place('desk_lamp_arm_01', (cx + w / 2 - 0.16, cy + 0.2, top), rot=2.35, scale=0.98)
    notebook = quad((0.3, 0.212), (cx + 0.42, cy - 0.27, top + 0.012), -0.16, 'sesit.png', 'sešit'); box((0.3, 0.212, 0.01), (cx + 0.42, cy - 0.27, top + 0.0055), material('papír', color='#d8cdb4', rough=0.95), rot=-0.16, bevel=0.002, name='sešit')
    cyl(0.0042, 0.14, (cx + 0.46, cy - 0.28, top + 0.0175), material('tužka', color='#d9a21b', rough=0.4), euler=(HALF, 0, 0.9), seg=8, bevel=0, name='tužka')
    # Kelímek s tužkami, telefon, disky, rozbočovač.
    px, py = mx + 0.47, my + 0.0
    lathe([(0, 0), (0.038, 0), (0.04, 0.1), (0.036, 0.1), (0.035, 0.006), (0, 0.006)], (px, py, top), M['black'], name='kelímek')
    for k in range(7): cyl(0.0038, 0.17, (px + rnd.gauss(0, 0.012), py + rnd.gauss(0, 0.012), top + 0.1), material('tužka ' + str(k % 4), color=('#d9a21b', '#b0382c', '#2d6f8f', '#e6dfcf')[k % 4], rough=0.4), euler=(rnd.gauss(0, 0.16), rnd.gauss(0, 0.16), 0), seg=8, bevel=0, name='tužka')
    box((0.075, 0.155, 0.009), (cx + 0.78, cy - 0.27, top + 0.0045), M['black'], rot=-1.1, bevel=0.003, name='telefon')
    box((0.078, 0.115, 0.016), (cx + 0.93, cy - 0.18, top + 0.008), material('disk', color='#1b2a3b', rough=0.35), rot=0.3, bevel=0.004, name='disk'); box((0.076, 0.11, 0.013), (cx + 0.935, cy - 0.175, top + 0.0225), material('disk 2', color='#8a2f25', rough=0.4), rot=0.12, bevel=0.004, name='disk')
    box((0.095, 0.03, 0.014), (mx - 0.5, my + 0.03, top + 0.007), M['black'], rot=0.1, bevel=0.003, name='rozbočovač')
    for k in range(3): box((0.012, 0.038, 0.007), (mx - 0.53 + k * 0.026, my - 0.005, top + 0.009), material(f'fleška {k}', color=('#c7452f', '#e8e4da', '#2c8f6d')[k], rough=0.4), rot=0.1, bevel=0.0015, name='fleška')
    # Router s ledkami na desce vpravo.
    rx, ry, rz = cx + 0.67, cy + 0.19, top
    box((0.21, 0.13, 0.032), (rx, ry, rz + 0.018), material('router', color='#17191d', rough=0.4), rot=-0.1, bevel=0.007, name='router')
    for dx in (-0.09, 0.09): cyl(0.005, 0.16, (rx + dx, ry + 0.055, rz + 0.1), M['black'], euler=(-0.12, dx * 2.4, 0), seg=12, name='anténa')
    for k in range(6): box((0.008, 0.002, 0.005), (rx - 0.055 + k * 0.022, ry - 0.0655 - (k - 2.5) * 0.0022, rz + 0.02), material('ledka' if k != 3 else 'ledka 2', color='#06120c', emit='#4dffb0' if k != 3 else '#ffb040', power=26), rot=-0.1, bevel=0, name='ledka', bake='none')['role'] = 'ledka'
    cable((rx + 0.02, ry + 0.06, rz + 0.012), (cx + 0.8, cy + 0.36, 0.3), material('síťový kabel', color='#d9b13a', rough=0.5), sag=0.03, r=0.0028, wobble=0.03)
    # Pod stolem: prodlužka, kabely, starý počítač bez bočnice a komoda.
    box((0.36, 0.06, 0.045), (cx + 0.5, cy + 0.16, 0.024), material('prodlužka', color='#c9c4b8', rough=0.5), rot=0.15, bevel=0.008, name='prodlužka')
    for k in range(13):
        cable((cx - 0.4 + k * 0.1, cy + 0.33, top - 0.05), (cx + 0.36 + (k % 6) * 0.055, cy + 0.17, 0.05), [M['black'], M['black'], material('síťový kabel', color='#d9b13a'), material('bílý kabel', color='#b9b6ad', rough=0.5)][k % 4], sag=rnd.uniform(0.08, 0.24), r=rnd.uniform(0.0026, 0.0045), wobble=0.09)
    cable((cx + 0.66, cy + 0.17, 0.03), (EAST - 0.05, NORTH - 0.2, 0.28), M['black'], sag=0.2, r=0.004, wobble=0.12)
    tower(M, (cx + 0.12, cy + 0.08, 0))
    place('wooden_crate_01', (cx - 0.83, cy + 0.02, 0), rot=0.1, scale=(0.78, 0.9, 1.0), drop=('lid',), tint='#8a6a4c')
    for k in range(4): book((cx - 0.83, cy - 0.02, 0.29 + k * 0.034), (0.16, 0.23, 0.032), rnd.gauss(0, 0.25), k * 9 + 4, flat=True)
    # Parapet: knihy, květiny.
    x = WIN[0] + 0.03
    for k in range(11):
        t = rnd.uniform(0.022, 0.046); book((x, NORTH - 0.17, WIN[2]), (t, 0.15, rnd.uniform(0.2, 0.27)), rnd.gauss(0, 0.02), k * 5 + 2, lean=-0.17 if k == 10 else 0); x += t + 0.002
    pot(M, (3.0, NORTH - 0.13, WIN[2]), 'anthurium_botany_01', '01_b', 0.62, 0.8, 0.6); place('potted_plant_04', (3.42, NORTH - 0.08, WIN[2]), rot=2.7, scale=0.95, tint='#8a7a4a'); place('potted_plant_04', (4.72, NORTH - 0.08, WIN[2]), rot=0.7, scale=1.0)
    chair(M, spot('zidle')[:2], spot('zidle')[2])
    backpack(M, F, (2.44, 3.5, 0))
    sneaker(M, F, (4.42, 3.5, 0), 0.5); sneaker(M, F, (4.56, 3.46, 0), 0.2)


def table(M, F):
    """Konferenční stolek se spodní policí plnou desek a knih."""
    x, y, r = spot('stolek')
    e = bpy.data.objects.new('stolek', None); collect('byt').objects.link(e); e.location = (x, y, 0.012); e.rotation_euler = (0, 0, r)
    wood = material('stolek', tex='oak_wood_planks', tint='#d6ab78'); L, W, h = 1.24, 0.64, 0.44; P = []
    for k in range(4): P.append(box((L, W / 4 - 0.003, 0.036), (0, (k - 1.5) * W / 4, h - 0.018), wood, bevel=0.005, uv=1.2, name='deska stolku', bake='lm'))
    P.append(box((L - 0.08, W - 0.06, 0.024), (0, 0, 0.1), wood, bevel=0.004, uv=1.2, name='police stolku', bake='lm'))
    for sx in (-1, 1):
        for sy in (-1, 1): P.append(box((0.055, 0.055, h - 0.036), (sx * (L / 2 - 0.04), sy * (W / 2 - 0.04), (h - 0.036) / 2), wood, bevel=0.005, uv=1.2, name='noha stolku', bake='lm'))
    n = len(P)
    # Předměty na desce. Souřadnice jsou vůči stolku.
    P += [lathe([(0, 0), (0.05, 0), (0.09, 0.02), (0.13, 0.075), (0.135, 0.085), (0.128, 0.084), (0.085, 0.028), (0, 0.012)], (0.02, 0.14, h), material('miska', tex='oak_wood_planks', tint='#d8a468'), name='miska')]
    chip = material('brambůrek', color='#e0a83e', rough=0.7, double=True)
    for k in range(46):
        a, q = rnd.random() * 6.28, rnd.random() ** 0.5 * 0.1
        c = lathe([(0, 0.004), (0.014, 0.001), (0.026, 0.0)], (0.02 + math.cos(a) * q, 0.14 + math.sin(a) * q, h + 0.05 + (0.1 - q) * 0.42 + rnd.random() * 0.016), chip, seg=9, name='brambůrek', euler=(rnd.gauss(0, 0.7), rnd.gauss(0, 0.7), a)); c.scale = (1, 0.8, 1); P.append(c)
    green = material('láhev', color='#2c4a1c', rough=0.08, coat=0.5); paper = material('etiketa piva', color='#d9cfae', rough=0.7)
    P += [lathe([(0, 0), (0.03, 0), (0.0315, 0.006), (0.0315, 0.135), (0.026, 0.165), (0.0145, 0.195), (0.013, 0.235), (0.0142, 0.238), (0.0142, 0.246), (0.01, 0.246)], (-0.3, 0.2, h), green, seg=32, name='pivo'), cyl(0.0319, 0.062, (-0.3, 0.2, h + 0.08), paper, seg=32, bevel=0, name='etiketa piva'), cyl(0.0322, 0.018, (-0.3, 0.2, h + 0.09), material('proužek etikety', color='#9c2f22', rough=0.6), seg=32, bevel=0, name='etiketa piva')]
    P.append(mug((0.37, 0.12, h), '#1d2024', rot=2.7, scale=1.1)); P.append(place('gamepad', (0.33, -0.12, h), rot=0.35, scale=0.46))
    for k in range(2): P.append(book((0.2, -0.22, h + 0.002 + k * 0.03), (0.13, 0.19, 0.028), 1.5 - 0.15 * k, 8 + k * 9, flat=True))
    # Druhý notebook s nálepkou, zaklapnutý napůl.
    al = material('hliník', color='#33373b', rough=0.4, metal=0.6)
    P += [box((0.33, 0.23, 0.014), (-0.18, -0.12, h + 0.008), al, rot=0.22, bevel=0.005, name='notebook'), box((0.33, 0.008, 0.225), (-0.158, -0.216, h + 0.107), al, bevel=0.003, name='notebook', euler=(0.32, 0, 0.22)), label(24, (0.1, 0.1), (-0.156, -0.2235, h + 0.112), (HALF + 0.32, 0, 0.22), name='nálepka')]
    # Desky v polici opřené do řady, vedle knihy naležato.
    for k in range(30):
        lp = box((0.0045, 0.31, 0.29), (-0.5 + k * 0.0152, -0.13, 0.262), material(f'hřbet desky {k % 7}', color=('#1c1b1d', '#6b2a22', '#c8bfa8', '#24434a', '#8a6a2c', '#2b2f3a', '#a8552e')[k % 7], rough=0.65), bevel=0, name='deska', euler=(0, 0.08, 0)); P.append(lp)
    for c, dx in enumerate((0.14, 0.4)):
        for k in range(5 - c): P.append(book((dx + rnd.gauss(0, 0.01), -0.12, 0.114 + k * 0.034), (0.15, 0.22, 0.032), rnd.gauss(0, 0.12) + 0.0, k * 7 + c * 3 + 1, flat=True))
    for o in P: o.parent = e


def living(M, F):
    # Prošlapaný koberec.
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    lx, ly, nx, ny = 3.0, 2.05, 90, 60
    g = [[bm.verts.new(((i / nx - 0.5) * lx + 0.01 * math.sin(j * 0.4), (j / ny - 0.5) * ly + 0.012 * math.sin(i * 0.23), 0.012 + 0.006 * noise.noise(Vector((i * 0.11, j * 0.11, 4))) + (0.028 * max(0, (i - 80) / 10) ** 2 * max(0, (j - 48) / 12)))) for j in range(ny + 1)] for i in range(nx + 1)]
    for i in range(nx):
        for j in range(ny):
            f = bm.faces.new((g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]))
            for loop, (a, b) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))): loop[uvl].uv = (a / nx, b / ny)
    rx, ry, rr = spot('koberec')
    rug = from_bmesh(bm, 'koberec', material('koberec', img='rug.png', tint='#c9b6a4', rough=0.98, sheen=0.2), 'byt', 'lm', 180); rug['plan'] = 'xy'
    rug.location = (rx, ry, 0); rug.rotation_euler = (0, 0, rr)
    fringe = material('třásně', color='#a08c6a', rough=1)
    for sx in (-1, 1):
        for k in range(96):
            y = (k / 95 - 0.5) * ly
            t = tube([(sx * lx / 2, y, 0.012), (sx * (lx / 2 + 0.03), y + rnd.gauss(0, 0.004), 0.008), (sx * (lx / 2 + 0.06), y + rnd.gauss(0, 0.012), 0.004)], 0.0026, fringe, seg=4, res=2, name='třáseň'); t.parent = rug
    couch(M, F, spot('gauc')[:2], spot('gauc')[2]); table(M, F)


def kitchen(M, F):
    """Kuchyňka mezi lednicí a oknem, čelem do místnosti."""
    front = material('kuchyň dvířka', tex='painted_plaster_wall', tint='#7b8a80', normal=0.25, rough=0.5); side = material('kuchyň korpus', color='#b9b1a0', rough=0.55)
    top_ = material('kuchyň deska', tex='wood_table_worn', tint='#a87c54'); depth = 0.56
    x0, x1 = V['linka']['x']; cx, w = (x0 + x1) / 2, x1 - x0; yf = NORTH - depth
    box((w, depth - 0.03, 0.72), (cx, NORTH - (depth - 0.03) / 2, 0.46), side, bevel=0.003, name='skříňka', bake='lm'); box((w, depth - 0.08, 0.1), (cx, NORTH - (depth - 0.08) / 2, 0.05), M['black'], bevel=0.002, name='sokl', bake='lm')
    box((w + 0.02, depth + 0.04, 0.036), (cx, NORTH - (depth + 0.04) / 2, 0.84), top_, bevel=0.005, uv=1.2, uvrot=True, name='pracovní deska', bake='lm')
    for k in range(2):
        xc = x0 + w / 4 * (1 + 2 * k); dw = w / 2 - 0.008
        box((dw, 0.018, 0.52), (xc, yf + 0.018, 0.37), front, bevel=0.003, uv=1.2, name='dvířka', bake='lm'); box((dw - 0.1, 0.006, 0.4), (xc, yf + 0.008, 0.37), front, bevel=0.003, uv=1.2, name='dvířka', bake='lm'); box((dw, 0.018, 0.16), (xc, yf + 0.018, 0.725), front, bevel=0.003, uv=1.2, name='šuplík', bake='lm')
        tube([(xc - 0.05, yf + 0.008, 0.74), (xc - 0.045, yf - 0.018, 0.74), (xc + 0.045, yf - 0.018, 0.74), (xc + 0.05, yf + 0.008, 0.74)], 0.0045, M['brass'], name='úchytka', smooth=False)
        hx = xc + (0.1 if k == 0 else -0.1); tube([(hx, yf + 0.008, 0.6), (hx, yf - 0.018, 0.59), (hx, yf - 0.018, 0.51), (hx, yf + 0.008, 0.5)], 0.0045, M['brass'], name='úchytka', smooth=False)
    glaze = [material(f'kachle {i}', color=c, rough=0.16, coat=0.4) for i, c in enumerate(('#9aa39a', '#87928c', '#a8aea2', '#78857f'))]
    for i in range(12):
        for j in range(6):
            if (i, j) in ((4, 5), (9, 2)): continue
            box((0.094, 0.008, 0.094), (x0 + 0.05 + i * 0.0975, NORTH - 0.006, 0.91 + j * 0.0975), glaze[(i * 7 + j * 3 + (i * j) % 5) % 4], bevel=0.0025, seg=1, name='kachle')
    steel = material('nerez', color='#a9adb0', rough=0.3, metal=1); sx, sy = x0 + 0.24, NORTH - 0.29
    lathe([(0.0, -0.14), (0.15, -0.14), (0.17, -0.12), (0.178, 0.0), (0.19, 0.003), (0.19, 0.006), (0.174, 0.004), (0.165, -0.115), (0.145, -0.133), (0, -0.133)], (sx, sy, 0.862), steel, name='dřez', seg=48)
    cyl(0.179, 0.004, (sx, sy, 0.8595), M['dark'], bevel=0, name='díra dřezu')
    tube([(sx, NORTH - 0.07, 0.86), (sx, NORTH - 0.07, 1.08), (sx, NORTH - 0.11, 1.15), (sx, NORTH - 0.2, 1.15), (sx, NORTH - 0.23, 1.1)], 0.011, M['chrome'], name='baterie'); cyl(0.02, 0.05, (sx, NORTH - 0.07, 0.885), M['chrome'], name='baterie')
    for k in range(6): lathe([(0, 0.0), (0.05, 0.0), (0.098, 0.014), (0.1, 0.017), (0.06, 0.006), (0, 0.005)], (sx + rnd.gauss(0, 0.014), sy + rnd.gauss(0, 0.014), 0.8 + k * 0.016), material('talíř', color='#d9d5c9', rough=0.25, coat=0.4), name='talíř', euler=(rnd.gauss(0, 0.08), rnd.gauss(0, 0.09), 0))
    mug((sx + 0.05, sy, 0.905), '#3c6e71', tilt=(0.9, 0.3, 0.5), coffee=False); mug((sx + 0.26, sy - 0.12, 0.858), '#a8452c', rot=0.4, coffee=False)
    place('multi_cleaner_bottle', (sx - 0.16, NORTH - 0.09, 0.858), rot=0.2, scale=0.95); place('wooden_cutting_board', (x1 - 0.12, NORTH - 0.16, 0.86), euler=(1.35, 0, 0.1), scale=0.8, tint='#a88258'); place('food_apple_01', (x1 - 0.1, NORTH - 0.4, 0.86), scale=0.85)
    stx = V['sporak']['x']
    place('electric_stove', (stx, NORTH - 0.31, 0), rot=0, tint='#a9a594'); place('pot_enamel_01', (stx - 0.11, NORTH - 0.2, 0.865), rot=0.6, scale=0.95); place('brass_pan_01', (stx + 0.12, NORTH - 0.4, 0.866), rot=2.2, scale=0.6)
    # Utěrka na madle trouby.
    towel = sheet(material('utěrka', img='kostka.png', rough=0.95), 0.2, 0.62, (stx - 0.08, NORTH - 0.655, 0.79), 0, 20, 60, 'utěrka', 0.22, wave=0.006)
    for v in towel.data.vertices:
        t = (v.co.y / 0.62 + 0.5); side_ = -1 if t < 0.5 else 1; d = abs(t - 0.5) * 0.62
        v.co = Vector((v.co.x * (1 - 0.1 * d), side_ * 0.014 + 0.008 * math.sin(v.co.x * 40) * min(1, d * 6), -max(0, d - 0.02) + 0.012 * (d < 0.02)))
    so = towel.modifiers.new('t', 'SOLIDIFY'); so.thickness = 0.004; apply(towel); shade(towel, 180)
    # Police s dózami, pod ní teplé světlo a zavěšené naběračky.
    sh, xa, xb = 1.62, 1.1, 2.2; xm = (xa + xb) / 2
    for z in (sh, sh + 0.36): box((xb - xa, 0.21, 0.028), (xm, NORTH - 0.115, z), top_, bevel=0.004, uv=1.2, uvrot=True, name='police', bake='lm')
    for x in (xa + 0.12, xb - 0.12):
        for z in (sh, sh + 0.36): tube([(x, NORTH - 0.01, z - 0.12), (x, NORTH - 0.01, z - 0.016), (x, NORTH - 0.2, z - 0.016)], 0.006, M['black'], name='konzola', smooth=False)
    box((0.86, 0.02, 0.012), (xm, NORTH - 0.18, sh - 0.022), material('světlo linky', color='#201208', emit='#ffb45e', power=14), bevel=0, name='světlo linky', bake='none')['role'] = 'svítí'
    tube([(xa + 0.3, NORTH - 0.03, 1.47), (xb - 0.14, NORTH - 0.03, 1.47)], 0.005, M['chrome'], name='tyč', smooth=False)
    for k in range(6):
        x = xa + 0.36 + k * 0.1; tube([(x, NORTH - 0.035, 1.47), (x, NORTH - 0.04, 1.27)], 0.004, M['chrome'], name='naběračka', smooth=False)
        lathe([(0, 0), (0.026, 0.008), (0.034, 0.024), (0.031, 0.024), (0.024, 0.011), (0, 0.004)], (x, NORTH - 0.052, 1.25), steel, name='naběračka', seg=20, euler=(HALF - 0.2, 0, 0))
    jar = material('sklenice zavařovací', color='#dfe8e4', rough=0.06, trans=0.9, ior=1.2)
    for z, row in ((sh, ((1.17, '#3a2213', 1.1), (1.29, '#d8c79a', 0.9), (1.42, '#a85f2c', 1.2), (1.55, '#5a3318', 1.0))), (sh + 0.36, ((1.2, '#7a5a2a', 1.3), (1.34, '#c8b88a', 1.1), (1.62, '#4a2a16', 1.25), (1.77, '#b0452a', 1.0), (2.06, '#d6c49a', 1.15)))):
        for k, (x, c, q) in enumerate(row): lathe([(0, 0), (0.042 * q, 0), (0.045 * q, 0.006), (0.045 * q, 0.1 * q), (0.034 * q, 0.12 * q), (0.034 * q, 0.13 * q)], (x, NORTH - 0.11, z + 0.014), jar, name='dóza', bake='none'); cyl(0.041 * q, 0.08 * q, (x, NORTH - 0.11, z + 0.016 + 0.04 * q), material('obsah ' + c, color=c, rough=0.95), name='obsah'); cyl(0.037 * q, 0.018, (x, NORTH - 0.11, z + 0.02 + 0.138 * q), M['door'], name='víčko')
    for k, (x, c) in enumerate(((1.7, '#a8452c'), (1.81, '#d8d2c2'), (1.93, '#2f5a57'), (2.05, '#d9a53a'))): mug((x, NORTH - 0.11 + rnd.gauss(0, 0.01), sh + 0.014), c, rot=k * 1.3 + 0.4, coffee=False)
    place('jug_01', (1.48, NORTH - 0.11, sh + 0.374), rot=2.3, scale=0.8); place('wine_bottles_01', (1.92, NORTH - 0.11, sh + 0.374), rot=HALF, scale=0.8, keep=('burgundy',), center=True)
    lx, ly, _ = spot('lednice'); fridge(M, (lx, ly, 0))
    for x, k in ((lx - 0.18, 0), (lx - 0.06, 1), (lx + 0.05, 2)): lathe([(0, 0), (0.035, 0), (0.037, 0.01), (0.037, 0.15), (0.013, 0.2), (0.012, 0.27), (0.015, 0.272), (0.015, 0.28), (0, 0.28)], (x, ly - 0.02 + 0.04 * k, 1.47), material(f'láhev {k}', color=('#2a3b1c', '#4a2412', '#1d2a2e')[k], rough=0.1, coat=0.5), seg=28, name='láhev')
    pot(M, (lx + 0.17, ly + 0.02, 1.47), 'calathea_orbifolia_01', '01_a', 0.5, 0.7, 1.1)


def rack(M, F):
    """Kovový regálek u dveří: gramofon, desky a knihy o programování."""
    x, y, _ = spot('regal'); w, d = 0.44, 0.4
    steel = material('ocelové nohy', color='#17191c', rough=0.5, metal=0.5); wood = material('knihovna', tex='wood_table_worn', tint='#8f6442')
    levels = (0.1, 0.52, 0.93)
    for sx in (-1, 1):
        for sy in (-1, 1): box((0.028, 0.028, 0.95), (x + sx * w / 2, y + sy * d / 2, 0.475), steel, bevel=0.002, name='stojina', bake='lm')
    for z in levels: box((w + 0.03, d + 0.03, 0.024), (x, y, z), wood, bevel=0.003, uv=1.2, uvrot=True, name='police regálu', bake='lm')
    for z, h in ((levels[0], 0.31), (levels[1], 0.29)):
        px = x - w / 2 + 0.03
        while px < x + w / 2 - 0.05:
            t = rnd.uniform(0.014, 0.036); book((px, y - d / 2 + 0.02 + rnd.random() * 0.02, z + 0.013), (t, 0.2, min(h, rnd.uniform(0.21, 0.3))), rnd.gauss(0, 0.01), int(rnd.random() * 40)); px += t + 0.0015
    record_player(M, (x, y, levels[2] + 0.013), 0.0)
    place('potted_plant_02', (x - 0.4, y + 0.3, 0), rot=2.1, scale=0.55)
    label(20, (0.34, 0.46), (EAST - 0.012, 4.22, 1.72), (HALF, 0, -HALF), name='mapa')


def carton(at, size, rot, i=None, open_=False, seed=0):
    """Kartonová krabice s klopami, páskou a nápisem fixou."""
    card = material('karton', tex='cotton_jersey', tint='#a87c4e', normal=0.3, rough=0.92, double=True); tape = material('hnědá páska', color='#8a6238', rough=0.35, coat=0.3)
    e = bpy.data.objects.new('krabice', None); collect('byt').objects.link(e); e.location = at; e.rotation_euler = (0, 0, rot)
    w, d, h = size; t = 0.005; P = []
    for sz, off in (((w, t, h), (0, -d / 2, h / 2)), ((w, t, h), (0, d / 2, h / 2)), ((t, d, h), (-w / 2, 0, h / 2)), ((t, d, h), (w / 2, 0, h / 2)), ((w, d, t), (0, 0, t))): P.append(box(sz, off, card, bevel=0.0015, uv=0.35, name='krabice', bake='lm', seg=1))
    if open_:
        for sz, off, eu in (((w, d / 2, t), (0, -d / 2 - 0.1, h - 0.1), (0.95, 0, 0)), ((w, d / 2, t), (0, d / 2 + 0.09, h + 0.09), (0.8, 0, 0)), ((w / 2, d, t), (w / 2 + 0.11, 0, h - 0.06), (0, 0.6, 0))): P.append(box(sz, off, card, bevel=0.0015, uv=0.35, name='klopa', bake='lm', euler=eu, seg=1))
    else:
        for s in (-1, 1): P.append(box((w, d / 2 - 0.002, t), (0, s * d / 4, h - t / 2 + 0.001), card, bevel=0.0015, uv=0.35, name='klopa', bake='lm', seg=1))
        P.append(box((0.05, d + 0.004, 0.0012), (0, 0, h + 0.002), tape, bevel=0, name='páska', euler=(0, 0, HALF))); P[-1].scale = (1, w / d, 1); P.append(box((0.0012, 0.05, 0.08), (w / 2 + 0.003, 0, h - 0.04), tape, bevel=0, name='páska'))
    if i is not None: P.append(label(i, (0.17, 0.17), (0.02, -d / 2 - 0.0035, h * 0.52), (HALF, 0, 0), name='nápis'))
    for o in P: o.parent = e
    return e


def moving(M, F):
    """Krabice, které od nastěhování nikdo nevybalil."""
    carton((0.27, 4.66, 0), (0.42, 0.4, 0.42), 0.06, 28); carton((0.25, 4.68, 0.425), (0.38, 0.36, 0.36), -0.12, 30); carton((0.27, 4.7, 0.79), (0.34, 0.32, 0.3), 0.08, 29)
    carton((0.3, 4.05, 0), (0.46, 0.42, 0.46), 0.1, 31); carton((0.27, 4.07, 0.465), (0.4, 0.36, 0.34), -0.08, 28, open_=True)
    for k in range(7): cable((0.27 + rnd.gauss(0, 0.08), 4.05 + rnd.gauss(0, 0.06), 0.8), (0.25 + rnd.gauss(0, 0.2), 3.86 + rnd.random() * 0.1, 0.62), M['black'] if k % 2 else material('bílý kabel', color='#b9b6ad', rough=0.5), sag=-0.05, r=0.004, wobble=0.05)
    place('Ukulele_01', (0.62, 3.6, 0.02), euler=(-0.22, 0, 0.5), scale=1.3)
    p = on_wall(0.86, 0.5, 0.009); box((0.74, 0.46, 0.016), p, material('rohožka', tex='dirty_carpet', tint='#7a684e'), rot=WALL_ROT, bevel=0.005, uv=0.5, name='rohožka', bake='lm')
    # U nohou gauče a za ním.
    crumple(cushion((0.2, 0.1, 0.045), (1.62, 2.98, 0.03), material('ponožka', tex='knitted_fleece', tint='#b9b3a6'), rot=0.5, name='ponožka', seed=3), 0.012, 12); crumple(cushion((0.2, 0.09, 0.04), (1.82, 3.1, 0.024), material('ponožka', tex='knitted_fleece', tint='#b9b3a6'), rot=1.9, name='ponožka', seed=6), 0.012, 12)
    crumple(cushion((0.46, 0.36, 0.09), (1.28, 3.42, 0.04), F['rust'], rot=0.7, puff=0.8, name='tričko', seed=31), 0.04, 7, 5)


def ivy(M, anchor, strands, length, spread, seed, leaf=0.066, along=None):
    """Převislá rostlina: tenké šlahouny a na nich listy."""
    r = random.Random(seed)
    stem = material('šlahoun', color='#3f4a22', rough=0.8); green = material('list břečťanu', vcol=True, rough=0.42, double=True, coat=0.15)
    bm = bmesh.new(); col = bm.loops.layers.color.new('Color')
    ax = Vector(anchor)
    for s in range(strands):
        t = (s + 0.5) / strands
        p = ax + (Vector(along) * (t - 0.5) if along else Vector((r.gauss(0, spread * 0.4), r.gauss(0, spread * 0.25), 0)))
        L = length * r.uniform(0.45, 1.0); n = max(8, int(L / 0.024)); pts = []
        d = Vector((r.gauss(0, 0.5), -abs(r.gauss(0.2, 0.3)), r.uniform(0.1, 0.5)))
        for k in range(n):
            pts.append(p.copy()); u = k / n
            d = (d * 0.8 + Vector((r.gauss(0, 0.16), r.gauss(0, 0.13), -1)) * 0.2 * (0.6 + u)).normalized() if k else d.normalized()
            p = p + d * 0.024
        tube(pts[:-1:3] + [pts[-1]] if (len(pts) - 1) % 3 else pts[::3], 0.0022, stem, seg=4, res=2, name='šlahoun')
        for k in range(1, n):
            if r.random() < 0.12: continue
            size = leaf * r.uniform(0.6, 1.2) * (1.05 - 0.45 * k / n)
            yaw, pitch = r.uniform(-1.9, 1.9) - HALF, r.uniform(0.35, 1.25)
            rot = Matrix.Rotation(yaw, 3, 'Z') @ Matrix.Rotation(pitch, 3, 'Y') @ Matrix.Rotation(r.gauss(0, 0.35), 3, 'X')
            shape = ((0, 0, 0), (0.18, 0.4, 0.05), (0.55, 0.46, 0.02), (1.0, 0, -0.16), (0.55, -0.46, 0.02), (0.18, -0.4, 0.05), (0.5, 0, -0.06))
            vs = [bm.verts.new(pts[k] + rot @ (Vector(q) * size) + rot @ Vector((0.012, 0, 0))) for q in shape]
            v = r.uniform(0.5, 1.0); c = (0.17 * v + 0.04 * r.random(), 0.3 * v, 0.07 * v, 1) if r.random() > 0.06 else (0.42 * v, 0.34 * v, 0.08, 1)
            for tri in ((0, 1, 6), (1, 2, 6), (2, 3, 6), (3, 4, 6), (4, 5, 6), (5, 0, 6)):
                f = bm.faces.new([vs[q] for q in tri])
                for q, loop in enumerate(f.loops): loop[col] = c if q != 2 else (c[0] * 1.35, c[1] * 1.3, c[2] * 1.3, 1)
    o = from_bmesh(bm, 'břečťan', green, 'byt', 'vc', 180); boxuv(o, 1)
    return o


def plants(M):
    y = NORTH - 0.2
    ivy(M, (WIN[0] - 0.02, y, 2.72), 20, 1.6, 0.34, 4); ivy(M, (WIN[0] + 0.3, y, 2.92), 16, 0.8, 0.5, 9); ivy(M, (WIN[1] + 0.05, y, 2.85), 24, 1.9, 0.36, 21); ivy(M, (WIN[1] - 0.35, y, 2.95), 14, 0.7, 0.5, 5)
    ivy(M, (0.98, NORTH - 0.42, 1.72), 16, 0.95, 0.26, 33); ivy(M, (V['regal']['x'] - 0.42, V['regal']['y'] + 0.05, 0.62), 8, 0.5, 0.2, 17, leaf=0.045)
    # Popředí: velká květina vedle gauče a převislá na stolku u postele.
    place('wooden_stool_01', (1.7, 0.3, 0), rot=0.3, scale=0.95); pot(M, (1.7, 0.3, 0.44), 'anthurium_botany_01', '05_e', 0.72, 1.0, 0.8)
    place('painted_wooden_nightstand', (0.72, 0.62, 0), rot=0.1, scale=(0.95, 0.95, 0.95), tint='#6f5a42'); pot(M, (0.66, 0.66, 0.585), 'calathea_orbifolia_01', '01_c', 0.6, 1.0, 0.8); ivy(M, (0.8, 0.52, 0.86), 16, 0.6, 0.3, 40, leaf=0.06)


def fairy(M):
    """Světýlka natažená podél pozednice nad postelí a po trámech."""
    wire = material('drát světýlek', color='#1d2a1e', rough=0.6); bulb = material('světýlka', color='#3a2410', emit='#ffc06a', power=30)
    path = [(0.2, 0.6, 1.66)] + [(0.2 + 0.05 * (k % 2), 0.95 + k * 0.42, 1.7 if k % 2 else 1.56) for k in range(7)] + [(0.34, 3.9, 1.84), (0.72, 4.3, 2.3), (0.95, NORTH - 0.22, 2.46)]
    full = []
    for a, b in zip(path, path[1:]):
        for t in (0, 0.5): full.append(tuple(Vector(a).lerp(Vector(b), t) - Vector((0, 0, 0.05 if t else 0))))
    full.append(path[-1]); tube(full, 0.0022, wire, seg=4, res=5, name='drát světýlek')
    segs = list(zip(full, full[1:])); total = sum((Vector(b) - Vector(a)).length for a, b in segs); n = 24
    for k in range(n):
        t = (k + 0.5) / n * total
        for a, b in segs:
            L = (Vector(b) - Vector(a)).length
            if t <= L: break
            t -= L
        p = Vector(a).lerp(Vector(b), t / L) - Vector((0, 0, 0.03))
        o = lathe([(0, -0.016), (0.011, -0.01), (0.0135, 0.002), (0.008, 0.016), (0.006, 0.026)], p, bulb, seg=12, name='žárovička', bake='none'); o['role'] = 'svítí'


def build(M):
    F = fabric()
    for step in (bed, workstation, living, kitchen, rack, moving): step(M, F); print(' ', step.__name__, flush=True)
    plants(M); fairy(M)
    return F
