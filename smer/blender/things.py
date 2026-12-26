"""Vybavení bytu. Každá věc má své místo a důvod: málo peněz, velké plány, špatný spánek."""
from lib import *
from room import WEST, NORTH, BAY, WIN, PART_Y, DOOR, DESK

HALF = math.pi / 2


def fabric():
    return dict(
        duvet=material('peřina', tex='cotton_jersey', tint='#c4581c', sheen=0.35),
        sheet=material('prostěradlo', tex='cotton_jersey', tint='#d9d2c4'),
        pillow=material('povlak', tex='cotton_jersey', tint='#cfc3ae'),
        couch=material('gauč', tex='poly_wool_herringbone', tint='#8f9a80', normal=1.4, sheen=0.3),
        plaid=material('deka', tex='wool_boucle', tint='#e6d2b4', sheen=0.4),
        mustard=material('polštář hořčice', tex='knitted_fleece', tint='#ffbf4a', sheen=0.4),
        rust=material('polštář rez', tex='cotton_jersey', tint='#8e3b26', sheen=0.3),
        canvas=material('batoh', tex='denim_fabric', tint='#5c6a58'),
        leather=material('kůže', tex='brown_leather', tint='#b98a62'),
    )


def bed(M, F):
    cx, cy = 1.5, 4.08
    frame = material('rám postele', tex='wood_table_worn', tint='#d8a878')
    for y in (cy - 0.47, cy + 0.47): box((2.0, 0.035, 0.16), (cx, y, 0.24), frame, bevel=0.006, uv=1.3, name='bočnice', bake='lm')
    for x, h in ((cx - 1.0, 0.86), (cx + 1.0, 0.42)):
        box((0.04, 0.98, h - 0.12), (x, cy, 0.12 + (h - 0.12) / 2), frame, bevel=0.008, uv=1.3, uvrot=True, name='čelo postele', bake='lm')
        for y in (cy - 0.46, cy + 0.46): box((0.06, 0.06, h + 0.02), (x, y, h / 2 + 0.01), frame, bevel=0.01, uv=1.3, name='noha postele')
    mattress = cushion((1.92, 0.9, 0.24), (cx, cy, 0.4), F['sheet'], puff=0.35, name='matrace', seed=3); mattress.data.transform(Matrix.Identity(4))
    p1 = cushion((0.46, 0.7, 0.2), (cx - 0.7, cy + 0.02, 0.6), F['pillow'], rot=0.1, name='polštář', seed=8, sag=0.045, euler=(0.02, -0.16, 0.1))
    p2 = cushion((0.4, 0.56, 0.16), (cx - 0.5, cy - 0.12, 0.68), F['mustard'], name='polštář', seed=12, euler=(0.15, -0.35, 0.5))
    # Peřina odhrnutá ke straně, jak z ní někdo vylezl.
    bm = bmesh.new()
    nx, ny = 84, 78
    lx, ly = 1.62, 1.5
    vs = [[None] * (ny + 1) for _ in range(nx + 1)]
    for i in range(nx + 1):
        for j in range(ny + 1):
            u, v = i / nx, j / ny
            x, y = (u - 0.5) * lx, (v - 0.5) * ly
            fold = max(0, (0.24 - u) / 0.24) * max(0, 1 - v * 0.6)
            z = 0.06 * math.sin(x * 9 + 2 * y) * math.sin(y * 6 + 1) + 0.035 * noise.noise(Vector((x * 5, y * 5, 2))) + fold * 0.4
            vs[i][j] = bm.verts.new((x + fold * 0.5, y, z))
    for i in range(nx):
        for j in range(ny): bm.faces.new((vs[i][j], vs[i + 1][j], vs[i + 1][j + 1], vs[i][j + 1]))
    d = from_bmesh(bm, 'peřina', F['duvet'], 'byt', 'vc', 180)
    boxuv(d, 0.42)
    d.location = (cx + 0.3, cy - 0.2, 0.82); d.rotation_euler = (0, 0, 0.16)
    bpy.context.view_layer.update()
    ground = box((4, 3, 0.02), (cx, cy - 0.6, -0.012), M['dark'], bevel=0, name='dočasná zem')
    cloth_drop(d, [mattress, p1, p2, ground], frames=75, thickness=0.03, stiffness=5, mass=0.5)
    bpy.data.objects.remove(ground)
    # Noční stolek a lampička, která svítí na trámy.
    n = place('painted_wooden_nightstand', (0.27, 4.2, 0), scale=(0.82, 0.82, 0.84), tint='#c9b79a')
    shade_mat = material('stínítko', tex='cotton_jersey', tint='#ffcf8a', emit='#ffa34d', power=3.2, double=True)
    base = (0.24, 4.26, 0.52)
    lathe([(0, 0), (0.06, 0), (0.062, 0.012), (0.03, 0.03), (0.045, 0.09), (0.05, 0.13), (0.03, 0.18), (0.01, 0.2), (0.008, 0.26)], base, material('keramika', color='#2f5a57', rough=0.2, coat=0.6), name='lampička')
    lathe([(0.062, 0.4), (0.105, 0.235), (0.103, 0.235), (0.06, 0.4)], base, shade_mat, name='stínítko', bake='none')['role'] = 'svítí'
    place('alarm_clock_01', (0.36, 4.06, 0.52), rot=0.5, scale=0.75)
    place('digital_wrist_watch', (0.17, 4.05, 0.524), rot=1.1, scale=0.9)
    glass(M, (0.4, 4.27, 0.52), water=True)
    for i, (dx, r) in enumerate(((0, 0.3), (0.02, -0.2), (-0.01, 0.1))): book((0.62 + dx, 3.52, 0.018 + i * 0.036), (0.15, 0.21, 0.034), r, i * 7 + 2, flat=True)
    # Ponožka a tričko na zemi.
    shirt = crumple(cushion((0.42, 0.34, 0.07), (2.25, 3.38, 0.035), F['rust'], rot=0.7, puff=0.8, name='tričko', seed=31), 0.035, 7, 5)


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


def workstation(M, F):
    cx, cy = DESK
    top = 0.745
    wood = material('stůl', tex='oak_wood_planks', tint='#c79a6a', coat=0.15)
    pine = material('hranoly', tex='wood_table_worn', tint='#e0b07c')
    for i in range(4): box((1.78, 0.176, 0.034), (cx + rnd.gauss(0, 0.004), cy - 0.27 + i * 0.18, top - 0.017), wood, bevel=0.004, uv=1.5, name='deska stolu', bake='lm')
    for sx in (-1, 1):
        for sy in (-0.3, 0.3): box((0.05, 0.07, top - 0.034), (cx + sx * 0.8, cy + sy, (top - 0.034) / 2), pine, bevel=0.005, uv=1.1, name='noha stolu', bake='lm')
        box((0.045, 0.56, 0.07), (cx + sx * 0.8, cy, 0.16), pine, bevel=0.005, uv=1.1, name='příčka stolu')
        box((0.05, 0.6, 0.07), (cx + sx * 0.8, cy, top - 0.07), pine, bevel=0.005, uv=1.1, name='příčka stolu')
    box((1.6, 0.03, 0.08), (cx, cy + 0.3, 0.5), pine, bevel=0.005, uv=1.1, uvrot=True, name='příčka stolu')
    mat = box((0.86, 0.36, 0.004), (cx - 0.02, cy - 0.14, top + 0.002), material('podložka', tex='cotton_jersey', tint='#2d3a40'), bevel=0.0015, uv=0.3, name='podložka')
    # Monitor.
    mx, my, mz = cx - 0.04, cy + 0.16, top
    cyl(0.1, 0.012, (mx, my + 0.03, mz + 0.006), M['black'], name='noha monitoru'); box((0.045, 0.02, 0.2), (mx, my + 0.05, mz + 0.1), M['black'], name='sloupek monitoru')
    tilt = (-0.07, 0, 0.0)
    box((0.61, 0.032, 0.365), (mx, my + 0.022, mz + 0.3), M['black'], bevel=0.007, name='monitor', euler=tilt)
    s = screen((0.585, 0.329), (mx, my + 0.0032, mz + 0.3035), tilt, 'monitor.png', 'obrazovka', 5.2)
    box((0.02, 0.004, 0.003), (mx + 0.26, my - 0.001, mz + 0.128), material('kontrolka', color='#0c2018', emit='#57ffc0', power=8), bevel=0, name='kontrolka', euler=tilt)
    for k, (i, dx, dz, r) in enumerate(((0, -0.275, 0.13, 0.05), (4, 0.24, 0.125, -0.08), (7, 0.3, 0.33, 0.06))): label(i, (0.062, 0.062), (mx + dx, my - 0.004 + 0.001 * k, mz + dz), (HALF - 0.07, 0, r), curl=0.012)
    # Starší notebook.
    lap = place('classic_laptop', (cx + 0.52, cy + 0.08, top), rot=-0.42, scale=0.58, drop=())
    lcd = bpy.data.objects.new('kloub', None); collect('byt').objects.link(lcd); lcd.location = lap.location; lcd.rotation_euler = lap.rotation_euler; lcd.scale = lap.scale
    keyboard(M, (cx - 0.08, cy - 0.17, top + 0.004))
    mouse = lathe([(0, 0), (0.03, 0), (0.0335, 0.008), (0.031, 0.022), (0.02, 0.032), (0, 0.036)], (cx + 0.26, cy - 0.16, top + 0.004), M['black'], seg=28, name='myš'); mouse.scale = (0.95, 1.75, 1); mouse.rotation_euler = (0, 0, 0.1)
    cable((cx + 0.26, cy - 0.105, top + 0.018), (cx + 0.12, cy + 0.36, top + 0.01), M['black'], sag=0, r=0.0022, floor=top + 0.006, wobble=0.03)
    cable((cx - 0.2, cy - 0.1, top + 0.012), (cx - 0.12, cy + 0.36, top + 0.01), M['black'], sag=0, r=0.0026, floor=top + 0.006, wobble=0.03)
    headphones(M, (cx - 0.62, cy - 0.12, top + 0.018), 0.5)
    lamp = place('desk_lamp_arm_01', (cx - 0.78, cy + 0.24, top + 0.0), rot=-0.75, scale=0.82)
    mug((cx + 0.36, cy + 0.02 - 0.24, top), '#e2ddd0', rot=-0.6)
    mug((cx - 0.55, cy + 0.17, top), '#2c5f73', rot=2.2, coffee=False)
    notebook = quad((0.3, 0.212), (cx - 0.52, cy - 0.17 - 0.09, top + 0.012), 0.22, 'sesit.png', 'sešit'); box((0.3, 0.212, 0.01), (cx - 0.52, cy - 0.26, top + 0.0055), material('papír', color='#d8cdb4', rough=0.95), rot=0.22, bevel=0.002, name='sešit')
    cyl(0.0042, 0.14, (cx - 0.47, cy - 0.27, top + 0.0175), material('tužka', color='#d9a21b', rough=0.4), euler=(HALF, 0, 0.9), seg=8, bevel=0, name='tužka')
    # Disky, rozbočovač a flešky.
    box((0.078, 0.115, 0.016), (cx + 0.72, cy - 0.2, top + 0.008), material('disk', color='#1b2a3b', rough=0.35), rot=0.3, bevel=0.004, name='disk')
    box((0.076, 0.11, 0.013), (cx + 0.725, cy - 0.195, top + 0.0225), material('disk 2', color='#8a2f25', rough=0.4), rot=0.12, bevel=0.004, name='disk')
    box((0.095, 0.03, 0.014), (cx + 0.16, cy + 0.17, top + 0.007), M['black'], rot=0.1, bevel=0.003, name='rozbočovač')
    for k in range(3): box((0.012, 0.038, 0.007), (cx + 0.13 + k * 0.026, cy + 0.135, top + 0.009), material(f'fleška {k}', color=('#c7452f', '#e8e4da', '#2c8f6d')[k], rough=0.4), rot=0.1, bevel=0.0015, name='fleška')
    for a, b in (((cx + 0.7, cy - 0.14, top + 0.01), (cx + 0.2, cy + 0.19, top + 0.01)), ((cx + 0.6, cy + 0.2, top + 0.02), (cx + 0.8, cy + 0.36, top + 0.01))): cable(a, b, M['black'], sag=0, r=0.0022, floor=top + 0.005, wobble=0.04)
    # Router na parapetu.
    rx, ry, rz = cx + 0.62, NORTH - 0.05, WIN[2]
    box((0.2, 0.12, 0.028), (rx, ry, rz + 0.018), material('router', color='#d9d6cd', rough=0.5), rot=-0.12, bevel=0.007, name='router')
    for dx in (-0.085, 0.085): cyl(0.005, 0.15, (rx + dx, ry + 0.05, rz + 0.1), M['black'], euler=(-0.12, dx * 2.4, 0), seg=12, name='anténa')
    for k in range(5): box((0.007, 0.002, 0.004), (rx - 0.05 + k * 0.022, ry - 0.061 + k * 0.0027 - 0.006, rz + 0.02), material('ledka' if k != 3 else 'ledka 2', color='#06120c', emit='#4dffb0' if k != 3 else '#ffb040', power=30), rot=-0.12, bevel=0, name='ledka')
    cable((rx + 0.02, ry + 0.06, rz + 0.012), (cx + 0.86, cy + 0.34, 0.3), material('síťový kabel', color='#d9b13a', rough=0.5), sag=0.03, r=0.0028, wobble=0.03)
    # Prodlužka a kabely pod stolem.
    box((0.3, 0.055, 0.04), (cx + 0.18, cy + 0.2, 0.022), material('prodlužka', color='#d4cfc2', rough=0.5), rot=0.2, bevel=0.008, name='prodlužka')
    for k in range(9):
        cable((cx - 0.6 + k * 0.16, cy + 0.36, top - 0.05), (cx + 0.06 + (k % 5) * 0.055, cy + 0.2, 0.045), [M['black'], M['black'], material('síťový kabel', color='#d9b13a'), material('bílý kabel', color='#c9c6bd', rough=0.5)][k % 4], sag=rnd.uniform(0.1, 0.24), r=rnd.uniform(0.0024, 0.0042), wobble=0.09)
    cable((cx + 0.32, cy + 0.2, 0.03), (BAY[1] - 0.05, NORTH - 0.06, 0.28), M['black'], sag=0.2, r=0.004, wobble=0.12)
    # Starý počítač bez bočnice.
    tower(M, (cx + 0.6, cy + 0.05, 0))
    # Květináče na parapetu.
    place('potted_plant_04', (cx - 0.72, NORTH - 0.06, WIN[2]), rot=0.7, scale=0.95)
    place('potted_plant_04', (cx - 1.02, NORTH - 0.05, WIN[2]), rot=2.7, scale=0.8, tint='#9c7a45')
    for i, x, z, r in ((1, cx + 0.93, 1.35, 0.06), (5, cx + 0.945, 1.24, -0.09), (3, cx + 0.93, 1.46, -0.03)): label(i, (0.076, 0.076), (x + 0.055, NORTH - 0.006, z + 0.1), (HALF, 0, r), curl=0.014)
    chair(M, (cx + 0.02, cy - 0.68), 0.34)
    backpack(M, F, (cx - 1.02, cy - 0.34, 0))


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


def keyboard(M, at):
    x0, y0, z0 = at
    grp = bpy.data.objects.new('klávesnice', None); collect('byt').objects.link(grp); grp.location = at; grp.rotation_euler = (0.05, 0, 0.02)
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
    fab = material('potah židle', tex='poly_wool_herringbone', tint='#3c4348'); P = []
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


def living(M, F):
    # Prošlapaný koberec.
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    lx, ly, nx, ny = 2.75, 1.83, 90, 60
    g = [[bm.verts.new(((i / nx - 0.5) * lx + 0.01 * math.sin(j * 0.4), (j / ny - 0.5) * ly + 0.012 * math.sin(i * 0.23), 0.012 + 0.005 * noise.noise(Vector((i * 0.11, j * 0.11, 4))) + (0.03 * max(0, (i - 80) / 10) ** 2 * max(0, (12 - j) / 12)))) for j in range(ny + 1)] for i in range(nx + 1)]
    for i in range(nx):
        for j in range(ny):
            f = bm.faces.new((g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]))
            for loop, (a, b) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))): loop[uvl].uv = (a / nx, b / ny)
    rug = from_bmesh(bm, 'koberec', material('koberec', img='rug.png', rough=0.98, sheen=0.3), 'byt', 'lm', 180); rug['plan'] = 'xy'
    rug.location = (3.0, 0.42, 0); rug.rotation_euler = (0, 0, 0.09)
    fringe = material('třásně', color='#b8a37e', rough=1)
    for sx in (-1, 1):
        for k in range(86):
            y = (k / 85 - 0.5) * ly
            t = tube([(sx * lx / 2, y, 0.012), (sx * (lx / 2 + 0.03), y + rnd.gauss(0, 0.004), 0.008), (sx * (lx / 2 + 0.055), y + rnd.gauss(0, 0.009), 0.004)], 0.0024, fringe, seg=4, res=2, name='třáseň'); t.parent = rug
    couch(M, F, (2.7, 1.72), 0.05)
    # Konferenční stolek s krabicí od pizzy.
    tx, ty, th = 2.9, 0.42, 0.39
    place('modern_coffee_table_01', (tx, ty, 0.012), rot=HALF + 0.09, tint='#d9b48c')
    th += 0.012
    pizza_box(M, (tx - 0.2, ty + 0.02, th), 0.25, open_=True)
    mug((tx + 0.24, ty - 0.13, th), '#b8472e', rot=0.8); mug((tx + 0.33, ty + 0.16, th), '#d8d2c2', rot=2.6, coffee=False)
    plate(M, (tx + 0.12, ty + 0.1, th)); place('gamepad', (tx + 0.46, ty - 0.04, th), rot=0.6, scale=0.42)
    place('portable_cassette_player', (tx - 0.5, ty - 0.16, th + 0.015), rot=0.4, scale=0.9)
    for i, r in enumerate((0.2, -0.1)): book((tx + 0.42, ty + 0.17, th + 0.002 + i * 0.03), (0.15, 0.21, 0.028), r, 11 + i * 9, flat=True)
    # Gramofon na bedně a desky.
    gx, gy = 4.55, 1.5
    place('wooden_crate_01', (gx, gy, 0), rot=0.12, scale=(0.78, 1.0, 1.1), drop=('lid',)); box((0.68, 0.44, 0.022), (gx, gy, 0.352), material('prkno', tex='oak_wood_planks', tint='#a8794e'), rot=0.12, bevel=0.004, uv=1.2, name='prkno', bake='lm')
    record_player(M, (gx, gy, 0.363), 0.12)
    crate = place('plastic_crate_02', (gx + 0.62, gy + 0.22, 0), rot=-0.25, scale=0.95, tint='#c9b8a0')
    for k in range(17):
        x = -0.19 + k * 0.022
        lp = box((0.0042, 0.31, 0.31), (0, 0, 0), material('hřbet desky', color='#1c1b1d', rough=0.6), bevel=0, name='deska')
        im = label(8 + k % 8, (0.31, 0.31), (0, 0, 0), (HALF, 0, HALF), name='obal desky')
        for o in (lp, im):
            o.location = Matrix.Translation((gx + 0.62, gy + 0.22, 0.2)) @ Matrix.Rotation(-0.25, 4, 'Z') @ Vector((x + (0.0026 if o is im else 0), 0, 0)); o.rotation_euler = (0, 0.1 + 0.012 * k, -0.25) if o is lp else (Matrix.Rotation(-0.25, 4, 'Z') @ Matrix.Rotation(0.1 + 0.012 * k, 4, 'Y') @ Matrix.Rotation(HALF, 4, 'Z') @ Matrix.Rotation(HALF, 4, 'X')).to_euler()
    for i, (dx, dy, r) in enumerate(((0.35, -0.38, 0.5), (0.6, -0.5, -0.3))): label(10 + i * 3, (0.31, 0.31), (gx + dx, gy + dy, 0.006 + i * 0.004), (0, 0, r), name='obal desky')
    # Zem: konzole, sešit, ponožky, prach v rohu.
    place('gaming_console', (3.95, 0.72, 0.0), rot=0.5, scale=0.85); cable((3.95, 0.66, 0.02), (3.35, 0.5, 0.42), M['black'], sag=0.16, r=0.003, wobble=0.08)
    crumple(cushion((0.2, 0.1, 0.045), (1.35, 1.0, 0.03), material('ponožka', tex='knitted_fleece', tint='#d8d2c6'), rot=0.5, name='ponožka', seed=3), 0.012, 12)
    crumple(cushion((0.2, 0.09, 0.04), (1.18, 1.22, 0.024), material('ponožka', tex='knitted_fleece', tint='#d8d2c6'), rot=1.9, name='ponožka', seed=6), 0.012, 12)


def couch(M, F, at, rot):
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
    crumple(d, 0.03, 5, 2); d.location = (at[0] + 0.72, at[1] + 0.12, 1.12); d.rotation_euler = (0.0, 0.0, rot + 0.35)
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


def kitchen(M, F):
    front = material('kuchyň dvířka', tex='painted_plaster_wall', tint='#7e9386', normal=0.25, rough=0.5); side = material('kuchyň korpus', color='#cfc6b2', rough=0.55)
    top_ = material('kuchyň deska', tex='wood_table_worn', tint='#d9a878'); depth = 0.56
    y0, y1 = 0.28, 1.52
    box((depth - 0.03, y1 - y0, 0.72), (depth / 2 - 0.015, (y0 + y1) / 2, 0.46), side, bevel=0.003, name='skříňka', bake='lm'); box((depth - 0.08, y1 - y0, 0.1), (depth / 2 - 0.04, (y0 + y1) / 2, 0.05), M['black'], bevel=0.002, name='sokl')
    box((depth + 0.04, y1 - y0 + 0.02, 0.036), ((depth + 0.04) / 2, (y0 + y1) / 2, 0.84), top_, bevel=0.005, uv=1.2, uvrot=True, name='pracovní deska', bake='lm')
    n = 3
    for k in range(n):
        w = (y1 - y0) / n
        yc = y0 + w * (k + 0.5)
        ajar = 0.0
        d = box((0.018, w - 0.008, 0.52 if k else 0.7), (depth - 0.018 + ajar, yc, 0.37 if k else 0.46), front, bevel=0.003, uv=1.2, name='dvířka', bake='lm')
        if k: box((0.018, w - 0.008, 0.16), (depth - 0.018, yc, 0.725), front, bevel=0.003, uv=1.2, name='šuplík', bake='lm'); tube([(depth - 0.008, yc - 0.05, 0.74), (depth + 0.018, yc - 0.045, 0.74), (depth + 0.018, yc + 0.045, 0.74), (depth - 0.008, yc + 0.05, 0.74)], 0.0045, M['brass'], name='úchytka', smooth=False)
        tube([(depth - 0.008, yc + w / 2 - 0.05, 0.6), (depth + 0.018, yc + w / 2 - 0.05, 0.59), (depth + 0.018, yc + w / 2 - 0.05, 0.51), (depth - 0.008, yc + w / 2 - 0.05, 0.5)], 0.0045, M['brass'], name='úchytka', smooth=False)
    # Obklad po jednotlivých kachlích, dvě chybí.
    glaze = [material(f'kachle {i}', color=c, rough=0.16, coat=0.4) for i, c in enumerate(('#d8cfba', '#cdc4ae', '#e0d8c6', '#c3bda8'))]
    for i in range(22):
        for j in range(4):
            if (i, j) in ((4, 3), (13, 0)): continue
            box((0.008, 0.094, 0.094), (0.006, y0 + 0.05 + i * 0.0975, 0.91 + j * 0.0975), glaze[(i * 7 + j * 3 + (i * j) % 5) % 4], bevel=0.0025, seg=1, name='kachle')
    # Dřez, baterie, nádobí.
    sy = y0 + 0.36
    steel = material('nerez', color='#a9adb0', rough=0.3, metal=1)
    bowl = lathe([(0.0, -0.14), (0.15, -0.14), (0.175, -0.12), (0.185, 0.0), (0.2, 0.003), (0.2, 0.006), (0.18, 0.004), (0.17, -0.115), (0.145, -0.133), (0, -0.133)], (0.3, sy, 0.862), steel, name='dřez', seg=48); bowl['role'] = 'kov'
    cyl(0.186, 0.004, (0.3, sy, 0.8595), M['dark'], bevel=0, name='díra dřezu')
    tube([(0.09, sy, 0.86), (0.09, sy, 1.08), (0.13, sy, 1.15), (0.22, sy, 1.15), (0.25, sy, 1.1)], 0.011, M['chrome'], name='baterie'); cyl(0.02, 0.05, (0.09, sy, 0.885), M['chrome'], name='baterie'); tube([(0.09, sy + 0.02, 0.9), (0.1, sy + 0.07, 0.915)], 0.006, M['chrome'], name='páčka')
    for k in range(4): lathe([(0, 0.0), (0.05, 0.0), (0.098, 0.014), (0.1, 0.017), (0.06, 0.006), (0, 0.005)], (0.3 + rnd.gauss(0, 0.012), sy + rnd.gauss(0, 0.014), 0.8 + k * 0.012), material('talíř', color='#d9d5c9', rough=0.25, coat=0.4), name='talíř', euler=(rnd.gauss(0, 0.05), rnd.gauss(0, 0.06), 0))
    mug((0.3, sy + 0.06, 0.845), '#3c6e71', tilt=(0.9, 0.3, 0.5), coffee=False)
    place('multi_cleaner_bottle', (0.1, sy + 0.24, 0.858), rot=1.2, scale=0.95); box((0.07, 0.1, 0.028), (0.13, sy - 0.2, 0.872), material('houba', color='#d9b02c', rough=1), rot=0.4, bevel=0.006, name='houba')
    place('wooden_cutting_board', (0.32, y0 + 0.92, 0.858), rot=0.3, scale=0.9); place('food_apple_01', (0.28, y0 + 0.95, 0.89), scale=0.85); place('long_life_food', (0.13, y0 + 0.98, 0.858), rot=HALF, scale=0.75, keep=('milk', 'tomatoes'))
    # Sporák s hrncem.
    place('electric_stove', (0.31, 1.81, 0), rot=HALF, tint='#d9d2c0'); place('pot_enamel_01', (0.25, 1.72, 0.865), rot=0.6, scale=0.95); place('brass_pan_01', (0.36, 1.98, 0.866), rot=2.2, scale=0.6)
    # Police s hrnky a teplým světlem pod ní.
    sh = 1.46
    box((0.22, 1.72, 0.028), (0.12, 1.1, sh), top_, bevel=0.004, uv=1.2, uvrot=True, name='police', bake='lm')
    for y in (0.4, 1.8): tube([(0.01, y, sh - 0.12), (0.01, y, sh - 0.016), (0.2, y, sh - 0.016)], 0.006, M['black'], name='konzola', smooth=False)
    box((0.02, 1.1, 0.012), (0.17, 1.1, sh - 0.022), material('světlo linky', color='#201208', emit='#ffb45e', power=14), bevel=0, name='světlo linky', bake='none')['role'] = 'svítí'
    for k, (y, c) in enumerate(((0.42, '#a8452c'), (0.53, '#d8d2c2'), (0.65, '#2f5a57'), (0.76, '#d9a53a'))): mug((0.12 + rnd.gauss(0, 0.01), y, sh + 0.014), c, rot=k * 1.3 + 0.4, coffee=False)
    jar = material('sklenice zavařovací', color='#dfe8e4', rough=0.06, trans=0.9, ior=1.2)
    for k, (y, c) in enumerate(((0.98, '#3a2213'), (1.1, '#d8c79a'), (1.22, '#a85f2c'))):
        lathe([(0, 0), (0.042, 0), (0.045, 0.006), (0.045, 0.1), (0.034, 0.12), (0.034, 0.13)], (0.12, y, sh + 0.014), jar, name='dóza', bake='none'); cyl(0.041, 0.07 + 0.012 * k, (0.12, y, sh + 0.055), material('obsah ' + str(k), color=c, rough=0.95), name='obsah'); cyl(0.037, 0.018, (0.12, y, sh + 0.152), M['door'], name='víčko')
    place('potted_plant_04', (0.12, 1.42, sh + 0.014), rot=1.4, scale=0.85); place('wine_bottles_01', (0.13, 1.62, sh + 0.014), rot=HALF, scale=0.85, keep=('burgundy',), center=True); place('jug_01', (0.13, 1.78, sh + 0.014), rot=2.3, scale=0.85)
    fridge(M, (0.33, 2.52, 0)); place('trashbag', (0.45, 3.12, 0), rot=0.6, scale=0.8)
    place('wine_bottles_01', (0.2, 3.35, 0), rot=1.0, scale=1, keep=('alsace', 'champagne'))


def fridge(M, at):
    x, y, _ = at
    body = material('lednice', color='#cfc7af', rough=0.3, coat=0.5)
    o = box((0.56, 0.58, 1.42), (x, y, 0.76), body, bevel=0.06, seg=6, name='lednice', bake='lm'); shade(o, 60)
    d1 = box((0.06, 0.575, 1.0), (x + 0.3, y, 0.56), body, bevel=0.028, seg=5, name='dveře lednice', bake='lm'); d2 = box((0.06, 0.575, 0.36), (x + 0.3, y, 1.255), body, bevel=0.028, seg=5, name='dveře lednice', bake='lm')
    for d in (d1, d2): shade(d, 60)
    for z, h in ((0.9, 0.2), (1.2, 0.13)): tube([(x + 0.325, y - 0.235, z - h / 2), (x + 0.37, y - 0.235, z - h / 2 + 0.02), (x + 0.37, y - 0.235, z + h / 2 - 0.02), (x + 0.325, y - 0.235, z + h / 2)], 0.009, M['chrome'], name='madlo lednice', smooth=False)
    box((0.004, 0.12, 0.022), (x + 0.332, y + 0.16, 1.37), M['chrome'], bevel=0.001, name='znak lednice')
    face = x + 0.3325
    for i, dy, z, s, r in ((6, 0.12, 0.86, 0.13, 0.05), (21, -0.03, 0.72, 0.15, -0.06), (22, 0.14, 0.62, 0.15, 0.04), (20, -0.06, 0.93, 0.15, -0.03), (16, 0.14, 1.24, 0.09, 0.08), (18, 0.03, 1.3, 0.09, -0.05), (2, -0.02, 1.17, 0.08, 0.1), (19, 0.17, 0.44, 0.09, -0.1), (23, -0.1, 0.5, 0.1, 0.02)):
        label(i, (s, s), (face + rnd.random() * 0.002, y + dy, z), (Matrix.Rotation(HALF, 4, 'Z') @ Matrix.Rotation(HALF, 4, 'X') @ Matrix.Rotation(r, 4, 'Z')).to_euler(), curl=0.012, name='vzkaz')
        cyl(0.011, 0.008, (face + 0.006, y + dy + rnd.gauss(0, 0.01), z + s * 0.4), material('magnet ' + str(i % 4), color=('#c23b2b', '#2d6fa3', '#e0b02e', '#2f8a63')[i % 4], rough=0.35), euler=(0, HALF, 0), seg=16, name='magnet')
    cable((x - 0.26, y + 0.25, 1.5), (0.03, y + 0.4, 0.3), M['black'], sag=0.05, r=0.004, wobble=0.02)


def shelf(M, F):
    """Knihovna z prken, plná knih o programování, trochu nakřivo."""
    wood = material('knihovna', tex='wood_table_worn', tint='#b9834f')
    x0, w, d, h = 7.02, 1.32, 0.29, 1.95
    y = PART_Y - 0.03 - d / 2
    for x in (x0, x0 + w): box((0.024, d, h), (x, y, h / 2), wood, bevel=0.003, uv=1.2, name='bok knihovny', bake='lm')
    box((w, 0.008, h - 0.08), (x0 + w / 2, y + d / 2 - 0.004, h / 2), wood, bevel=0, uv=1.2, name='záda knihovny', bake='lm')
    levels = [0.07, 0.44, 0.79, 1.13, 1.47, h - 0.012]
    for z in levels: box((w - 0.02, d - 0.01, 0.022), (x0 + w / 2, y, z), wood, bevel=0.003, uv=1.2, uvrot=True, name='police knihovny', bake='lm')
    spine = 0
    def row(a, b, z, room):
        nonlocal spine
        x = a
        while x < b:
            t = rnd.uniform(0.018, 0.048); hh = min(room, rnd.uniform(0.185, 0.27))
            if x + t > b: break
            lean = 0
            if rnd.random() < 0.09 and x + t + 0.05 < b: lean = -0.2; 
            o = book((x + (0.05 if lean else 0), y - d / 2 + rnd.uniform(0.012, 0.045), z + 0.012), (t, rnd.uniform(0.14, 0.2), hh), rnd.gauss(0, 0.012), spine * 7 + 3, lean=lean); spine += 1
            x += t + (0.055 if lean else rnd.uniform(0.0005, 0.003))
    row(x0 + 0.03, x0 + 0.86, levels[4], 0.33); row(x0 + 0.03, x0 + 1.0, levels[3], 0.3); row(x0 + 0.36, x0 + w - 0.04, levels[2], 0.3); row(x0 + 0.03, x0 + 0.72, levels[1], 0.3)
    for k in range(4): book((x0 + 1.02 + rnd.gauss(0, 0.01), y - 0.02, levels[4] + 0.013 + k * 0.035), (0.15, 0.22, 0.034), rnd.gauss(0, 0.2), k * 5 + 1, flat=True)
    place('Television_01', (x0 + 1.02, y + 0.02, levels[1] + 0.012), scale=0.6, rot=-0.1); place('cassette_player', (x0 + 0.12, y - 0.04, levels[2] + 0.12), scale=0.95, euler=(HALF + 0.25, 0, 0.2)); place('gaming_console', (x0 + 0.24, y - 0.02, levels[2] + 0.012), rot=0.2, scale=0.5)
    place('standing_picture_frame_01', (x0 + 1.17, y - 0.03, levels[3] + 0.012), rot=-HALF - 0.25, scale=0.85); place('vintage_suitcase', (x0 + 0.36, y, levels[0] + 0.012), scale=0.56, keep=('suitcase_01',), center=True)
    place('plastic_crate_01', (x0 + 0.95, y - 0.0, levels[0] + 0.012), rot=HALF, scale=0.95, tint='#8fb0a4')
    for k in range(9): cable((x0 + 0.82 + rnd.random() * 0.25, y - 0.08 + rnd.random() * 0.1, 0.26), (x0 + 0.85 + rnd.random() * 0.2, y - 0.1 + rnd.random() * 0.14, 0.3), M['black'] if k % 3 else material('síťový kabel', color='#d9b13a'), sag=-0.04, r=0.004, wobble=0.05)
    # Plakáty.
    poster(40, (8.86, PART_Y - 0.012, 1.55), 0); poster(42, (0.012, 3.24, 1.72), HALF); poster(40, (0.012, -0.55, 1.6), HALF)


def poster(i, at, rot):
    label(i, (0.5, 0.75), at, (Matrix.Rotation(rot, 4, 'Z') @ Matrix.Rotation(HALF, 4, 'X')).to_euler(), w=2, h=3, name='plakát')
    tape = material('páska', color='#cfc7a8', rough=0.5, alpha=0.75, double=True)
    c, s = math.cos(rot), math.sin(rot)
    for dx, dz, r in ((-0.24, 0.365, 0.7), (0.24, 0.365, -0.7), (-0.24, -0.365, -0.6), (0.24, -0.365, 0.8)): box((0.07, 0.0006, 0.022), (at[0] + dx * c + s * 0.002, at[1] + dx * s - c * 0.002, at[2] + dz), tape, bevel=0, name='páska', euler=(0, r, rot))


def pot(M, at, model, part, scale, size=1.0, rot=0.0, tint=None):
    place('planter_pot_clay', at, scale=size, rot=rot)
    cyl(0.1 * size, 0.01, (at[0], at[1] + 0.0, at[2] + 0.185 * size), material('hlína', tex='dirty_carpet', tint='#5a4632'), name='hlína', bevel=0)
    place(model, (at[0], at[1], at[2] + 0.185 * size), scale=scale, keep=(part,), center=True, rot=rot, tint=tint)


def moving(M, F):
    """Krabice ze stěhování, zpola vybalené."""
    box_ = lambda at, r, s, i: (place('cardboard_box_01', at, rot=r, scale=s, bake='vc'), label(i, (0.15, 0.15), Vector(at) + Matrix.Rotation(r, 3, 'Z') @ Vector((0, -0.236 * (s if isinstance(s, (int, float)) else s[1]), 0.17 * (s if isinstance(s, (int, float)) else s[2]))), (HALF, 0, r), name='nápis') if i else None)
    box_((8.35, 2.35, 0), 0.25, 1.35, 28); box_((8.3, 2.38, 0.46), -0.15, 1.05, 30); box_((7.72, 1.75, 0), -0.3, 1.2, 29); box_((8.7, 1.55, 0), 0.5, 1.3, 31)
    for k in range(5): cable((7.7 + rnd.gauss(0, 0.05), 1.7 + rnd.gauss(0, 0.05), 0.42), (7.45 + rnd.random() * 0.5, 1.35 + rnd.random() * 0.2, 0.1), M['black'] if k % 2 else material('bílý kabel', color='#c9c6bd', rough=0.5), sag=-0.08, r=0.004, wobble=0.06)
    place('Ukulele_01', (6.93, 3.1, 0.01), euler=(-0.2, 0, 0.35), scale=1.35)
    # Boty u dveří a rohožka.
    box((0.72, 0.44, 0.016), (6.42, 2.52, 0.009), material('rohožka', tex='dirty_carpet', tint='#a08a68'), rot=0.05, bevel=0.005, uv=0.5, name='rohožka')
    sneaker(M, F, (6.86, 2.62, 0), 2.6); sneaker(M, F, (7.0, 2.56, 0), 2.2, tip=0.0)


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


def plants(M):
    place('potted_plant_01', (8.95, 2.95, 0), rot=1.2, scale=1.05); place('potted_plant_02', (1.25, 2.75, 0), rot=2.1, scale=0.78)
    place('potted_plant_01', (0.62, -0.62, 0), rot=2.9, scale=1.0)


def fairy(M):
    """Světýlka natažená po trámech."""
    wire = material('drát světýlek', color='#1d2a1e', rough=0.6); bulb = material('světýlka', color='#3a2410', emit='#ffb45a', power=26)
    dy = (3.35 - 1.05) / math.tan(math.radians(57))
    path = [(0.12, NORTH - 0.42, 1.5), (0.92, NORTH - 0.75, 2.02), (1.74, NORTH - 0.55, 1.72), (2.5, NORTH - 0.95, 2.32), (2.62, NORTH - 1.15, 2.6)]
    second = [(2.72, NORTH - 0.13, 2.62), (3.4, NORTH - 0.18, 2.5), (4.1, NORTH - 0.18, 2.64), (4.8, NORTH - 0.18, 2.5), (5.45, NORTH - 0.14, 2.64), (5.5, NORTH - 0.6, 2.5), (5.52, PART_Y + 0.05, 2.62)]
    for pts, n in ((path, 22), (second, 26)):
        full = []
        for a, b in zip(pts, pts[1:]):
            for t in (0, 0.5): full.append(tuple(Vector(a).lerp(Vector(b), t) - Vector((0, 0, 0.07 if t else 0))))
        full.append(pts[-1]); tube(full, 0.0018, wire, seg=4, res=5, name='drát světýlek')
        segs = list(zip(full, full[1:])); total = sum((Vector(b) - Vector(a)).length for a, b in segs)
        for k in range(n):
            t = (k + 0.5) / n * total
            for a, b in segs:
                L = (Vector(b) - Vector(a)).length
                if t <= L: break
                t -= L
            p = Vector(a).lerp(Vector(b), t / L) - Vector((0, 0, 0.012))
            o = cyl(0.0048, 0.017, p, bulb, r2=0.002, seg=8, bevel=0, name='žárovička', bake='none', euler=(rnd.gauss(0, 0.4), rnd.gauss(0, 0.4) + math.pi, 0)); o['role'] = 'svítí'


def build(M):
    F = fabric()
    bed(M, F); workstation(M, F); living(M, F); kitchen(M, F); shelf(M, F); moving(M, F); plants(M); fairy(M)
    return F
