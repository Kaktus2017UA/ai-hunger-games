"""Builds every 3D model for the arena. Run:
  blender -b --factory-startup -P tools/build_assets.py
Characters face -Y in Blender, which becomes +Z in Three.js."""
import bpy, bmesh, math, os, random
from mathutils import Matrix, Vector, noise

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'assets')
os.makedirs(OUT, exist_ok=True)
MATS = {}


def mat(name, rgb, rough=0.7, metal=0.0, glow=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    lin = [((c / 255) / 12.92 if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4) for c in rgb]
    b.inputs['Base Color'].default_value = (*lin, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if glow:
        b.inputs['Emission Color'].default_value = (*lin, 1)
        b.inputs['Emission Strength'].default_value = glow
    MATS[name] = m
    return m


def reset():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    MATS.clear()
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)


class Part:
    """Collects primitives in world space, then becomes one mesh with its origin at `pivot`."""

    def __init__(self, name, pivot=(0, 0, 0), parent=None):
        self.name, self.pivot, self.parent = name, Vector(pivot), parent
        self.bm, self.mats = bmesh.new(), []

    def _add(self, tmp, m, smooth, xf):
        tmp.transform(xf)
        if m not in self.mats:
            self.mats.append(m)
        i = self.mats.index(m)
        for f in tmp.faces:
            f.material_index = i
            f.smooth = smooth
        me = bpy.data.meshes.new('t')
        tmp.to_mesh(me)
        tmp.free()
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        return self

    @staticmethod
    def xf(loc, rot, scale=(1, 1, 1)):
        r = Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
        return Matrix.Translation(loc) @ r @ Matrix.Diagonal((*scale, 1))

    def box(self, m, loc, size, rot=(0, 0, 0), bevel=0.03):
        t = bmesh.new()
        bmesh.ops.create_cube(t, size=1)
        t.transform(Matrix.Diagonal((*size, 1)))
        if bevel:
            bmesh.ops.bevel(t, geom=t.edges[:], offset=min(bevel, min(size) * 0.45), segments=2, affect='EDGES', profile=0.5)
        return self._add(t, m, False, self.xf(loc, rot))

    def cone(self, m, loc, r1, r2, h, rot=(0, 0, 0), seg=12, smooth=True, scale=(1, 1, 1)):
        t = bmesh.new()
        bmesh.ops.create_cone(t, cap_ends=True, segments=seg, radius1=r1, radius2=max(r2, 0.001), depth=h)
        return self._add(t, m, smooth, self.xf(loc, rot, scale))

    def ball(self, m, loc, r, scale=(1, 1, 1), sub=2, rough=0.0, smooth=True, rot=(0, 0, 0)):
        t = bmesh.new()
        bmesh.ops.create_icosphere(t, subdivisions=sub, radius=r)
        if rough:
            off = Vector((random.random() * 50,) * 3)
            for v in t.verts:
                v.co *= 1 + rough * noise.noise(v.co * (1.6 / r) + off)
        return self._add(t, m, smooth, self.xf(loc, rot, scale))

    def tube(self, m, pts, radii, seg=10, ridge=None):
        """Sweeps a ring along points; ridge(i) scales radius for detail."""
        t = bmesh.new()
        rings = []
        for i, p in enumerate(pts):
            p = Vector(p)
            a, b = Vector(pts[max(0, i - 1)]), Vector(pts[min(len(pts) - 1, i + 1)])
            q = (b - a).to_track_quat('Z', 'X')
            r = radii[i] * (ridge(i) if ridge else 1)
            rings.append([t.verts.new(p + q @ Vector((math.cos(k * math.tau / seg) * r, math.sin(k * math.tau / seg) * r, 0))) for k in range(seg)])
        for a, b in zip(rings, rings[1:]):
            for k in range(seg):
                t.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
        return self._add(t, m, True, Matrix.Identity(4))

    def done(self):
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        me.transform(Matrix.Translation(-self.pivot))
        o = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(o)
        if self.parent:
            o.parent = self.parent
            o.location = self.pivot - self.parent['pv_vec'] if 'pv_vec' in self.parent else self.pivot
            o.location = self.pivot - Vector(self.parent['pivot'])
        else:
            o.location = self.pivot
        o['pivot'] = list(self.pivot)
        return o


def export(name):
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + '.glb'), export_format='GLB', export_yup=True, export_apply=True)
    print('EXPORTED', name, sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH'), 'faces')


# ---------------------------------------------------------------- tributes
def tribute(kind):
    reset()
    pal = {
        'claude': dict(main=(217, 119, 87), dark=(94, 48, 36), cloth=(240, 232, 214), glow=(255, 150, 80)),
        'codex': dict(main=(52, 62, 70), dark=(22, 27, 32), cloth=(120, 140, 148), glow=(40, 240, 205)),
        'qwen': dict(main=(112, 82, 205), dark=(48, 34, 98), cloth=(196, 178, 240), glow=(215, 170, 255)),
    }[kind]
    A = mat('armor', pal['main'], 0.42, 0.35)
    D = mat('dark', pal['dark'], 0.75, 0.1)
    S = mat('cloth', pal['cloth'], 0.95)
    G = mat('glow', pal['glow'], 0.4, 0, 2.5)
    K = mat('joint', (38, 36, 40), 0.6, 0.5)

    hips = Part('hips', (0, 0, 1.08)).box(D, (0, 0, 1.06), (0.5, 0.32, 0.24)).box(A, (0, -0.15, 0.98), (0.2, 0.08, 0.28)) \
        .box(S, (0, 0, 1.17), (0.54, 0.36, 0.07)).box(G, (0, -0.19, 1.17), (0.1, 0.03, 0.06), bevel=0.01)
    hips = hips.done()
    tor = Part('torso', (0, 0, 1.18), hips)
    tor.cone(K, (0, 0, 1.28), 0.2, 0.24, 0.24)
    tor.box(A, (0, 0, 1.56), (0.72, 0.42, 0.46), bevel=0.1)
    tor.box(D, (0, 0.0, 1.35), (0.5, 0.34, 0.14), bevel=0.04)
    tor.box(A, (-0.17, -0.21, 1.6), (0.3, 0.08, 0.26), (0.1, 0, 0.12), 0.04).box(A, (0.17, -0.21, 1.6), (0.3, 0.08, 0.26), (0.1, 0, -0.12), 0.04)
    tor.box(D, (0, 0.28, 1.55), (0.42, 0.2, 0.42), bevel=0.06)  # backpack
    tor.cone(S, (0, 0.3, 1.8), 0.09, 0.09, 0.46, (0, math.pi / 2, 0))  # bedroll
    tor.ball(G, (0, -0.25, 1.6), 0.06)
    if kind == 'claude':
        tor.cone(S, (0, 0, 1.84), 0.3, 0.2, 0.16, seg=16).box(S, (0.18, 0.28, 1.5), (0.16, 0.05, 0.62), (0.15, 0.1, 0), 0.02)
    if kind == 'qwen':
        tor.cone(S, (0, 0.03, 1.83), 0.32, 0.22, 0.14, seg=16)
        tor.box(D, (0, 0.24, 1.2), (0.6, 0.05, 0.86), (0.12, 0, 0), 0.02)
    tor = tor.done()

    hd = Part('head', (0, 0, 1.84), tor)
    hd.cone(K, (0, 0, 1.87), 0.1, 0.1, 0.12)
    if kind == 'claude':
        hd.ball(A, (0, 0, 2.13), 0.29, (1, 1, 1.02), 3).box(D, (0, -0.2, 2.1), (0.4, 0.2, 0.2), bevel=0.07)
        hd.ball(G, (-0.09, -0.3, 2.12), 0.042).ball(G, (0.09, -0.3, 2.12), 0.042)
        for k in range(8):  # sunburst crest
            a = k * math.tau / 8
            L = 0.2 if k % 2 == 0 else 0.15
            hd.box(G, (math.sin(a) * L * 0.75, -0.2, 2.4 + math.cos(a) * L * 0.75), (0.045, 0.045, L), (0, a, 0), 0.012)
        hd.ball(G, (0, -0.2, 2.4), 0.055)
    elif kind == 'codex':
        hd.box(A, (0, 0, 2.12), (0.5, 0.5, 0.48), bevel=0.13).box(D, (0, -0.22, 2.12), (0.44, 0.1, 0.2), bevel=0.04)
        hd.box(G, (0, -0.275, 2.13), (0.36, 0.025, 0.05), bevel=0.01)
        hd.box(K, (0, 0.02, 2.4), (0.08, 0.44, 0.1), bevel=0.03)
        hd.cone(K, (0.27, 0.05, 2.14), 0.1, 0.1, 0.08, (0, math.pi / 2, 0), 6, False).cone(K, (-0.27, 0.05, 2.14), 0.1, 0.1, 0.08, (0, math.pi / 2, 0), 6, False)
        hd.cone(K, (0.28, 0.08, 2.42), 0.015, 0.01, 0.4).ball(G, (0.28, 0.08, 2.63), 0.035)
    else:
        hd.ball(A, (0, 0.03, 2.12), 0.31, (1, 1.05, 1.05), 3).ball(D, (0, -0.1, 2.1), 0.25, (0.95, 0.95, 1), 3)
        hd.box(S, (0, -0.33, 2.03), (0.2, 0.16, 0.15), bevel=0.05)  # muzzle
        hd.ball(G, (-0.1, -0.31, 2.16), 0.045).ball(G, (0.1, -0.31, 2.16), 0.045)
        for s in (-1, 1):  # llama ears
            hd.cone(A, (s * 0.15, 0.02, 2.56), 0.08, 0.025, 0.4, (0, s * 0.16, 0), scale=(1, 0.7, 1))
            hd.cone(S, (s * 0.15, -0.035, 2.55), 0.045, 0.015, 0.28, (0, s * 0.16, 0), scale=(1, 0.5, 1))
    hd.done()

    for s, n in ((-1, 'R'), (1, 'L')):
        sx = s * 0.47
        arm = Part('arm' + n, (sx, 0, 1.7), tor).ball(K, (sx, 0, 1.7), 0.11).cone(K, (sx, 0, 1.5), 0.075, 0.085, 0.36)
        if kind == 'codex':
            arm.cone(A, (sx + s * 0.04, 0, 1.76), 0.22, 0.17, 0.2, seg=6, smooth=False)
        elif kind == 'claude':
            arm.ball(A, (sx + s * 0.04, 0, 1.75), 0.2, (1, 1, 0.75))
        else:
            arm.cone(A, (sx + s * 0.05, 0, 1.75), 0.21, 0.07, 0.24, (0, s * 0.35, 0), seg=8, smooth=False)
        arm = arm.done()
        Part('fore' + n, (sx, 0, 1.32), arm).ball(K, (sx, 0, 1.32), 0.085).box(A, (sx, 0, 1.14), (0.17, 0.18, 0.28), bevel=0.04) \
            .box(G, (sx + s * 0.088, 0, 1.14), (0.015, 0.04, 0.18), bevel=0.004).box(D, (sx, 0, 0.94), (0.13, 0.15, 0.15), bevel=0.04).done()
        lx = s * 0.17
        leg = Part('leg' + n, (lx, 0, 1.02), hips).ball(K, (lx, 0, 1.02), 0.12).box(A, (lx, 0, 0.8), (0.21, 0.24, 0.34), bevel=0.05).done()
        Part('shin' + n, (lx, 0, 0.58), leg).ball(K, (lx, 0, 0.58), 0.095).box(A, (lx, -0.1, 0.57), (0.14, 0.08, 0.15), bevel=0.03) \
            .box(D, (lx, 0, 0.35), (0.18, 0.2, 0.34), bevel=0.04).box(K, (lx, -0.06, 0.07), (0.21, 0.38, 0.14), bevel=0.04).done()
    export(kind)


# ---------------------------------------------------------------- props
def props():
    reset()
    random.seed(4)
    steel = mat('steel', (205, 214, 222), 0.25, 0.9)
    wood = mat('wood', (120, 80, 48), 0.85)
    gold = mat('gold', (236, 178, 60), 0.3, 0.9)
    red = mat('red', (214, 50, 44), 0.6)
    white = mat('white', (238, 238, 232), 0.7)
    leather = mat('leather', (92, 58, 38), 0.85)
    fire = mat('fire', (255, 130, 30), 0.5, 0, 3)
    iron = mat('iron', (80, 84, 92), 0.5, 0.8)
    string = mat('string', (230, 225, 210), 0.8)
    # Weapons: grip at the origin, blade along +Z.
    p = Part('sword').cone(leather, (0, 0, 0), 0.035, 0.035, 0.28).box(gold, (0, 0, 0.16), (0.3, 0.07, 0.05)).ball(gold, (0, 0, -0.17), 0.055)
    p.box(steel, (0, 0, 0.66), (0.1, 0.03, 0.95), bevel=0.014).cone(steel, (0, 0, 1.2), 0.07, 0, 0.14, (0, 0, math.pi / 4), 4, False, (0.98, 0.3, 1)).done()
    Part('knife').cone(leather, (0, 0, 0), 0.032, 0.032, 0.2).box(iron, (0, 0, 0.11), (0.13, 0.05, 0.03)).box(steel, (0, 0, 0.3), (0.075, 0.022, 0.36), bevel=0.01) \
        .cone(steel, (0, 0, 0.54), 0.053, 0, 0.13, (0, 0, math.pi / 4), 4, False, (0.98, 0.3, 1)).done()
    p = Part('axe').cone(wood, (0, 0, 0.3), 0.035, 0.03, 1.1)
    for s in (1, -1):
        p.box(steel, (s * 0.15, 0, 0.72), (0.2, 0.045, 0.24)).cone(steel, (s * 0.26, 0, 0.72), 0.24, 0.24, 0.035, (math.pi / 2, 0, 0), 16, False, (0.45, 1, 1))
    p.cone(iron, (0, 0, 0.72), 0.07, 0.07, 0.28).done()
    Part('spear').cone(wood, (0, 0, 0.25), 0.028, 0.028, 1.9).cone(steel, (0, 0, 1.36), 0.085, 0, 0.38, seg=4, smooth=False, scale=(1, 0.4, 1)).box(red, (0, 0, 1.12), (0.08, 0.08, 0.12)).done()
    arc = [(0, -0.28 + 0.36 * (1 - (k / 8) ** 2) * 1 - 0.08, k / 8 * 0.72) for k in range(-8, 9)]
    arc = [(x, -y, z) for x, y, z in arc]
    Part('bow').tube(wood, arc, [0.018 + 0.022 * (1 - abs(k) / 8) for k in range(-8, 9)], 8).cone(leather, (0, 0, 0), 0.045, 0.045, 0.2) \
        .cone(string, (0, 0.36, 0), 0.007, 0.007, 1.44, seg=5).done()
    p = Part('arrow').cone(wood, (0, 0, 0), 0.014, 0.014, 0.8, seg=6).cone(steel, (0, 0, 0.44), 0.035, 0, 0.1, seg=4, smooth=False)
    p.box(red, (0, 0, -0.34), (0.1, 0.008, 0.14), bevel=0).box(red, (0, 0, -0.34), (0.008, 0.1, 0.14), bevel=0).done()
    # Pickups: sit on z=0.
    p = Part('arrows').cone(leather, (0, 0, 0.3), 0.13, 0.16, 0.6, (0.2, 0, 0))
    for k in range(5):
        a = k * 1.26
        p.cone(wood, (math.cos(a) * 0.07, math.sin(a) * 0.07 - 0.08, 0.68), 0.012, 0.012, 0.3, (0.2, 0, 0), 5).box(red, (math.cos(a) * 0.07, math.sin(a) * 0.07 - 0.1, 0.8), (0.07, 0.01, 0.12), (0.2, 0, a), 0)
    p.done()
    Part('medkit').box(white, (0, 0, 0.24), (0.66, 0.42, 0.44), bevel=0.06).box(red, (0, -0.215, 0.24), (0.26, 0.02, 0.08), bevel=0.004).box(red, (0, -0.215, 0.24), (0.08, 0.02, 0.26), bevel=0.004) \
        .box(red, (0, 0, 0.465), (0.26, 0.08, 0.02), bevel=0.004).box(red, (0, 0, 0.465), (0.08, 0.26, 0.02), bevel=0.004).box(iron, (0, 0, 0.52), (0.24, 0.05, 0.05)).done()
    crust = mat('crust', (206, 140, 70), 0.85)
    p = Part('bread').ball(crust, (0, 0, 0.17), 0.22, (1.6, 0.9, 0.8), 3)
    for k in (-1, 0, 1):
        p.box(string, (k * 0.17, 0, 0.335), (0.05, 0.22, 0.03), (0, 0, 0.5), 0.01)
    p.done()
    leaf = mat('leaf', (74, 130, 52), 0.8)
    berry = mat('berry', (190, 30, 70), 0.35)
    p = Part('berries').ball(leaf, (0, 0, 0.2), 0.3, (1.1, 1.1, 0.75), 2, 0.5)
    for k in range(12):
        a = k * 2.4
        p.ball(berry, (math.cos(a) * 0.27, math.sin(a) * 0.27, 0.16 + (k % 4) * 0.07), 0.06, sub=1)
    p.done()
    Part('armor').box(iron, (0, 0, 0.4), (0.56, 0.3, 0.56), bevel=0.09).box(steel, (-0.13, -0.15, 0.48), (0.25, 0.08, 0.3), (0, 0, 0.12), 0.04).box(steel, (0.13, -0.15, 0.48), (0.25, 0.08, 0.3), (0, 0, -0.12), 0.04) \
        .ball(steel, (-0.33, 0, 0.64), 0.15, (1, 1, 0.75)).ball(steel, (0.33, 0, 0.64), 0.15, (1, 1, 0.75)).box(gold, (0, 0, 0.15), (0.58, 0.32, 0.07)).done()
    Part('firebomb').ball(leather, (0, 0, 0.2), 0.2).cone(iron, (0, 0, 0.4), 0.07, 0.06, 0.12).cone(string, (0, 0, 0.5), 0.035, 0.03, 0.14).ball(fire, (0, 0, 0.62), 0.07, (1, 1, 1.5)).cone(fire, (0, 0, 0.2), 0.206, 0.206, 0.04).done()
    p = Part('trap').cone(iron, (0, 0, 0.03), 0.4, 0.4, 0.05, seg=20).cone(steel, (0, 0, 0.08), 0.13, 0.13, 0.04)
    for k in range(14):
        a = k * math.tau / 14
        p.cone(steel, (math.cos(a) * 0.36, math.sin(a) * 0.36, 0.14), 0.045, 0, 0.2, (math.sin(a) * 0.35, -math.cos(a) * 0.35, 0), 4, False)
    p.done()
    # Supply pod and parachute.
    silver = mat('silver', (190, 198, 206), 0.3, 0.8)
    beacon = mat('beacon', (120, 220, 255), 0.4, 0, 3)
    Part('pod').cone(silver, (0, 0, 0.36), 0.34, 0.4, 0.56, seg=8, smooth=False).cone(gold, (0, 0, 0.68), 0.42, 0.3, 0.1, seg=8, smooth=False).cone(iron, (0, 0, 0.06), 0.28, 0.34, 0.1, seg=8, smooth=False) \
        .ball(beacon, (0, 0, 0.78), 0.1).cone(beacon, (0, 0, 0.4), 0.395, 0.402, 0.05, seg=8, smooth=False).done()
    cloth = mat('chute', (232, 226, 214), 0.9)
    p = Part('chute')
    t = bmesh.new()
    bmesh.ops.create_uvsphere(t, u_segments=16, v_segments=10, radius=1.35)
    bmesh.ops.delete(t, geom=[v for v in t.verts if v.co.z < 0.15], context='VERTS')
    for v in t.verts:
        v.co.z *= 0.62
    p._add(t, cloth, True, Matrix.Translation((0, 0, 2.5)))
    for k in range(8):
        a = k * math.tau / 8
        p.tube(string, [(math.cos(a) * 0.3, math.sin(a) * 0.3, 0.75), (math.cos(a) * 1.32, math.sin(a) * 1.32, 2.6)], [0.008, 0.008], 4)
    p.done()
    # Start pedestal.
    Part('pad').cone(iron, (0, 0, 0.08), 0.95, 0.85, 0.16, seg=24, smooth=False).cone(beacon, (0, 0, 0.165), 0.78, 0.78, 0.02, seg=24).cone(silver, (0, 0, 0.18), 0.7, 0.7, 0.02, seg=24).done()
    # Cornucopia: mouth toward -Y, tail curling up behind.
    ins = mat('horn_in', (96, 60, 22), 0.9)
    n = 46
    pts, rad = [], []
    for k in range(n):
        u = k / (n - 1)
        a = u * 3.9
        R = 2.5 * (1 - 0.42 * u)
        pts.append((1.5 * u * u - 0.2, -1.3 + 1.0 * u + math.sin(a) * R * 0.95, 1.7 + (1 - math.cos(a)) * R * 0.48 * (0.35 + u)))
        rad.append(2.15 * (1 - u) ** 0.8 + 0.06)
    p = Part('cornucopia').tube(gold, pts, rad, 28, lambda i: 1.0 + 0.045 * math.cos(i * 2.1))
    p.tube(ins, pts[:26], [r * 0.9 for r in rad[:26]], 28)
    lip = [(pts[0][0] + math.cos(k * math.tau / 32) * rad[0] * 1.02, pts[0][1], pts[0][2] + math.sin(k * math.tau / 32) * rad[0] * 1.02) for k in range(33)]
    p.tube(gold, lip, [0.17] * 33, 10)
    p.done()
    export('props')


def nature():
    reset()
    random.seed(11)
    bark = mat('bark', (92, 66, 48), 0.95)
    g1 = mat('pine', (44, 92, 62), 0.9)
    g2 = mat('oak', (98, 138, 54), 0.9)
    g3 = mat('autumn', (206, 132, 48), 0.9)
    stone = mat('stone', (150, 152, 148), 0.95)
    for v in range(2):
        p = Part(f'pine{v}').cone(bark, (0, 0, 0.8), 0.19, 0.11, 1.8, seg=8)
        layers = 5 + v
        for k in range(layers):
            t = bmesh.new()
            r = 1.25 * (1 - k / (layers + 0.6))
            bmesh.ops.create_cone(t, cap_ends=True, segments=14, radius1=r, radius2=r * 0.16, depth=1.05)
            for i, vv in enumerate(t.verts):
                if vv.co.z < 0:
                    f = 1.14 if i % 2 else 0.86
                    vv.co.x *= f
                    vv.co.y *= f
                    vv.co.z -= 0.12 if i % 2 else 0
            p._add(t, g1, False, Part.xf((0, 0, 1.35 + k * 0.62), (random.uniform(-0.05, 0.05), random.uniform(-0.05, 0.05), random.random() * 6)))
        p.done()
    for v, g in enumerate((g2, g3)):
        p = Part(f'oak{v}').tube(bark, [(0, 0, -0.1), (0.04, 0, 0.7), (-0.05, 0.05, 1.4), (0.05, 0, 2.1)], [0.26, 0.17, 0.14, 0.09], 8)
        p.tube(bark, [(0, 0, 1.2), (0.45, 0.1, 1.9)], [0.09, 0.05], 6).tube(bark, [(0, 0, 1.3), (-0.4, -0.2, 2.0)], [0.08, 0.04], 6)
        for x, y, z, r in ((0, 0, 2.75, 0.95), (0.65, 0.15, 2.3, 0.68), (-0.6, -0.25, 2.35, 0.7), (0.05, 0.6, 2.35, 0.62), (0.1, -0.6, 2.25, 0.6)):
            p.ball(g, (x, y, z), r, (1, 1, 0.85), 2, 0.45, False)
        p.done()
    for v in range(3):
        p = Part(f'rock{v}')
        for k in range(3):
            p.ball(stone, (random.uniform(-0.45, 0.45), random.uniform(-0.45, 0.45), 0.3 + 0.2 * (k == 0)), random.uniform(0.55, 0.95) if k == 0 else random.uniform(0.35, 0.6), (1, 1, 0.95 + 0.35 * (k == 0)), 2, 0.75, False)
        p.done()
    p = Part('bush')
    for k in range(4):
        p.ball(g2, (random.uniform(-0.35, 0.35), random.uniform(-0.35, 0.35), 0.28), random.uniform(0.28, 0.42), (1, 1, 0.8), 1, 0.4, False)
    p.done()
    export('nature')


for who in ('claude', 'codex', 'qwen'):
    tribute(who)
props()
nature()
