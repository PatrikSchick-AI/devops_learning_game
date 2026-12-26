"""Podkrovní garsonka: konstrukce, okno, parkety, topení, dveře na chodbu. Rozměry jsou ve scena.json."""
import json
from lib import *

S = json.load(open(os.path.join(HERE, '..', 'scena.json')))
R, V = S['mistnost'], S['veci']
WEST, NORTH, EAST, SOUTH, TOP = R['zapad'], R['sever'], R['vychod'], R['jih'], R['strop']
KNEE, SLOPE = R['nadezdivka'], math.radians(R['sikmina'])
WIN = (*R['okno']['x'], *R['okno']['z'])
RUN = (TOP - KNEE) / math.tan(SLOPE)       # jak daleko do místnosti sahá šikmina
D0, D1 = Vector((*R['sikma_stena']['od'], 0)), Vector((*R['sikma_stena']['do'], 0))
DU = (D1 - D0).normalized()                # podél šikmé stěny ke kameře
DN = Vector((DU.y, -DU.x, 0))              # z chodby do místnosti
if DN.x > 0: DN = -DN
DOOR = (R['dvere']['od_kraje'], R['dvere']['od_kraje'] + R['dvere']['sirka'], R['dvere']['vyska'])
WALL_ROT = math.atan2(DU.y, DU.x)


def on_wall(u, n=0.0, z=0.0):
    """Bod na šikmé stěně: u podél ní, n do místnosti."""
    return D0 + DU * u + DN * n + Vector((0, 0, z))


def mats():
    return dict(
        plaster=material('omítka', tex='painted_plaster_wall', tint='#c9bfae'),
        plaster2=material('omítka stará', tex='worn_cracked_plaster', tint='#cfc4b0'),
        plank=material('parkety', tex='oak_wood_planks', vcol=True),
        beam=material('trám', tex='rough_wood', tint='#6f4e36', normal=1.2),
        board=material('prkna', tex='weathered_planks', tint='#8a6a50'),
        trim=material('lišta', tex='wood_table_worn', tint='#7a563b'),
        steel=material('ocel okna', color='#1d2226', rough=0.42, metal=0.7),
        dark=material('spára', color='#0a0705', rough=1),
        iron=material('radiátor', color='#c9c0ab', rough=0.42),
        copper=material('trubky', color='#b3a48c', rough=0.4, metal=0.0),
        brass=material('mosaz', color='#b98a45', rough=0.32, metal=1),
        chrome=material('chrom', color='#c8ccd0', rough=0.18, metal=1),
        door=material('dveře', tex='wood_table_worn', tint='#9a6a48'),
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
        c = turn @ Vector(((a + w / 2) * W, (b + d / 2) * W, 0)) + Vector((3, 2, 0))
        if not (WEST - 0.3 < c.x < D1.x + 0.2 and SOUTH - 0.2 < c.y < NORTH + 0.3): return
        if (Vector((c.x, c.y, 0)) - D0).dot(DN) < -0.02 and c.y > D1.y - 0.1: return
        lift, tilt = rnd.gauss(0, 0.0007), rnd.gauss(0, 0.0022)
        hx, hy, e = w * W / 2 - 0.0008, d * W / 2 - 0.0008, 0.0022
        shade_ = rnd.gauss(0.42, 0.055) * (0.78 if rnd.random() < 0.08 else 1)
        warm = rnd.uniform(-0.04, 0.04)
        tint = (min(1, shade_ * (1.02 + warm)), min(1, shade_ * 0.86), min(1, shade_ * (0.74 - warm)), 1)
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
    under = box((D1.x - WEST + 0.4, NORTH - SOUTH + 0.4, 0.2), ((D1.x + WEST) / 2, (NORTH + SOUTH) / 2, -0.115), M['dark'], bevel=0, name='pod podlahou', bake='none')
    return obj


def shell(M):
    # Západní stěna nízká, nad ní šikmina s trámy až do hřebene.
    grid_wall('stěna západ', (WEST, SOUTH, 0), (0, NORTH - SOUTH, 0), (0, 0, KNEE), 96, 26, M['plaster'], wobble=0.006)
    grid_wall('šikmina', (WEST, SOUTH, KNEE), (0, NORTH - SOUTH, 0), (RUN, 0, TOP - KNEE), 90, 30, M['board'], uv=1.7, wobble=0.003)
    # Okenní stěna. Vlevo ji uřízne šikmina, takže ji stačí postavit celou.
    grid_wall('okenní stěna', (WEST, NORTH, 0), (EAST - WEST, 0, 0), (0, 0, TOP + 0.3), 74, 56, M['plaster'], holes=[(WIN[0] - WEST, WIN[1] - WEST, WIN[2], WIN[3])], offset=(0.3, 0.2))
    grid_wall('stěna východ', (EAST, NORTH, 0), (0, D0.y - NORTH, 0), (0, 0, TOP + 0.3), 26, 50, M['plaster'], offset=(0.55, 0.1), wobble=0.006)
    length = (D1 - D0).length
    grid_wall('stěna s dveřmi', D0, D1 - D0, (0, 0, TOP + 0.3), 40, 56, M['plaster'], holes=[(DOOR[0], DOOR[1], -0.1, DOOR[2])], offset=(0.15, 0.4), wobble=0.005)
    grid_wall('stěna východ 2', D1, (0, SOUTH - D1.y, 0), (0, 0, TOP + 0.3), 40, 50, M['plaster'], offset=(0.7, 0.3), wobble=0.006)
    hallway(M)
    # Krokve po dvou metrech, pozednice a sloupky kolem okna.
    slope_len = (TOP - KNEE) / math.sin(SLOPE)
    for y in (NORTH - 0.09, 3.55, 2.22, 0.9, -0.4):
        b = box((0.17, 0.14, slope_len + 0.5), (WEST + RUN / 2 + 0.055, y, (KNEE + TOP) / 2 - 0.05), M['beam'], bevel=0.012, uv=0.9, name='krokev', bake='lm', euler=(0, math.pi / 2 - SLOPE, 0)); rough_beam(b)
    rough_beam(box((0.16, NORTH - SOUTH, 0.16), (WEST + 0.07, (NORTH + SOUTH) / 2, KNEE + 0.0), M['beam'], bevel=0.012, uv=0.9, uvrot=True, name='pozednice', bake='lm'))
    rough_beam(box((0.17, 0.17, TOP), (EAST - 0.09, NORTH - 0.09, TOP / 2), M['beam'], bevel=0.014, uv=0.9, name='sloupek', bake='lm'))
    rough_beam(box((EAST - WEST, 0.16, 0.18), ((EAST + WEST) / 2, NORTH - 0.08, WIN[3] + 0.17), M['beam'], bevel=0.014, uv=0.9, uvrot=True, name='překlad', bake='lm'))
    for size, at, rot in (((0.018, NORTH - SOUTH, 0.09), (WEST + 0.009, (NORTH + SOUTH) / 2, 0.045), 0), ((EAST - 2.24, 0.018, 0.09), ((EAST + 2.24) / 2, NORTH - 0.009, 0.045), 0), ((0.018, NORTH - D0.y, 0.09), (EAST - 0.009, (NORTH + D0.y) / 2, 0.045), 0),
                          ((DOOR[0] - 0.09, 0.018, 0.09), on_wall((DOOR[0] - 0.09) / 2, 0.009, 0.045), WALL_ROT), ((length - DOOR[1] - 0.09, 0.018, 0.09), on_wall((length + DOOR[1] + 0.09) / 2, 0.009, 0.045), WALL_ROT)):
        box(size, at, M['trim'], bevel=0.005, name='lišta', bake='lm', rot=rot)
    flake((WEST + 0.003, 3.35, 1.42), 0.24, math.pi / 2, M); flake((WEST + 0.003, 0.72, 1.3), 0.3, math.pi / 2, M); flake(on_wall(0.2, 0.003, 2.42), 0.26, WALL_ROT, M)


def hallway(M):
    """Chodba činžáku: šachovnicová dlažba, teplá žárovka, zábradlí schodiště."""
    warm = material('chodba', tex='painted_plaster_wall', tint='#d6b484')
    back = 1.7
    u0, u1 = -0.9, (D1 - D0).length + 1.1
    grid_wall('chodba vzadu', on_wall(u0, -back), DU * (u1 - u0), (0, 0, 2.9), 8, 8, warm)
    grid_wall('chodba bok', on_wall(u1, -back), DN * (back - 0.02), (0, 0, 2.9), 4, 8, warm); grid_wall('chodba bok 2', on_wall(u0, -0.02), -DN * (back - 0.02), (0, 0, 2.9), 4, 8, warm)
    lino = [material('dlažba světlá', tex='concrete_wall_006', tint='#d8c8a6', rough=0.3), material('dlažba tmavá', tex='concrete_wall_006', tint='#6d3a28', rough=0.3)]
    t = 0.17
    for i in range(int((u1 - u0) / t) + 1):
        for j in range(int(back / t) + 1): box((t - 0.003, t - 0.003, 0.02), on_wall(u0 + (i + 0.5) * t, -0.09 - (j + 0.5) * t, -0.008), lino[(i + j) % 2], rot=WALL_ROT, bevel=0.0015, seg=1, name='dlaždice', bake='lm')
    # Zábradlí ke schodům a obraz naproti.
    rail = [on_wall(u, -1.12, 0.92 - 0.42 * max(0, 0.95 - u)) for u in (-0.6, -0.1, 0.4, 0.95, 1.5, 2.3)]
    tube(rail, 0.024, M['door'], name='madlo', smooth=False, seg=12)
    for k in range(17):
        u = 0.95 + k * 0.1 if k < 13 else 0.95 - (k - 12) * 0.12
        z = 0.92 - 0.42 * max(0, 0.95 - u); tube([on_wall(u, -1.12, 0.0), on_wall(u, -1.12, z)], 0.008, M['black'], name='tyč zábradlí', smooth=False, seg=8)
    label(18, (0.34, 0.44), on_wall(0.86, -back + 0.02, 1.62), (Matrix.Rotation(WALL_ROT, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X')).to_euler(), name='obraz na chodbě')
    for a, b, w, h in ((0.86, 1.86, 0.42, 0.035), (0.86, 1.38, 0.42, 0.035), (0.67, 1.62, 0.035, 0.5), (1.05, 1.62, 0.035, 0.5)): box((w, 0.03, h), on_wall(a, -back + 0.02, b), M['door'], rot=WALL_ROT, bevel=0.006, name='rám obrazu')


def rough_beam(obj):
    sub = obj.modifiers.new('s', 'SUBSURF'); sub.subdivision_type = 'SIMPLE'; sub.levels = sub.render_levels = 3
    apply(obj); crumple(obj, 0.007, 7, rnd.random() * 9); shade(obj, 50)
    return obj


def flake(at, size, rot, M):
    """Místo, kde opadla malba a je vidět starší vrstva."""
    bm = bmesh.new()
    n = 90; seed = rnd.random() * 50
    c = bm.verts.new((0, 0, 0)); ring = []
    for i in range(n):
        a = 2 * math.pi * i / n
        q = Vector((math.cos(a), math.sin(a), seed))
        r = size * (0.42 + 0.17 * noise.noise(q * 1.1) + 0.09 * noise.noise(q * 3.1) + 0.045 * noise.noise(q * 9) + 0.02 * noise.noise(q * 23))
        ring.append(bm.verts.new((math.cos(a) * r * 1.25, 0, math.sin(a) * r * 0.8)))
    for i in range(n): bm.faces.new((c, ring[i], ring[(i + 1) % n]))
    old = material('spodní omítka', tex='damaged_plaster', tint='#a8967e')
    obj = from_bmesh(bm, 'oprýskané místo', old, 'byt', 'lm')
    if obj.data.polygons[0].normal.y > 0: obj.data.flip_normals()
    boxuv(obj, 1.2)
    obj.location = at; obj.rotation_euler = (0, 0, rot)
    return obj


def window(M):
    x0, x1, z0, z1 = WIN
    y = NORTH + 0.09
    # Ostění a parapet.
    for size, at in (((0.02, 0.22, z1 - z0), (x0 - 0.01, NORTH + 0.1, (z0 + z1) / 2)), ((0.02, 0.22, z1 - z0), (x1 + 0.01, NORTH + 0.1, (z0 + z1) / 2)), ((x1 - x0, 0.22, 0.02), ((x0 + x1) / 2, NORTH + 0.1, z1 + 0.01))):
        box(size, at, M['plaster'], bevel=0.002, name='ostění', bake='lm')
    box((x1 - x0 + 0.12, 0.36, 0.04), ((x0 + x1) / 2, NORTH - 0.04, z0 - 0.02), M['door'], bevel=0.008, uv=1.2, name='parapet', bake='lm')
    cols, rows = R['okno']['sloupcu'], R['okno']['rad']
    bar = 0.036
    for i in range(cols + 1):
        x = x0 + (x1 - x0) * i / cols
        t = bar * (1.5 if i in (0, cols) else 1)
        box((t, 0.05, z1 - z0), (x, y, (z0 + z1) / 2), M['steel'], bevel=0.004, name='rám okna')
    for j in range(rows + 1):
        z = z0 + (z1 - z0) * j / rows
        t = bar * (1.5 if j in (0, rows) else 1)
        box((x1 - x0, 0.046, t), ((x0 + x1) / 2, y, z), M['steel'], bevel=0.004, name='rám okna')
    glass = box((x1 - x0, 0.004, z1 - z0), ((x0 + x1) / 2, y + 0.004, (z0 + z1) / 2), material('sklo', color='#dfeef2', rough=0.03, trans=1, ior=1.05), bevel=0, name='sklo okna', bake='none')
    glass['role'] = 'sklo'
    tube([(x1 - 0.32, y - 0.03, 1.55), (x1 - 0.32, y - 0.075, 1.55), (x1 - 0.32, y - 0.08, 1.43)], 0.007, M['brass'], name='klika okna')


def radiator(M):
    """Litinový článkový radiátor a trubky podél zdi."""
    x0, y, n = V['radiator']['x'], NORTH - 0.13, V['radiator']['clanku']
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
    pipe([(xe, y, 0.69), (xe + 0.05, y, 0.69), (xe + 0.05, y + 0.08, 0.69), (EAST - 0.22, y + 0.08, 0.69), (EAST - 0.22, y + 0.08, 3.3)]); pipe([(xe, y, 0.15), (xe + 0.05, y, 0.15), (xe + 0.05, y + 0.08, 0.15), (EAST - 0.27, y + 0.08, 0.15), (EAST - 0.27, y + 0.08, 3.3)])
    cyl(0.02, 0.05, (xe + 0.05, y, 0.69), M['brass'], seg=16, name='ventil'); cyl(0.024, 0.045, (xe + 0.05, y - 0.045, 0.69), M['black'], seg=16, euler=(math.pi / 2, 0, 0), name='hlavice')


def door(M):
    u0, u1, h = DOOR
    for w, hh, u, z in ((0.1, h + 0.08, u0 - 0.05, (h + 0.08) / 2), (0.1, h + 0.08, u1 + 0.05, (h + 0.08) / 2), (u1 - u0 + 0.2, 0.11, (u0 + u1) / 2, h + 0.055)):
        box((w, 0.17, hh), on_wall(u, 0.0, z), M['trim'], bevel=0.012, uv=1.1, uvrot=w > hh, name='futro', bake='lm', rot=WALL_ROT)
    # Křídlo visí na straně blíž ke kameře a otevírá se do místnosti.
    leaf = bpy.data.objects.new('dveře pant', None); collect('byt').objects.link(leaf)
    leaf.location = on_wall(u1 - 0.005, 0.05); leaf.rotation_euler = (0, 0, WALL_ROT + math.radians(R['dvere']['otevreno']))
    w = u1 - u0 - 0.01
    parts = [box((w, 0.042, h - 0.01), (-w / 2, 0, h / 2), M['door'], bevel=0.004, uv=1.6, name='dveře', bake='lm')]
    for z, ph in ((0.52, 0.7), (1.42, 0.84)):
        for dy in (-0.023, 0.023): parts.append(box((w - 0.26, 0.012, ph), (-w / 2, dy, z), M['door'], bevel=0.005, uv=1.6, name='výplň dveří', bake='lm'))
    for s in (-1, 1):
        parts.append(box((0.04, 0.008, 0.22), (-w + 0.06, s * 0.025, 1.03), M['brass'], bevel=0.003, name='štítek'))
        parts.append(tube([(-w + 0.06, s * 0.025, 1.07), (-w + 0.06, s * 0.07, 1.07), (-w + 0.18, s * 0.075, 1.065)], 0.009, M['brass'], name='klika'))
    for p in parts: p.parent = leaf
    box((u1 - u0, 0.2, 0.014), on_wall((u0 + u1) / 2, -0.02, 0.005), M['door'], bevel=0.004, name='práh', bake='lm', rot=WALL_ROT)
    return leaf


def build():
    M = mats()
    floor(M); shell(M); window(M); radiator(M); door(M)
    return M
