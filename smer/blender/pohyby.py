"""Pohyby živých postav: chůze, řeč a sedání podle Mesh2Motion (CC0), sezení u stolu, ležení, mávání a pizza vlastními klíči.

Póza je slovník: 'pelvis' má místo a natočení v prostoru postavy, ostatní kosti natočení proti nadřazené kosti. Pracuje se v osách Blenderu, postava kouká na -Y.
Kost Root nese místo, kde postava stojí, sedí nebo leží: na začátku pohybu je v nule, takže sedání začíná tam, kde postava zrovna je."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mathutils import Quaternion
from people import *

FPS = 30
SEAT, BED = 0.60, (-0.98, -0.06)       # jak daleko před židlí se stojí; kde se stojí u postele, od jejího středu (osa X doprava od čela, Y k čelu)
SOURCE = os.path.join(DATA, 'm2m')
FINGERS = ('index', 'middle', 'ring', 'pinky', 'thumb')


# ---------------------------------------------------------------- póza a její skládání

def basis3(d, n):
    """Osy ze směru `d` a vedlejšího směru `n`."""
    d = d.normalized(); n = (n - d * n.dot(d)).normalized(); return Matrix((d, n.cross(d), n)).transposed()


def lerp(a, b, t):
    """Prolne dvě pózy."""
    return {k: (a[k][0].lerp(b[k][0], t), a[k][1].slerp(b[k][1], t)) if k == 'pelvis' else a[k].slerp(b[k], t) for k in a}


def pchip(ts, ys, t):
    """Hladká křivka klíči, která nikde nepřestřelí."""
    ts, ys = np.asarray(ts, float), np.asarray(ys, float); h = np.diff(ts)[:, None]; d = np.diff(ys, axis=0) / h; m = np.zeros_like(ys)
    if len(ts) > 2:
        a, b = d[:-1], d[1:]; w1, w2 = 2 * h[1:] + h[:-1], h[1:] + 2 * h[:-1]; ok = a * b > 0
        m[1:-1] = np.where(ok, (w1 + w2) / np.where(ok, w1 / np.where(ok, a, 1) + w2 / np.where(ok, b, 1), 1), 0)
    t = min(max(t, ts[0]), ts[-1]); i = min(int(np.searchsorted(ts, t, 'right')) - 1, len(ts) - 2); H = ts[i + 1] - ts[i]; u = (t - ts[i]) / H
    return (1 + 2 * u) * (1 - u) ** 2 * ys[i] + u * (1 - u) ** 2 * H * m[i] + u * u * (3 - 2 * u) * ys[i + 1] + u * u * (u - 1) * H * m[i + 1]


def curve(*keys):
    """Hodnota v čase z dvojic (čas, číslo nebo trojice)."""
    ts = [k[0] for k in keys]; ys = [np.atleast_1d(np.asarray(k[1], float)) for k in keys]
    def at(t): v = pchip(ts, ys, t); return float(v[0]) if len(v) == 1 else Vector(v)
    at.raw = lambda t: pchip(ts, ys, t); return at


class Body:
    """Kostra, na které se póza staví. Nástroje na končetiny jsou z people.py."""

    def __init__(self, rig, who):
        self.rig, self.who = rig, who; bones = rig.data.bones; self.names = [b.name for b in bones if b.name != 'Root']
        self.rest = {b.name: b.matrix_local.copy() for b in bones}; self.parent = {b.name: b.parent.name for b in bones if b.parent}; self.R = {b: m.to_3x3() for b, m in self.rest.items()}
        self.at = {b: m.to_translation() for b, m in self.rest.items()}
        cloth = next(o for o in rig.children if o.name.startswith('obleceni')); g = {x.index: x.name for x in cloth.vertex_groups}; self.sole = {'l': ([], []), 'r': ([], [])}
        for v in cloth.data.vertices:
            w = max(v.groups, key=lambda x: x.weight); n = g[w.group]
            if n[:-2] in ('foot', 'ball') and v.co.z < 0.05: self.sole[n[-1]][n.startswith('ball')].append(v.co - self.at[n])
        self.sole = {s: tuple(np.array(p) for p in ps) for s, ps in self.sole.items()}

    def __getitem__(self, b): return self.rig.pose.bones[b]

    def clear(self):
        for pb in self.rig.pose.bones: pb.matrix_basis = Matrix()
        bpy.context.view_layer.update()

    def pose(self):
        bpy.context.view_layer.update(); out = {b: self[b].matrix_basis.to_quaternion() for b in self.names if b != 'pelvis'}; m = self['pelvis'].matrix
        out['pelvis'] = (m.to_translation(), (m.to_3x3() @ self.R['pelvis'].inverted()).to_quaternion()); return out

    def put(self, p):
        loc, q = p['pelvis']; m = (q.to_matrix() @ self.R['pelvis']).to_4x4(); m.translation = loc
        self['pelvis'].matrix_basis = self.rest['pelvis'].inverted() @ m
        for b, q in p.items():
            if b != 'pelvis': self[b].matrix_basis = q.to_matrix().to_4x4()
        bpy.context.view_layer.update()

    def world(self, b): return self[b].matrix.to_3x3() @ self.R[b].inverted()

    def turn(self, b, **k): turn(self.rig, b, **k)

    def move(self, v): self['pelvis'].matrix = Matrix.Translation(v) @ self['pelvis'].matrix; bpy.context.view_layer.update()

    def soles(self): return [Vector(x) + self.at[f'{n}_{s}'] for s in 'lr' for n, ps in zip(('foot', 'ball'), self.sole[s]) for x in ps]

    def low(self, s, foot, ball):
        """Nejnižší bod podrážky proti kotníku pro dané natočení nohy a špičky."""
        F, B = np.array(foot), np.array(ball); j = np.array(foot @ (self.at[f'ball_{s}'] - self.at[f'foot_{s}'])); return min((self.sole[s][0] @ F.T)[:, 2].min(), (self.sole[s][1] @ B.T + j)[:, 2].min())

    def foot(self, s, ankle, foot, ball, knee=None):
        """Dotáhne nohu: kotník na místo, chodidlo a špička natočené, koleno ke svému směru."""
        k = self[f'calf_{s}'].head - (self[f'thigh_{s}'].head + self[f'calf_{s}'].tail) / 2
        pole = Vector(knee) if knee else self[f'calf_{s}'].head + (k.normalized() if k.length > 0.01 else self.world('pelvis') @ Vector((0, -1, 0))) * 0.6
        reach(self.rig, (f'thigh_{s}', f'calf_{s}'), ankle, pole)
        for b, r in ((f'foot_{s}', foot), (f'ball_{s}', ball)):
            m = (r @ self.R[b]).to_4x4(); bpy.context.view_layer.update(); m.translation = self[b].head; self[b].matrix = m
        bpy.context.view_layer.update()

    def plant(self, s, xy, yaw, lift=0.0, z=0.0, knee=None):
        """Postaví nohu na podlahu: `yaw` směr špičky ve stupních (kladně doleva), `lift` zvednutá pata, záporně zvednutá špička."""
        sole = self.at[f'ball_{s}'] - self.at[f'foot_{s}']; y0 = math.atan2(sole.x, -sole.y); Y = Matrix.Rotation(math.radians(yaw) - y0, 3, 'Z'); ax = Matrix.Rotation(math.radians(yaw), 3, 'Z') @ Vector((1, 0, 0))
        F = Matrix.Rotation(math.radians(lift), 3, ax) @ Y; B = Y if lift > 0 else F
        self.foot(s, Vector((*xy, z - self.low(s, F, B))), F, B, knee)

    def arm(self, s, wrist, elbow, fingers=None, normal=None, share=0.5):
        reach(self.rig, (f'upperarm_{s}', f'lowerarm_{s}'), wrist, elbow)
        if fingers: orient(self.rig, s, fingers, normal, share)

    def shoulder(self, s): return self[f'upperarm_{s}'].head.copy()


# ---------------------------------------------------------------- převod cizích pohybů

def load(name):
    """Pohyb z Mesh2Motion: matice kostí po snímcích, klidová póza a délka."""
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=os.path.join(SOURCE, name + '.glb')); new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == 'ARMATURE'); sc = bpy.context.scene; a, b = arm.animation_data.action.frame_range; fr = []
    for i in range(int(round(b - a)) + 1): sc.frame_set(int(a) + i); fr.append({p.name: arm.matrix_world @ p.matrix for p in arm.pose.bones})
    rest = {p.name: arm.matrix_world @ p.bone.matrix_local for p in arm.pose.bones}; act = arm.animation_data.action
    for o in new: bpy.data.objects.remove(o)
    bpy.data.actions.remove(act); return dict(frames=fr, rest=rest, time=(len(fr) - 1) / sc.render.fps)


def aims(at, side_of=lambda b: b[-1]):
    """Osy kostí klidové pózy podle kloubů: směr kosti a směr, kam se kloub ohýbá. Podle nich se vyrovná rozdíl mezi klidovými pózami."""
    out = {}
    for s, sx in (('l', 1), ('r', -1)):
        up, lo, h = (at[f'{b}_{s}'] for b in ('upperarm', 'lowerarm', 'hand')); bend = (lo - up).cross(h - lo)
        bend = bend.normalized() if bend.length > 1e-2 * (lo - up).length * (h - lo).length * 5 else Vector((0, 0, -sx))
        out[f'upperarm_{s}'], out[f'lowerarm_{s}'] = basis3(lo - up, bend), basis3(h - lo, bend)
        f = at[f'middle_01_{s}'] - h; n = f.cross(at[f'index_01_{s}'] - at[f'pinky_01_{s}']) * sx; out[f'hand_{s}'] = basis3(f, n)
        for k in ('index', 'middle', 'ring', 'pinky', 'thumb'):
            for i in (1, 2): out[f'{k}_0{i}_{s}'] = basis3(at[f'{k}_0{i + 1}_{s}'] - at[f'{k}_0{i}_{s}'], n)
            out[f'{k}_03_{s}'] = out[f'{k}_02_{s}']
        side = Vector((1, 0, 0)); out[f'thigh_{s}'] = basis3(at[f'calf_{s}'] - at[f'thigh_{s}'], side); out[f'calf_{s}'] = basis3(at[f'foot_{s}'] - at[f'calf_{s}'], side)
    return out


class Moves:
    """Cizí pohyb převedený na naši kostru, včetně polohy chodidel."""

    def __init__(self, body, name):
        self.b, self.src = body, load(name); self.time = self.src['time']; rest = self.src['rest']; sat = {k: m.to_translation() for k, m in rest.items()}
        S, T = aims(sat), aims(body.at); self.fix = {k: S[k] @ T[k].transposed() for k in S}; self.back = {k: m.to_3x3().normalized().inverted() for k, m in rest.items()}
        self.scale = (body.at['thigh_l'].z - body.at['foot_l'].z) / (sat['thigh_l'].z - sat['foot_l'].z); self.sat = sat

    def turned(self, i):
        """Natočení kostí proti klidové póze ve snímku `i` (smí být i mezi snímky)."""
        f = self.src['frames']; a = min(int(i), len(f) - 1); c = min(a + 1, len(f) - 1); t = i - a
        q = {k: (f[a][k].to_3x3().normalized() @ self.back[k]).to_quaternion().slerp((f[c][k].to_3x3().normalized() @ self.back[k]).to_quaternion(), t).to_matrix() for k in self.b.names}
        return q, {k: f[a][k].to_translation().lerp(f[c][k].to_translation(), t) for k in ('pelvis', 'foot_l', 'foot_r')}

    def pose(self, u):
        """Póza v podílu délky `u` a k ní cíle obou nohou."""
        q, at = self.turned(u * (len(self.src['frames']) - 1)); b = self.b; W = {k: q[k] @ self.fix.get(k, Matrix.Identity(3)) for k in b.names}; out = {}
        for k in b.names:
            if k == 'pelvis': out[k] = (b.at[k] + (at[k] - self.sat[k]) * self.scale, W[k].to_quaternion()); continue
            p = b.parent[k]; out[k] = ((W[p] @ b.R[p] @ b.R[p].inverted() @ b.R[k]).inverted() @ W[k] @ b.R[k]).to_quaternion()
        feet = {}
        for s in 'lr':
            a = (at[f'foot_{s}'] - self.sat[f'foot_{s}']) * self.scale; a.x = at[f'foot_{s}'].x * self.scale; a.y = at[f'foot_{s}'].y * self.scale; a.z += b.at[f'foot_{s}'].z; feet[s] = (a, W[f'foot_{s}'], W[f'ball_{s}'])
        return out, feet


# ---------------------------------------------------------------- stavební kameny pohybů

SX = {'l': 1, 'r': -1}
HANG = dict(wrist=(0.075, -0.075, -0.485), elbow=(0.5, 0.8, -0.3), fingers=(-0.08, -0.22, -1), normal=(-1, 0.25, 0), curl=(14, 17, 19, 21), thumb=(4, 8), tuck=0.45)
REST = {**HANG, 'wrist': (0.075, -0.063, -0.485), 'curl': (18, 21, 23, 24)}     # pravá ruka na začátku `stoji`, z ní vycházejí gesta
WAVE = dict(wrist=(0.21, -0.21, -0.02), elbow=(0.43, 0.37, -0.47), fingers=(0.16, -0.10, 0.98), normal=(-0.10, -0.98, -0.05), curl=(9, 5, 9, 15), thumb=(-6, 4), tuck=0.10)
LAP = dict(wrist=(-0.045, -0.29, -0.40), elbow=(0.62, 0.45, -0.45), fingers=(-0.38, -0.92, -0.16), normal=(0.10, -0.22, -1), curl=(14, 16, 18, 20), thumb=(4, 8), tuck=0.35)


def tuck(b, s, k):
    """Přitáhne palec k ukazováčku, v klidové póze kostry trčí do strany."""
    d = (b[f'thumb_01_{s}'].tail - b[f'thumb_01_{s}'].head).normalized(); aim(b.rig, f'thumb_01_{s}', d.lerp(palm(b.rig, s).col[0], k))


def hand(b, s, h, about=None):
    """Postaví ruku podle popisu: zápěstí a loket proti rameni, prsty a dlaň ve směrech pro levou ruku (pravá je zrcadlo)."""
    m = Matrix.Diagonal((SX[s], 1, 1)); at = about or b.shoulder(s); v = lambda k: m @ Vector(h[k])
    b.arm(s, at + v('wrist'), at + v('elbow'), v('fingers'), v('normal'), h.get('share', 0.5)); curl(b.rig, s, h['curl'], h['thumb'], h.get('first', 0.8)); tuck(b, s, h['tuck'])


def between(*keys):
    """Popis ruky v čase z dvojic (čas, popis)."""
    parts = {k: curve(*((t, h[k]) for t, h in keys)) for k in keys[0][1]}
    return lambda t: {k: f(t) for k, f in parts.items()}


def step_to(a, c, t0, t1, high=0.07):
    """Krok nohy z místa na místo: (x, y, směr špičky, zvednutá pata)."""
    def at(t):
        u = min(1, max(0, (t - t0) / (t1 - t0))); k = step(0, 1, u); x, y, yaw, lift = (p + (q - p) * k for p, q in zip(a, c)); air = math.sin(math.pi * u)
        return (x, y), yaw, lift + 16 * air * (1 - u), high * air
    return at


def shifted(p, m):
    """Celá póza posunutá a otočená maticí `m`."""
    loc, q = p['pelvis']; return {**p, 'pelvis': (m @ loc, m.to_quaternion() @ q)}


def place(x, y, yaw=0.0): return Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.radians(yaw), 4, 'Z')


def warp(p, a0, a1, z0, z1, w):
    """Dorovná převzatou pózu tak, aby začínala a končila přesně v našich pózách. `a` jsou krajní pózy zdroje, `z` naše."""
    out = {}
    for k, v in p.items():
        q0, q1, s0, s1, q = ((x[k][1] if k == 'pelvis' else x[k]) for x in (z0, z1, a0, a1, p)); r = (q0 @ s0.inverted()).slerp(q1 @ s1.inverted(), w) @ q
        out[k] = (v[0] + (z0[k][0] - a0[k][0]).lerp(z1[k][0] - a1[k][0], w), r) if k == 'pelvis' else r
    return out


# ---------------------------------------------------------------- stání a chůze

STANCE = {'l': (0.100, -0.030, 13, 0), 'r': (-0.115, 0.045, -15, 0)}


def upright(b, x=0.012, breath=0.0, look=0.0, nod=0.0, sway=0.0):
    """Uvolněný postoj: váha víc na levé noze, pánev i ramena trochu nakřivo."""
    b.clear(); b.move(Vector((x, 0.012, -0.010 - 0.002 * abs(sway)))); b.turn('pelvis', y=-1.6 - sway, z=2, x=1); b.turn('spine_01', y=1.2 + sway * 0.7, x=-1); b.turn('spine_02', y=0.8, x=0.6 - 0.5 * breath, z=-1.5); b.turn('spine_03', x=1.0 - 0.7 * breath, z=-1)
    b.turn('neck_01', x=1 + 0.5 * breath + nod * 0.4, z=look * 0.4); b.turn('head', x=-1 + nod * 0.6, y=0.8, z=look * 0.6)
    for s in 'lr': b.turn(f'clavicle_{s}', y=SX[s] * (2.0 - 1.2 * breath))


def feet(b, spots=STANCE):
    for s, (x, y, yaw, lift) in spots.items(): b.plant(s, (x, y), yaw, lift)


def stand(b, t=0.0, T=7.0, arms='lr'):
    """Stojí, dýchá, přenáší váhu a rozhlíží se. Smyčka dlouhá T sekund."""
    a = 2 * math.pi * t / T; breath = 0.5 - 0.5 * math.cos(2 * a); w = math.sin(a)
    upright(b, 0.012 + 0.010 * w, breath, look=5 * math.sin(a + 0.6) - 5 * math.sin(0.6) + 2.5 * math.sin(2 * a), nod=1.2 * math.sin(2 * a), sway=0.9 * w); feet(b)
    for s in arms:
        d = 0.007 * math.sin(a - 0.7) + 0.007 * math.sin(0.7); hand(b, s, {**HANG, 'wrist': (0.075 + 0.004 * breath, -0.075 - SX[s] * 0.012 + d, -0.485), 'curl': (12, 15, 18, 20) if s == 'l' else (18, 21, 23, 24)})


def walk(b, speed, name='walk-relaxed'):
    """Chůze na místě. Noha na zemi jede dozadu přesně danou rychlostí, takže při posunu postavy nikdy neklouže."""
    m = Moves(b, name); n = 200; raw = [m.pose(i / n) for i in range(n)]; path = {}; strides = []
    for s in 'lr':
        A = np.array([f[s][0] for _, f in raw]); low = np.array([f[s][0].z + b.low(s, f[s][1], f[s][2]) for _, f in raw]); toe = np.array([f[s][0] + f[s][1] @ (b.at[f'ball_{s}'] - b.at[f'foot_{s}']) for _, f in raw])
        back = np.roll(toe[:, 1], -2) - np.roll(toe[:, 1], 2); on = (low < 0.022) & (back > 0); i0 = next(i for i in range(n) if on[i] and not on[i - 1]); L = next(k for k in range(n) if not on[(i0 + k) % n]); path[s] = A, low, toe, i0, L
        idx = np.array([(i0 + k) % n for k in range(L)]); mid = slice(L // 6, -L // 4); strides.append(np.polyfit(np.arange(L)[mid] / n, toe[idx, 1][mid], 1)[0])
    # Předloha dělá na naši postavu moc dlouhé kroky, zkrácením se srovná kmitočet i houpání.
    for A, _, toe, _, _ in path.values(): A[:, 1] = 0.94 * A[:, 1] + 0.001; toe[:, 1] = 0.94 * toe[:, 1] + 0.001
    stride = 0.94 * float(np.mean(strides)); T = stride / speed; count = round(T * FPS); T = count / FPS; stride = speed * T; goal = {}
    for s, (A, low, toe, i0, L) in path.items():
        # Pevně na zemi stojí to místo podrážky, které se jí zrovna dotýká: nejdřív pata, pak bříško a nakonec špička.
        sole = [np.vstack((b.sole[s][0] @ np.array(f[s][1]).T, b.sole[s][1] @ np.array(f[s][2]).T + np.array(f[s][1] @ (b.at[f'ball_{s}'] - b.at[f'foot_{s}'])))) + a for (_, f), a in zip(raw, A)]
        idx = np.array([(i0 + k) % n for k in range(L)]); fix = np.zeros((n, 3)); fix[idx, 2] = -low[idx]
        for i, j in zip(idx, idx[1:]):
            w = np.exp(-(sole[i][:, 2] - sole[i][:, 2].min() + sole[j][:, 2] - sole[j][:, 2].min()) / 0.001); fix[j, :2] = fix[i, :2] + (0, stride / n) - w @ (sole[j] - sole[i])[:, :2] / w.sum()
        fix[idx, :2] -= fix[idx, :2].mean(0)
        a, c = fix[idx[-1]].copy(), fix[idx[0]].copy()
        for k in range(n - L): j = (i0 + L + k) % n; fix[j] = a + (c - a) * step(0, 1, (k + 1) / (n - L + 1)); fix[j, 2] = max(fix[j, 2], 0.004 - low[j]) + 0.012 * math.sin(math.pi * (k + 1) / (n - L + 1))
        goal[s] = A + fix; print('chůze', s, 'na zemi %.0f %% kroku, oprava polohy nejvýš %.3f m, výšky %.3f m' % (100 * L / n, np.abs(fix[idx, :2]).max(), np.abs(fix[idx, 2]).max()))
    # Pánev co nejvýš, kam obě nohy dosáhnou: předloha chodí v pokrčených kolenou a na naší postavě to vypadá, že se plíží.
    room = np.full(n, 0.022)
    for s in 'lr':
        leg = 0.992 * ((b.at[f'calf_{s}'] - b.at[f'thigh_{s}']).length + (b.at[f'foot_{s}'] - b.at[f'calf_{s}']).length)
        for j, (p, _) in enumerate(raw):
            loc, q = p['pelvis']; d = loc + q @ (b.at[f'thigh_{s}'] - b.at['pelvis']) - Vector(goal[s][j]); room[j] = min(room[j], math.sqrt(leg * leg - d.x * d.x - d.y * d.y) - d.z)
    k = np.exp(-0.5 * (np.arange(-24, 25) / 9) ** 2); k /= k.sum(); low = np.array([np.roll(room, i)[range(n)] for i in range(-12, 13)]).min(0); rise = np.convolve(np.concatenate([low[-24:], low, low[:24]]), k, 'valid')
    raw = [({**p, 'pelvis': (p['pelvis'][0] + Vector((0, 0, r)), p['pelvis'][1])}, f) for (p, f), r in zip(raw, rise)]
    print('chůze: délka cyklu', round(T, 3), 's, rychlost', speed, 'm/s, dvojkrok', round(stride, 3), 'm, pánev výš o %.3f až %.3f m' % (rise.min(), rise.max())); return T, count, raw, goal


def walking(b, W, i):
    """Póza chůze v kroku `i` z `count`."""
    T, count, raw, goal = W; x = i / count * len(raw); j = int(x) % len(raw); k = (j + 1) % len(raw); w = x - int(x); (p, f), (q, g) = raw[j], raw[k]; b.put(lerp(p, q, w)); b.turn('pelvis', x=-2); b.turn('neck_01', x=1); b.turn('head', x=1)
    for s in 'lr': curl(b.rig, s, HANG['curl'], HANG['thumb']); tuck(b, s, HANG['tuck'])
    for s in 'lr': b.foot(s, Vector(goal[s][j]).lerp(goal[s][k], w), *(f[s][m].to_quaternion().slerp(g[s][m].to_quaternion(), w).to_matrix() for m in (1, 2)))


# ---------------------------------------------------------------- sezení

SIT = {'l': (0.175, -0.37, 10, 0), 'r': (-0.165, -0.27, -8, 12)}


def seated(b, t=0.0, T=6.0, hands=True, soft=0.0):
    """Sedí opřený, ruce na stehnech, dýchá."""
    a = 2 * math.pi * t / T; breath = 0.5 - 0.5 * math.cos(2 * a); b.clear(); b.move(Vector((0, 0.045, 0.575 + soft - b.at['thigh_l'].z))); b.turn('pelvis', x=-7); b.turn('spine_01', x=1); b.turn('spine_02', x=4 - 0.6 * breath); b.turn('spine_03', x=5 - 0.9 * breath, z=-1.5)
    b.turn('neck_01', x=2 + 0.6 * breath, z=-2 + 2 * math.sin(a)); b.turn('head', x=-4 + 1.0 * math.sin(2 * a), z=-3 + 3 * math.sin(a), y=1)
    for s, (x, y, yaw, lift) in SIT.items(): b.plant(s, (x, y), yaw, lift, knee=(SX[s] * 0.21, -1.3, 0.9))
    if hands:
        for s in 'lr': hand(b, s, {**LAP, 'wrist': (-0.045, -0.29 - SX[s] * 0.018, -0.40)}, about=Vector((SX[s] * 0.215, 0.02, 1.095 + soft)))


def typing(b, base, keys, t, T=6.0):
    """Píše: zápěstí se posouvají po klávesnici, prsty ťukají, hlava občas sklouzne z monitoru na ruce."""
    a = 2 * math.pi * t / T; breath = 0.5 - 0.5 * math.cos(2 * a); b.put(base); glance = max(0, math.sin(a - 0.4)) ** 6
    b.turn('spine_03', x=-0.6 * breath); b.turn('neck_01', x=0.4 * breath + 2 * glance, z=1.2 * math.sin(a)); b.turn('head', x=5 * glance + 0.7 * math.sin(3 * a), z=2.0 * math.sin(a + 0.5) + 4 * glance)
    for s in 'lr':
        w, F, N = keys[s]; k = 0 if s == 'l' else 2.1; dx = 0.013 * math.sin(2 * a + k) + 0.008 * math.sin(5 * a + 2 * k); dy = 0.007 * math.sin(3 * a + k); up = 0.003 + 0.003 * math.sin(7 * a + k)
        b.arm(s, w + Vector((dx, dy, up)), (SX[s] * 0.62, 0.25, 0.62), F, N)
        # Každý prst ťuká v jinou dobu, ale vždycky se vejde do smyčky celým počtem úderů.
        tap = [max(0, math.sin(n * a + p + k)) ** 5 for n, p in ((17, 0.0), (14, 1.7), (19, 3.1), (11, 4.6))]; curl(b.rig, s, [c + 11 * x - 4 for c, x in zip((20, 24, 25, 22), tap)], thumb=(4, 8 + 8 * max(0, math.sin(9 * a + k)) ** 6))


def at_desk(b):
    """Póza u klávesnice z people.sit, tedy stejná jako na schváleném obrázku."""
    import room
    p = room.S['postavy']['hrac']; world = Matrix.Translation((p['x'], p['y'], 0)) @ Matrix.Rotation(math.radians(p['otoceni']) + math.pi, 4, 'Z'); b.clear()
    sit(b.rig, b.soles(), [world.inverted() @ k for k in on_keys(room.S)]); b.turn('neck_01', x=2); b.turn('head', x=1)
    for s, (x, y, yaw, lift) in SIT.items(): b.plant(s, (x, y), yaw, lift, knee=(SX[s] * 0.21, -1.3, 0.9))
    out = {}
    for s in 'lr': m = palm(b.rig, s); out[s] = b[f'hand_{s}'].head.copy(), m.col[0].copy(), m.col[2].copy()
    return b.pose(), out


def lower(b, name, first, last, spots, path, clock, T, calm=0.0):
    """Sedání a vstávání: trup a ruce podle převzatého pohybu, dorovnané na naše krajní pózy, pánev po vlastní dráze, nohy vlastními kroky.
    `calm` ubírá na rozmachu předlohy."""
    m = Moves(b, name); a0, a1 = m.pose(0)[0], m.pose(1)[0]; n = round(T * FPS); out = []
    for i in range(n + 1):
        t = i / FPS; u = clock(t); w = step(0, 1, u); p = lerp(warp(m.pose(u)[0], a0, a1, first, last, w), lerp(first, last, w), calm); q = lerp(first, last, w); p.update({k: q[k] for k in q if k.startswith(FINGERS)}); p['pelvis'] = (path(t), p['pelvis'][1]); b.put(p)
        for s in 'lr': xy, yaw, lift, z = spots[s](t); b.plant(s, xy, yaw, lift, z)
        out.append(b.pose())
    out[0], out[-1] = first, last; return out


def settle(frames, first, last, k=5):
    """Krajní snímky dotáhne přesně do daných póz, aby smyčky navazovaly beze skoku."""
    n = len(frames) - 1; return [lerp(first, lerp(last, f, step(0, k, n - i)), step(0, k, i)) for i, f in enumerate(frames)]


def sitting_down(b, up, down, at=SEAT, seat=SIT, soft=0.0):
    """Sedání v souřadnicích sedadla: začíná `at` metrů před ním, dvakrát ucouvne a dosedne."""
    first = shifted(up, place(0, -at)); A = {s: (x, y - at, yaw, lift) for s, (x, y, yaw, lift) in STANCE.items()}; z0, z1 = first['pelvis'][0], down['pelvis'][0]; T = 2.2
    path = curve((0, z0), (0.35, (z0.x - 0.03, z0.y + 0.09, z0.z - 0.012)), (0.75, (0.01, -0.33, z0.z - 0.035)), (1.10, (0.0, -0.20, 0.84 + soft)), (1.45, (0.0, -0.035, 0.68 + soft)), (1.75, (0, z1.y - 0.012, z1.z - 0.010)), (1.95, (0, z1.y, z1.z + 0.004)), (T, z1))
    return settle(lower(b, 'sitting-enter', first, down, {'l': step_to(A['l'], seat['l'], 0.44, 0.84), 'r': step_to(A['r'], seat['r'], 0.04, 0.44)}, path, curve((0, 0), (0.5, 0.10), (0.9, 0.36), (1.45, 0.66), (2.05, 1), (T, 1)), T), first, down)


def standing_up(b, down, up, at=SEAT, seat=SIT, soft=0.0):
    """Vstávání: předklon, zvednutí a dva kroky od sedadla."""
    last = shifted(up, place(0, -at)); A = {s: (x, y - at, yaw, lift) for s, (x, y, yaw, lift) in STANCE.items()}; z0, z1 = down['pelvis'][0], last['pelvis'][0]; T = 2.0
    path = curve((0, z0), (0.25, (0, z0.y - 0.015, z0.z + 0.003)), (0.55, (0, -0.07, z0.z + 0.055)), (0.90, (0, -0.27, 0.83 + soft)), (1.20, (0.02, -0.37, z1.z - 0.030)), (1.60, (0.0, -0.52, z1.z - 0.012)), (T, z1))
    return settle(lower(b, 'sitting-exit', down, last, {'l': step_to(seat['l'], A['l'], 1.03, 1.45), 'r': step_to(seat['r'], A['r'], 1.45, 1.87)}, path, curve((0, 0), (0.45, 0.33), (0.9, 0.62), (1.35, 0.86), (T, 1)), T, calm=0.35), down, last)


# ---------------------------------------------------------------- postel

LIE = 0.660                             # povrch peřiny v místě, kde se leží (změřeno v byt.blend)
rot = lambda axis, deg: Matrix.Rotation(math.radians(deg), 3, axis)


def turning(*keys):
    """Natočení v čase z dvojic (čas, matice)."""
    qs = [m.to_quaternion() for _, m in keys]
    for a, c in zip(qs, qs[1:]):
        if a.dot(c) < 0: c.negate()
    f = curve(*((t, tuple(q)) for (t, _), q in zip(keys, qs))); return lambda t: Quaternion(tuple(f.raw(t))).normalized()


class Bed:
    """Cesta ze stoje u postele do lehu: dosednout na hranu, opřít se o pravý loket, zvednout nohy a položit se na záda.
    Souřadnice jsou od středu postele, hlava k +Y. Vstává se stejnou cestou pozpátku."""

    def __init__(self, b, up):
        self.b, self.start = b, shifted(up, place(*BED, -90)); b.put(self.start); S = lambda o: b[o].head.copy(); hips = (S('thigh_l') + S('thigh_r')) / 2
        self.hips = curve((0, hips), (0.10, hips + Vector((0.05, 0, -0.05))), (0.20, (-0.70, -0.05, 0.80)), (0.29, (-0.60, -0.04, 0.715)), (0.42, (-0.575, -0.01, 0.725)), (0.60, (-0.47, 0.01, 0.745)), (0.78, (-0.385, 0.01, 0.755)), (0.90, (-0.37, 0.01, LIE + 0.092)), (1, (-0.37, 0.01, LIE + 0.092)))
        E, L = rot('Z', -90), rot('X', -90); mid = lambda k: E.to_quaternion().slerp(L.to_quaternion(), k).to_matrix()
        self.pelvis = turning((0, self.start['pelvis'][1].to_matrix()), (0.12, E @ rot('X', 24)), (0.20, E @ rot('X', 26)), (0.30, E @ rot('X', -4)), (0.42, mid(0.16)), (0.56, mid(0.45)), (0.72, mid(0.80)), (0.86, mid(0.97)), (1, L))
        self.bend = curve((0, 0), (0.18, 9), (0.30, 3), (0.45, 7), (0.60, 13), (0.76, 8), (0.90, 1), (1, 0.5)); self.neck = curve((0, 0), (0.18, -6), (0.32, 4), (0.58, 15), (0.78, 13), (0.92, 10), (1, 9))
        self.legs, self.toes = {}, {}
        for s, late in (('l', 0), ('r', 0.075)):
            a = S(f'foot_{s}'); yaw = STANCE[s][2] - 90; end = Vector((-0.27, -0.835, LIE + 0.085) if s == 'l' else (-0.46, -0.80, LIE + 0.085)); d = late
            self.legs[s] = curve((0, a), (0.36 + d, a), (0.385 + d, a + Vector((0, -0.01, 0.05))), (0.45 + d, (-0.93, -0.36, 0.34)), (0.55 + d, (-0.80, -0.66, 0.74)), (0.66 + d, (-0.52 - 0.8 * d, -0.80, 0.85)), (0.78 + d, end + Vector((0, 0.03, 0.02))), (0.86 + d, end), (1, end))
            self.toes[s] = turning((0, rot('Z', yaw)), (0.36 + d, rot('Z', yaw)), (0.47 + d, rot('Z', -62) @ rot('X', 22)), (0.60 + d, rot('Z', -22) @ rot('X', -30)), (0.78 + d, rot('Y', SX[s] * 14) @ rot('X', -58)), (1, rot('Y', SX[s] * 24) @ rot('X', -60)))
        lie_r = dict(wrist=(-0.40, 0.225, LIE + 0.295), elbow=(-0.95, 0.10, 0.60), fingers=(0.93, -0.30, 0.02), normal=(-0.05, -0.12, -1), curl=(14, 15, 17, 20), thumb=(2, 6)); lie_l = dict(wrist=(0.035, -0.02, LIE + 0.055), elbow=(0.30, 0.40, 0.90), fingers=(0.20, -0.97, -0.06), normal=(0.0, -0.05, -1), curl=(16, 20, 23, 26), thumb=(6, 10))
        edge = lambda y: dict(wrist=(-0.655, y, 0.735), elbow=(-0.20, y * 1.6, 1.05), fingers=(-0.93, 0.0, -0.36), normal=(-0.33, 0, -0.94), curl=(10, 12, 14, 16), thumb=(0, 4)); knee = lambda y: dict(wrist=(-0.93, y, 0.76), elbow=(-0.55, y * 3, 1.0), fingers=(-0.92, 0, -0.38), normal=(-0.38, 0, -0.92), curl=(12, 14, 16, 18), thumb=(2, 6))
        prop = dict(wrist=(-0.62, 0.36, 0.715), elbow=(-0.45, 0.90, 0.72), fingers=(-0.90, 0.35, -0.10), normal=(-0.05, 0, -1), curl=(10, 12, 14, 16), thumb=(0, 4)); over = dict(wrist=(-0.42, -0.24, 0.98), elbow=(-0.1, 0.05, 0.85), fingers=(-0.35, -0.85, -0.2), normal=(0.1, -0.1, -1), curl=(14, 16, 18, 20), thumb=(4, 8))
        self.hands = {'r': between((0.18, knee(0.13)), (0.29, edge(0.24)), (0.40, edge(0.29)), (0.54, prop), (0.68, prop), (0.86, lie_r), (1, lie_r)), 'l': between((0.18, knee(-0.17)), (0.29, edge(-0.29)), (0.42, edge(-0.26)), (0.60, over), (0.84, lie_l), (1, lie_l))}

    def at(self, u, breath=0.0):
        b = self.b; b.clear(); q = self.pelvis(u); m = (q.to_matrix() @ b.R['pelvis']).to_4x4(); m.translation = b.at['pelvis']; b['pelvis'].matrix = m; bpy.context.view_layer.update()
        b.move(self.hips(u) - (b['thigh_l'].head + b['thigh_r'].head) / 2); side = q @ Vector((1, 0, 0)); n, h = self.bend(u), self.neck(u)
        def flex(bone, deg): swing(b[bone], Quaternion(side, math.radians(deg)))
        flex('spine_01', n * 0.7); flex('spine_02', n + 0.9 * breath); flex('spine_03', n * 0.8 - 1.6 * breath); flex('neck_01', h * 0.8 + 0.7 * breath); flex('head', h * 0.6)
        swing(b['head'], Quaternion(q @ Vector((0, 0, 1)), math.radians(-14 * step(0.85, 1, u))))
        for s in 'lr': b.foot(s, self.legs[s](u), self.toes[s](u).to_matrix(), self.toes[s](u).to_matrix())
        for s in 'lr':
            h = self.hands[s](max(u, 0.18)); w = h['wrist'] + Vector((0, 0, 0.011 * breath if s == 'r' and u > 0.99 else 0)); b.arm(s, w, h['elbow'], h['fingers'], h['normal']); curl(b.rig, s, h['curl'], h['thumb']); tuck(b, s, 0.35)
        if u > 0.18: return b.pose()
        b.put(lerp(self.start, b.pose(), step(0.02, 0.18, u)))
        for s in 'lr': b.foot(s, self.legs[s](u), self.toes[s](u).to_matrix(), self.toes[s](u).to_matrix())
        return b.pose()


# ---------------------------------------------------------------- ruce ve stoje

GRAB = {**HANG, 'wrist': (0.03, -0.44, -0.26), 'elbow': (0.35, 0.35, -0.6), 'fingers': (-0.10, -0.98, -0.10), 'normal': (-0.86, 0, -0.5), 'curl': (10, 11, 12, 14), 'thumb': (-4, 2)}
HOLD = {**HANG, 'wrist': (-0.06, -0.25, -0.24), 'elbow': (0.30, 0.25, -0.6), 'fingers': (-0.42, -0.86, 0.28), 'normal': (-0.70, 0.35, -0.55), 'curl': (34, 36, 38, 40), 'thumb': (10, 16)}
BITE = {**HANG, 'wrist': (-0.083, -0.325, -0.023), 'elbow': (0.42, -0.02, -0.45), 'fingers': (-0.42, 0.60, 0.68), 'normal': (-0.62, 0.35, -0.60), 'curl': (34, 36, 38, 40), 'thumb': (10, 16)}
EAR = dict(wrist=(-0.059, -0.028, -0.112), elbow=(-0.42, -0.02, -0.55), fingers=(0.18, 0.30, 0.94), normal=(0.96, 0.16, -0.20), curl=(30, 30, 32, 36), thumb=(6, 10))


def tray(b, out=0.0):
    """Levá ruka nese krabici od pizzy jako na schváleném obrázku. `out` ji podává dopředu."""
    c = Vector((0.262, -0.225, 1.045)) + Vector((-0.10, -0.26, 0.05)) * out + b.shoulder('l') - b.carry; b.arm('l', c, c + Vector((0.36, 0.67, -0.195)), (-0.50, -0.86, 0.04), (-0.10, 0.02, 1)); curl(b.rig, 'l', (8, 8, 9, 10), first=0.4)
    aim(b.rig, 'thumb_01_l', (0.08, -0.38, 0.92)); aim(b.rig, 'thumb_02_l', (-0.14, -0.30, 0.94)); aim(b.rig, 'thumb_03_l', (-0.82, -0.52, -0.10))


def gesture(b, T, right, lean=None, nod=None, look=None, box=None):
    """Jednorázový pohyb pravé ruky ve stoje, začíná i končí v klidném postoji."""
    out = []; lean, nod, look = (f or (lambda t: 0.0) for f in (lean, nod, look))
    for i in range(round(T * FPS) + 1):
        t = i / FPS; stand(b, 0, arms='l'); b.turn('spine_01', x=lean(t) * 0.35); b.turn('spine_02', x=lean(t) * 0.4, z=lean(t) * 0.25); b.turn('spine_03', x=lean(t) * 0.25, z=lean(t) * 0.25); b.turn('neck_01', x=nod(t) * 0.4, z=look(t) * 0.4); b.turn('head', x=nod(t) * 0.6, z=look(t) * 0.6)
        hand(b, 'l', {**HANG, 'wrist': (0.075, -0.087, -0.485)}) if box is None else tray(b, box(t)); hand(b, 'r', right(t)); out.append(b.pose())
    return out


def waving(b, box=None):
    """Zvedne pravou dlaň, třikrát zamává předloktím a spustí ji."""
    f = between((0, REST), (0.12, REST), (0.55, WAVE), (1.75, WAVE), (2.35, REST), (2.5, REST)); swing_ = curve((0.45, 0), (0.7, 1), (1.6, 1), (1.85, 0))
    def right(t): h = f(t); a = swing_(t) * math.sin(2 * math.pi * 1.9 * (t - 0.45)); return {**h, 'wrist': h['wrist'] + Vector((0.055 * a, 0, -0.012 * a * a)), 'fingers': h['fingers'] + Vector((0.24 * a, 0, 0))}
    return gesture(b, 2.5, right, nod=curve((0, 0), (0.6, -2), (1.0, 3), (1.4, -1), (2.5, 0)), look=curve((0, 0), (0.5, -4), (1.8, -4), (2.5, 0)), box=box)


# ---------------------------------------------------------------- seznam pohybů

TORSO = ('spine', 'neck', 'head', 'clavicle', 'upperarm', 'lowerarm', 'hand', *FINGERS)


def talking(b, base, src, name, phone):
    """Mluví: ruce z převzatého pohybu, trup a hlava zčásti (předloha se dost hrbí), nohy a pánev z našeho postoje. S telefonem drží pravou ruku u ucha."""
    def pose(t):
        p = src.pose(t / src.time)[0]; b.put({k: (v.slerp(p[k], 0.35 if k.startswith('spine') else 0.6 if k.startswith(('neck', 'head')) else 1) if k.startswith(TORSO) else v) for k, v in base(t).items()})
        if phone:
            H = b['head'].matrix @ b.rest['head'].inverted(); R = H.to_3x3(); ear = H @ (b.at['head'] + Vector((-0.078, -0.020, 0.045))); f = {k: R @ Vector(EAR[k]) for k in ('wrist', 'fingers', 'normal')}
            b.arm('r', ear + f['wrist'], b.shoulder('r') + Vector(EAR['elbow']), f['fingers'], f['normal']); curl(b.rig, 'r', EAR['curl'], EAR['thumb'])
    return pose


def loop(b, T, pose):
    out = []
    for i in range(round(T * FPS)):
        pose(i / FPS); out.append(b.pose())
    return out + [out[0]]


def moves(rig, who, speed):
    """Všechny pohyby postavy: jméno → (snímky, dráha kosti Root, smyčka)."""
    b = Body(rig, who); out = {}; still = lambda n: [Matrix()] * n
    def add(name, frames, root=None): out[name] = frames, root or still(len(frames)); print(who, name, round((len(frames) - 1) / FPS, 2), 's', flush=True)
    def ride(n, m): return [Matrix.Translation(m.to_translation() * step(0, 1, i / (n - 1))) @ Matrix.Rotation(m.to_euler().z * step(0, 1, i / (n - 1)), 4, 'Z') for i in range(n)]
    stand(b); up = b.pose(); add('stoji', loop(b, 7.0, lambda t: stand(b, t)))
    W = walk(b, speed); f = []
    for i in range(W[1]): walking(b, W, i); f.append(b.pose())
    add('jde', f + [f[0]])
    if who == 'hrac':
        seated(b); down = b.pose(); add('sedi', loop(b, 6.0, lambda t: seated(b, t)))
        f = [shifted(p, place(0, SEAT)) for p in sitting_down(b, up, down)]; add('sedni', f, ride(len(f), place(0, SEAT)))
        f = standing_up(b, down, up); add('vstan', f, ride(len(f), place(0, -SEAT)))
        desk, keys = at_desk(b); typing(b, desk, keys, 0); first = b.pose(); add('pise', loop(b, 6.0, lambda t: typing(b, desk, keys, t)))
        # Ruce mezi stehny a klávesnicí musí přes hranu stolu, proto vlastní krátký přechod.
        f = []
        for i in range(19):
            t = i / 18; b.put(lerp(down, first, step(0.05, 1, t)))
            for s in 'lr':
                w, F, N = keys[s]; w0 = Vector((SX[s] * 0.17, -0.27 - SX[s] * 0.018, 0.695)); w1 = w + Vector((0, 0, 0.004)); u = step(0, 1, t); q = w0.lerp(w1, u) + Vector((0, 0.05 * math.sin(math.pi * u), 0.10 * math.sin(math.pi * u ** 0.8)))
                b.arm(s, q, (SX[s] * 0.62, 0.30, 0.62), Vector((-SX[s] * 0.38, -0.92, -0.16)).lerp(F, u), Vector((SX[s] * 0.10, -0.22, -1)).lerp(N, u))
            f.append(b.pose())
        add('k_psani', settle(f, down, first, 3))
        bed = Bed(b, up); n = round(4.2 * FPS); clock = curve((0, 0), (1.1, 0.30), (1.5, 0.40), (3.5, 0.93), (4.2, 1)); f = [bed.at(clock(i / FPS)) for i in range(n + 1)]
        # Uzel postavy jede od místa u postele do jejího středu a otočí se podél ní.
        go = place(*BED, -90); back = go.inverted(); add('lehni', [shifted(p, back) for p in f], ride(n + 1, back))
        add('lezi', loop(b, 5.0, lambda t: b.put(bed.at(1, 0.5 - 0.5 * math.cos(2 * math.pi * t / 5.0)))))
        n = round(3.6 * FPS); clock = curve((0, 1), (0.4, 0.93), (1.9, 0.42), (2.35, 0.30), (3.6, 0)); add('vstan_z_postele', [bed.at(clock(i / FPS)) for i in range(n + 1)], ride(n + 1, go))
    else:
        b.clear(); carry(rig, b.soles()); b.carry = b.shoulder('l'); no = lambda t: 0.0
        def boxed(t): stand(b, t, arms='r'); tray(b)
        boxed(0); add('stoji_pizza', loop(b, 7.0, boxed)); f = []
        for i in range(W[1]): walking(b, W, i); tray(b); f.append(b.pose())
        add('jde_pizza', f + [f[0]]); add('mava_pizza', waving(b, no))
        give = curve((0, 0), (0.15, 0), (0.9, 1), (1.6, 1)); add('dava', gesture(b, 1.6, lambda t: REST, lean=lambda t: 9 * give(t), nod=lambda t: 2 * give(t), box=give))
    add('mava', waving(b))
    add('bere', gesture(b, 1.8, between((0, REST), (0.1, REST), (0.7, GRAB), (0.95, {**GRAB, 'curl': (40, 42, 44, 46), 'thumb': (10, 16)}), (1.35, {**HOLD, 'wrist': (0.0, -0.22, -0.34)}), (1.8, REST)), lean=curve((0, 0), (0.7, 11), (0.95, 11), (1.5, 0), (1.8, 0)), nod=curve((0, 0), (0.45, 12), (1.0, 12), (1.6, 0), (1.8, 0))))
    # Tři sousta: ruka mezi nimi klesne k hrudi, hlava jde soustu kousek naproti.
    bites = [(0, REST), (0.5, HOLD)]; nods = [(0, 0), (0.4, 9)]
    for t in (0.6, 2.1, 3.6): bites += [(t, HOLD), (t + 0.45, BITE), (t + 0.7, BITE), (t + 1.15, HOLD)]; nods += [(t + 0.05, 9), (t + 0.45, 4), (t + 0.72, 7), (t + 1.1, 3)]
    add('ji', gesture(b, 5.6, between(*bites, (5.6, REST)), nod=curve(*nods, (5.6, 0))))
    for name, clip, phone in (('mluvi', 'idle-talking', False), ('telefon', 'idle-talkingphone', True)):
        src = Moves(b, clip); T = round(src.time * FPS) / FPS; src.time = T; cycles = max(1, round(T / 7)); hold = lambda t: (stand(b, t, T / cycles, arms=''), b.pose())[1]
        add(name, loop(b, T, talking(b, hold, src, name, phone)))
    return out


# ---------------------------------------------------------------- zápis do Blenderu

def bake(rig, all_):
    """Uloží pohyby jako akce. Kost Root dostane dráhu místa, pánev se přepočítá proti ní."""
    sc = bpy.context.scene; sc.render.fps = FPS; rest = {b.name: b.matrix_local for b in rig.data.bones}; rel = rest['Root'].inverted() @ rest['pelvis']; Rp = rest['pelvis'].to_3x3()
    rig.animation_data_create()
    for pb in rig.pose.bones: pb.rotation_mode = 'QUATERNION'; pb.matrix_basis = Matrix()
    for name, (frames, root) in all_.items():
        act = bpy.data.actions.new(name); act.use_fake_user = True; slot = act.slots.new('OBJECT', rig.name); bag = act.layers.new('pohyb').strips.new(type='KEYFRAME').channelbag(slot, ensure=True); n = len(frames); T = np.arange(n, dtype=np.float32)
        def write(bone, prop, rows):
            for i, ys in enumerate(np.array(rows, np.float32).T):
                fc = bag.fcurves.new(f'pose.bones["{bone}"].{prop}', index=i); fc.keyframe_points.add(n); fc.keyframe_points.foreach_set('co', np.stack([T, ys], 1).ravel()); fc.keyframe_points.foreach_set('interpolation', [1] * n); fc.update()
        def spin(bone, qs):
            for a, c in zip(qs, qs[1:]):
                if a.dot(c) < 0: c.negate()
            write(bone, 'rotation_quaternion', qs)
        pelvis = []; roots = []
        for p, m in zip(frames, root):
            loc, q = p['pelvis']; M = (q.to_matrix() @ Rp).to_4x4(); M.translation = loc; roots.append(rest['Root'].inverted() @ m @ rest['Root']); pelvis.append((m @ rest['Root'] @ rel).inverted() @ M)
        for bone, ms in (('Root', roots), ('pelvis', pelvis)): write(bone, 'location', [x.to_translation() for x in ms]); spin(bone, [x.to_quaternion() for x in ms])
        for bone in frames[0]:
            if bone != 'pelvis': spin(bone, [p[bone].copy() for p in frames])


if __name__ == '__main__':
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); bake(rig, moves(rig, rig.name, 1.1)); bpy.ops.wm.save_as_mainfile(filepath=os.path.join(DATA, 'blend', f'pohyb-{rig.name}.blend'))
