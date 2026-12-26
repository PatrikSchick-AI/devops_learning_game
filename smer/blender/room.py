"""Podkrovní garsonka: konstrukce, okno ve vikýři, parkety, topení, dveře. Osy: x doprava, y k oknu, z nahoru, metry."""
from lib import *

WEST, NORTH, EAST, SOUTH = 0.0, 4.6, 9.4, -2.6
KNEE, SLOPE = 1.05, math.radians(57)
BAY = (2.62, 5.55)                       # vikýř s oknem
WIN = (2.92, 5.36, 0.98, 2.62)           # okno: x od do, z od do
PART_Y = 3.36                            # příčka s dveřmi na chodbu
DOOR = (5.86, 6.74, 2.03)
DESK = (4.5, 4.12)


def mats():
    return dict(
        plaster=material('omítka', tex='painted_plaster_wall', tint='#d9cdb8'),
        plaster2=material('omítka stará', tex='worn_cracked_plaster', tint='#cfc4b0'),
        plank=material('parkety', tex='oak_wood_planks', vcol=True, coat=0.12),
        beam=material('trám', tex='rough_wood', tint='#8a5f3e', normal=1.2),
        board=material('prkna', tex='weathered_planks', tint='#b08a68'),
        trim=material('lišta', color='#cfc6b4', rough=0.45),
        steel=material('ocel okna', color='#1d2226', rough=0.42, metal=0.7),
        dark=material('spára', color='#0a0705', rough=1),
        iron=material('radiátor', color='#c9c0ab', rough=0.42),
        copper=material('trubky', color='#b3a48c', rough=0.4, metal=0.0),
        brass=material('mosaz', color='#b98a45', rough=0.32, metal=1),
        chrome=material('chrom', color='#c8ccd0', rough=0.18, metal=1),
        door=material('dveře', tex='wood_table_worn', tint='#c98f5e'),
        black=material('černý plast', color='#121417', rough=0.45),
    )


def grid_wall(name, origin, u, v, nu, nv, mat, holes=(), uv=1.4, wobble=0.004, thick=0.0, bake='lm', offset=(0, 0)):
    """Stěna jako jemná síť, aby se omítka mohla zvlnit. Otvory jsou obdélníky v souřadnicích stěny."""
    origin, u, v = Vector(origin), Vector(u), Vector(v)
    lu, lv = u.length, v.length
    cuts_u = sorted({round(i * lu / nu, 4) for i in range(nu + 1)} | {round(c, 4) for h in holes for c in h[:2] if 0 < c < lu})
    cuts_v = sorted({round(i * lv / nv, 4) for i in range(nv + 1)} | {round(c, 4) for h in holes for c in h[2:] if 0 < c < lv})
    eu, ev = u.normalized(), v.normalized()
    n = eu.cross(ev)
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    grid = {}
    def vert(i, j):
        if (i, j) not in grid:
            a, b = cuts_u[i], cuts_v[j]
            edge = any(abs(a - h[0]) < 0.06 or abs(a - h[1]) < 0.06 or abs(b - h[2]) < 0.06 or abs(b - h[3]) < 0.06 for h in holes) or i in (0, len(cuts_u) - 1) or j in (0, len(cuts_v) - 1)
            p = origin + eu * a + ev * b
            d = 0 if edge else wobble * (noise.noise(p * 1.3) + 0.5 * noise.noise(p * 4.1))
            grid[i, j] = bm.verts.new(p + n * d)
        return grid[i, j]
    for i in range(len(cuts_u) - 1):
        for j in range(len(cuts_v) - 1):
            cu, cv = (cuts_u[i] + cuts_u[i + 1]) / 2, (cuts_v[j] + cuts_v[j + 1]) / 2
            if any(h[0] < cu < h[1] and h[2] < cv < h[3] for h in holes): continue
            f = bm.faces.new([vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)])
            for loop, (a, b) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))): loop[uvl].uv = (cuts_u[a] / uv + offset[0], cuts_v[b] / uv + offset[1])
    return from_bmesh(bm, name, mat, 'byt', bake, 60)


def floor(M):
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap'); col = bm.loops.layers.color.new('Color')
    W, n = 0.072, 6
    L = W * n
    turn = Matrix.Rotation(math.radians(45), 3, 'Z')
    span = 80
    def plank(a, b, w, d, vertical):
        c = turn @ Vector(((a + w / 2) * W, (b + d / 2) * W, 0)) + Vector((3, 1, 0))
        if not (WEST - 0.3 < c.x < EAST + 0.2 and SOUTH - 0.2 < c.y < NORTH + 0.3): return
        lift, tilt = rnd.gauss(0, 0.0007), rnd.gauss(0, 0.0022)
        hx, hy, e = w * W / 2 - 0.0008, d * W / 2 - 0.0008, 0.0022
        shade_ = rnd.gauss(0.62, 0.1) * (0.72 if rnd.random() < 0.1 else 1)
        warm = rnd.uniform(-0.05, 0.05)
        tint = (min(1, shade_ * (1.02 + warm)), min(1, shade_ * 0.9), min(1, shade_ * (0.76 - warm)), 1)
        ou, ov = rnd.random() * 5, rnd.random() * 5
        rows = []
        for inset, z in ((0, -0.012), (0, -0.0024), (e, 0)):
            ring = []
            for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = Vector((sx * (hx - inset), sy * (hy - inset), 0)); q = turn @ p + c
                ring.append((bm.verts.new((q.x, q.y, z + lift + tilt * (p.y if vertical else p.x))), p))
            rows.append(ring)
        faces = [[rows[2][k] for k in range(4)]]
        for lo, hi in zip(rows, rows[1:]):
            for k in range(4): faces.append([lo[k], lo[(k + 1) % 4], hi[(k + 1) % 4], hi[k]])
        for vs in faces:
            f = bm.faces.new([v for v, _ in vs])
            for loop, (_, p) in zip(f.loops, vs):
                a_, b_ = (p.y, p.x) if vertical else (p.x, p.y)
                loop[uvl].uv = (a_ / 1.5 + ou, b_ / 1.5 + ov); loop[col] = tint
    for k in range(-span, span):
        for m in range(-9, 10):
            plank(k + 2 * n * m, k, n, 1, False)
            plank(k, k + 1 - 2 * n * m, 1, n, True)
    obj = from_bmesh(bm, 'parkety', M['plank'], 'byt', 'lm', 30)
    obj['plan'] = 'xy'; obj['role'] = 'podlaha'
    under = box((EAST - WEST + 0.4, NORTH - SOUTH + 0.4, 0.2), ((EAST + WEST) / 2, (NORTH + SOUTH) / 2, -0.112), M['dark'], bevel=0, name='pod podlahou', bake='none')
    return obj


def shell(M):
    top = 3.35
    dy = (top - KNEE) / math.tan(SLOPE)
    # Západní stěna s kuchyní, nahoře useknutá šikmou střechou.
    grid_wall('stěna západ', (WEST, SOUTH, 0), (0, NORTH - SOUTH, 0), (0, 0, top), 96, 44, M['plaster'], wobble=0.006)
    # Půdní nadezdívka a šikmý strop vlevo od vikýře.
    grid_wall('nadezdívka', (WEST, NORTH, 0), (BAY[0] - WEST, 0, 0), (0, 0, KNEE), 40, 16, M['plaster2'], uv=1.6)
    grid_wall('šikmina', (WEST, NORTH, KNEE), (BAY[0] - WEST, 0, 0), (0, -dy, top - KNEE), 40, 40, M['board'], uv=1.7, wobble=0.002)
    # Boky vikýře.
    for x, sign in ((BAY[0], 1), (BAY[1], -1)):
        bm = bmesh.new()
        pts = [(x, NORTH, KNEE), (x, NORTH, top), (x, NORTH - dy, top)]
        if sign < 0: pts = [(x, NORTH, 0), (x, NORTH, top), (x, PART_Y, top), (x, PART_Y, 0)]
        f = bm.faces.new([bm.verts.new(p) for p in pts])
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1)
        obj = from_bmesh(bm, 'bok vikýře', M['plaster'], 'byt', 'lm', 60)
        obj.data.flip_normals() if (obj.data.polygons[0].normal.x * sign) < 0 else None
        boxuv(obj, 1.4)
    # Okenní stěna.
    w = grid_wall('okenní stěna', (BAY[0], NORTH, 0), (BAY[1] - BAY[0], 0, 0), (0, 0, top), 50, 56, M['plaster'], holes=[(WIN[0] - BAY[0], WIN[1] - BAY[0], WIN[2], WIN[3])], offset=(0.3, 0.2))
    # Příčka s dveřmi a chodba za ní.
    grid_wall('příčka', (BAY[1], PART_Y, 0), (EAST - BAY[1], 0, 0), (0, 0, top), 60, 50, M['plaster'], holes=[(DOOR[0] - BAY[1], DOOR[1] - BAY[1], -0.1, DOOR[2])], offset=(0.55, 0.1), wobble=0.006)
    hall = material('chodba', tex='painted_plaster_wall', tint='#d8b98a')
    grid_wall('chodba vzadu', (BAY[1], PART_Y + 1.5, 0), (2.4, 0, 0), (0, 0, 2.7), 6, 6, hall)
    grid_wall('chodba bok', (DOOR[1] + 0.45, PART_Y + 1.5, 0), (0, -1.5, 0), (0, 0, 2.7), 4, 6, hall)
    grid_wall('chodba bok 2', (BAY[1] + 0.02, PART_Y + 0.02, 0), (0, 1.5, 0), (0, 0, 2.7), 4, 6, hall)
    # Trámy pod šikminou, kleština a sloupek.
    for x in (0.1, 0.92, 1.74, 2.52):
        length = (top - KNEE) / math.sin(SLOPE) + 0.2
        b = box((0.13, 0.16, length), (x, NORTH - dy / 2 - 0.055, (KNEE + top) / 2 - 0.05), M['beam'], bevel=0.012, uv=0.9, name='krokev', bake='lm', euler=(math.pi / 2 - SLOPE, 0, 0))
        rough_beam(b)
    rough_beam(box((BAY[0] - WEST, 0.17, 0.15), ((WEST + BAY[0]) / 2, NORTH - 0.09, KNEE + 0.02), M['beam'], bevel=0.012, uv=0.9, uvrot=True, name='pozednice', bake='lm'))
    rough_beam(box((0.16, 0.17, top), (BAY[0] - 0.02, NORTH - dy + 0.02, top / 2), M['beam'], bevel=0.014, uv=0.9, name='sloupek', bake='lm'))
    rough_beam(box((BAY[1] - BAY[0] + 0.1, 0.15, 0.17), ((BAY[0] + BAY[1]) / 2, NORTH - 0.09, WIN[3] + 0.16), M['beam'], bevel=0.014, uv=0.9, uvrot=True, name='překlad', bake='lm'))
    # Lišty u podlahy.
    for size, at in (((BAY[0], 0.018, 0.08), (BAY[0] / 2, NORTH - 0.009, 0.04)), ((BAY[1] - BAY[0], 0.018, 0.08), ((BAY[0] + BAY[1]) / 2, NORTH - 0.009, 0.04)),
                     ((0.018, NORTH - SOUTH, 0.08), (0.009, (NORTH + SOUTH) / 2, 0.04)), ((DOOR[0] - BAY[1] - 0.08, 0.018, 0.08), ((BAY[1] + DOOR[0] - 0.08) / 2, PART_Y - 0.009, 0.04)),
                     ((EAST - DOOR[1] - 0.08, 0.018, 0.08), ((EAST + DOOR[1] + 0.08) / 2, PART_Y - 0.009, 0.04))):
        box(size, at, M['trim'], bevel=0.005, name='lišta', bake='lm')
    # Popraskaná omítka: odloupnutá místa.
    for x, z, s in ((5.72, 2.45, 0.42), (7.0, 2.55, 0.5), (8.35, 1.2, 0.3)): flake((x, PART_Y - 0.002, z), s, 'y', M)
    for y, z, s in ((3.75, 1.7, 0.45), (0.2, 2.2, 0.5), (3.2, 2.35, 0.3)): flake((0.002, y, z), s, 'x', M)


def rough_beam(obj):
    sub = obj.modifiers.new('s', 'SUBSURF'); sub.subdivision_type = 'SIMPLE'; sub.levels = sub.render_levels = 3
    apply(obj); crumple(obj, 0.007, 7, rnd.random() * 9); shade(obj, 50)
    return obj


def flake(at, size, axis, M):
    """Místo, kde upadla barva a je vidět starší vrstva."""
    bm = bmesh.new()
    n = 26; seed = rnd.random() * 50
    c = bm.verts.new((0, 0, 0)); ring = []
    for i in range(n):
        a = 2 * math.pi * i / n
        r = size * (0.34 + 0.3 * noise.noise(Vector((math.cos(a) * 1.6 + seed, math.sin(a) * 1.6, 0))) + 0.1 * noise.noise(Vector((math.cos(a) * 6 + seed, math.sin(a) * 6, 3))))
        ring.append(bm.verts.new((math.cos(a) * r, 0, math.sin(a) * r * 0.8)))
    for i in range(n): bm.faces.new((c, ring[i], ring[(i + 1) % n]))
    old = material('spodní omítka', tex='damaged_plaster', tint='#b9a184')
    obj = from_bmesh(bm, 'oprýskané místo', old, 'byt', 'lm')
    if obj.data.polygons[0].normal.y > 0: obj.data.flip_normals()
    boxuv(obj, 1.2)
    obj.location = at
    if axis == 'x': obj.rotation_euler = (0, 0, math.pi / 2)
    return obj


def window(M):
    x0, x1, z0, z1 = WIN
    y = NORTH + 0.09
    # Ostění a parapet.
    for size, at in (((0.02, 0.22, z1 - z0), (x0 - 0.01, NORTH + 0.1, (z0 + z1) / 2)), ((0.02, 0.22, z1 - z0), (x1 + 0.01, NORTH + 0.1, (z0 + z1) / 2)), ((x1 - x0, 0.22, 0.02), ((x0 + x1) / 2, NORTH + 0.1, z1 + 0.01))):
        box(size, at, M['plaster'], bevel=0.002, name='ostění', bake='lm')
    box((x1 - x0 + 0.16, 0.3, 0.035), ((x0 + x1) / 2, NORTH + 0.0, z0 - 0.018), M['door'], bevel=0.008, uv=1.2, name='parapet', bake='lm')
    cols, rows = 4, 3
    bar = 0.034
    for i in range(cols + 1):
        x = x0 + (x1 - x0) * i / cols
        t = bar * (1.5 if i in (0, cols, 2) else 1)
        box((t, 0.05, z1 - z0), (x, y, (z0 + z1) / 2), M['steel'], bevel=0.004, name='rám okna')
    for j in range(rows + 1):
        z = z0 + (z1 - z0) * j / rows
        t = bar * (1.5 if j in (0, rows) else 1)
        box((x1 - x0, 0.046, t), ((x0 + x1) / 2, y, z), M['steel'], bevel=0.004, name='rám okna')
    glass = box((x1 - x0, 0.004, z1 - z0), ((x0 + x1) / 2, y + 0.004, (z0 + z1) / 2), material('sklo', color='#dfeef2', rough=0.03, trans=1, ior=1.05), bevel=0, name='sklo okna', bake='none')
    glass['role'] = 'sklo'
    tube([(x1 - 0.32, y - 0.03, 1.55), (x1 - 0.32, y - 0.075, 1.55), (x1 - 0.32, y - 0.08, 1.43)], 0.007, M['brass'], name='klika okna')
    # Žaluzie: levá polovina spuštěná a pootevřená, zbytek vytažený.
    slat = material('žaluzie', color='#c2b299', rough=0.5, double=True)
    w = (x1 - x0) / 2
    for side, (cx, drop, tilt) in enumerate(((x0 + w / 2, 0.98, 0.62), (x0 + 1.5 * w, 0.2, 0.2))):
        box((w - 0.03, 0.045, 0.04), (cx, NORTH - 0.03, z1 + 0.03), M['trim'], bevel=0.004, name='kryt žaluzie')
        n = 34
        for i in range(n):
            t = i / (n - 1)
            z = z1 - 0.01 - t * (z1 - z0) * drop * (1 if side == 0 else 1)
            bm = bmesh.new()
            m = 12
            rows_ = []
            for k in range(3):
                d = (k - 1) * 0.0165
                rows_.append([bm.verts.new((-(w - 0.05) / 2 + (w - 0.05) * a / m, d * math.cos(tilt), -abs(d) * 0.12 + d * math.sin(tilt) + 0.0016 * math.sin(a * 0.9 + i * 1.7))) for a in range(m + 1)])
            for k in range(2):
                for a in range(m): bm.faces.new((rows_[k][a], rows_[k][a + 1], rows_[k + 1][a + 1], rows_[k + 1][a]))
            s = from_bmesh(bm, 'lamela', slat, 'byt', 'vc', 60)
            boxuv(s, 1); s.location = (cx, NORTH - 0.035, z); s.rotation_euler = (0, rnd.gauss(0, 0.002) + (0.02 if side == 0 and i > 27 else 0), 0)
        for dx in (-w / 2 + 0.16, w / 2 - 0.16):
            tube([(cx + dx, NORTH - 0.052, z1), (cx + dx, NORTH - 0.052, z1 - (z1 - z0) * drop)], 0.0012, M['trim'], name='šňůrka', smooth=False, seg=4)
    tube([(x0 + w - 0.05, NORTH - 0.06, z1), (x0 + w - 0.05, NORTH - 0.065, 1.7), (x0 + w - 0.04, NORTH - 0.06, 1.32)], 0.0016, M['trim'], name='šňůrka', seg=4)


def radiator(M):
    """Litinový článkový radiátor a trubky podél zdi."""
    x0, y, n = 2.86, NORTH - 0.13, 9
    for i in range(n):
        x = x0 + i * 0.062
        for dy in (-0.052, 0.0, 0.052):
            cyl(0.0165, 0.52, (x, y + dy, 0.42), M['iron'], seg=14, name='článek', bevel=0.004)
        for z in (0.15, 0.69):
            o = box((0.056, 0.165, 0.075), (x, y, z), M['iron'], bevel=0.026, seg=4, name='článek'); shade(o, 60)
        if i in (0, n - 1):
            for dy in (-0.055, 0.055): cyl(0.014, 0.12, (x, y + dy, 0.06), M['iron'], r2=0.02, seg=12, name='noha')
    xe = x0 + (n - 1) * 0.062 + 0.035
    pipe = lambda pts, r=0.0125: tube(pts, r, M['copper'], name='trubka topení', smooth=False, seg=12)
    pipe([(xe, y, 0.69), (xe + 0.05, y, 0.69), (xe + 0.05, y + 0.08, 0.69), (BAY[1] - 0.06, y + 0.08, 0.69), (BAY[1] - 0.06, y + 0.08, 3.3)]); pipe([(xe, y, 0.15), (xe + 0.05, y, 0.15), (xe + 0.05, y + 0.08, 0.15), (BAY[1] - 0.11, y + 0.08, 0.15), (BAY[1] - 0.11, y + 0.08, 3.3)])
    cyl(0.02, 0.05, (xe + 0.05, y, 0.69), M['brass'], seg=16, name='ventil'); cyl(0.024, 0.045, (xe + 0.05, y - 0.045, 0.69), M['black'], seg=16, euler=(math.pi / 2, 0, 0), name='hlavice')
    # Stoupačky v rohu u kuchyně.
    for k, (r, x) in enumerate(((0.022, 0.07), (0.016, 0.135))):
        tube([(x, 3.62, 0), (x, 3.62, 2.35 if k else 2.2)], r, M['copper'], name='stoupačka', smooth=False, seg=14)
        for z in (0.5, 1.5): cyl(r * 1.35, 0.018, (x, 3.62, z), M['copper'], seg=18, name='objímka')


def door(M):
    x0, x1, h = DOOR
    for size, at in (((0.09, 0.16, h + 0.06), (x0 - 0.045, PART_Y - 0.0, (h + 0.06) / 2)), ((0.09, 0.16, h + 0.06), (x1 + 0.045, PART_Y - 0.0, (h + 0.06) / 2)), ((x1 - x0 + 0.18, 0.16, 0.09), ((x0 + x1) / 2, PART_Y - 0.0, h + 0.075))):
        box(size, at, M['trim'], bevel=0.012, name='futro', bake='lm')
    leaf = bpy.data.objects.new('dveře pant', None); collect('byt').objects.link(leaf)
    leaf.location = (x0 + 0.005, PART_Y - 0.06, 0); leaf.rotation_euler = (0, 0, math.radians(-97))
    leaf.scale = (-1, 1, 1)
    w = x1 - x0 - 0.01
    parts = [box((w, 0.04, h - 0.01), (-w / 2, 0, h / 2), M['door'], bevel=0.004, uv=1.6, name='dveře', bake='lm')]
    for z, ph in ((0.52, 0.7), (1.4, 0.82)):
        for dy in (-0.022, 0.022):
            parts.append(box((w - 0.24, 0.012, ph), (-w / 2, dy, z), M['door'], bevel=0.005, uv=1.6, name='výplň dveří', bake='lm'))
    for dy, s in ((-0.03, -1), (0.03, 1)):
        parts.append(box((0.035, 0.008, 0.2), (-w + 0.055, dy, 1.03), M['brass'], bevel=0.003, name='štítek'))
        parts.append(tube([(-w + 0.055, dy, 1.06), (-w + 0.055, dy + s * 0.045, 1.06), (-w + 0.17, dy + s * 0.05, 1.055)], 0.008, M['brass'], name='klika'))
    parts.append(cyl(0.008, 0.012, (-w / 2, -0.024, 1.52), M['brass'], euler=(math.pi / 2, 0, 0), seg=16, name='kukátko'))
    for p in parts: p.parent = leaf
    box((x1 - x0, 0.2, 0.012), ((x0 + x1) / 2, PART_Y, 0.004), M['door'], bevel=0.004, name='práh', bake='lm')
    # Věšák vedle dveří.
    return leaf


def build():
    M = mats()
    floor(M); shell(M); window(M); radiator(M); door(M)
    return M
