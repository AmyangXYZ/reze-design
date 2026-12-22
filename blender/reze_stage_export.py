# SPDX-License-Identifier: GPL-3.0-or-later
# REZE DESIGN Stage Export — a Blender add-on that writes a scene as a stage reze-design loads.
#
# INSTALL (one file, nothing else needed):
#   Blender 4.2+ → Edit → Preferences → Add-ons → ▾ (top right) → Install from Disk…
#   → pick this reze_stage_export.py → tick "REZE DESIGN Stage Export".
#   Then: File → Export → REZE DESIGN Stage (.glb).
#
# OR WITHOUT INSTALLING, from a terminal:
#   blender -b "Stage.blend" --python reze_stage_export.py -- "Stage.glb" [--quality 90] [--png]
#
# Your .blend is never changed. From the menu, the add-on saves a temporary copy
# and exports that in a background Blender; from the terminal, nothing is saved.
#
# WHAT A PLAIN glTF EXPORT LOSES, AND WHAT THIS DOES ABOUT IT
#
# Materials go out exactly as Blender's own glTF exporter writes them. What it
# loses is the scene around them — how the stage is lit, its air and its glow —
# and that is this add-on's job:
#
#   - Geometry-node scatters, hair scatters of objects and collection instances
#     are made real first: glTF has no instances, and a scatter exported as its
#     base plane.
#   - PARTICLES: an emitter system (sparks, embers, snow, petals) becomes the
#     app's particle effect — the one a Unity stage's systems draw through — so
#     it keeps moving instead of standing frozen at the exported frame: its
#     rate, life and emitter's shape, its flight and size over life as
#     Blender simulated them, and the instanced object's picture or colour —
#     or, for an instance made only of light (emission, Fresnel-mixed with
#     transparency), the instance as Cycles draws it, added.
#   - Lights: an area light becomes a spot of the same reach — a hemisphere
#     cone at four times the power, which is what a panel throws straight out
#     where a point of the same power would throw a quarter. A light's
#     exposure, its colour temperature and an unnormalised area's size are
#     folded into its colour and power, which glTF can say.
#   - The WORLD under extras.reze.world: its colour and strength; its
#     environment image (.hdr/.exr); or, for a world built from nodes (a Sky
#     Texture, a gradient), the world itself rendered to an HDR panorama.
#   - The VIEW under extras.reze.view: view transform, look and exposure, so
#     the app shows it as you tuned it.
#   - HAZE: a volume the cast stands in becomes the app's distance fog; a
#     cloud elsewhere (a box around a few lamps) is not fog, only the glow of
#     the lights inside it. A volume-only object itself would export as a
#     solid box, so it is left out.
#   - Base and glow colours made by nodes (a Voronoi, a noise, a ramp) are
#     baked by Cycles into pictures, which glTF can carry, on atlases by
#     object size so a lake does not take a pavilion's texels.
#   - A surface mixed from several shaders (a mist's Emission over far hills
#     by camera distance, a leaf's Diffuse with Translucent, a cut-out's
#     Transparent) is written as the one Principled glTF has, what it asks of
#     the eye answered from where the cast stands.
#   - Textures as WebP (about five times smaller); --png / the option keeps PNG.
#   - A grade, ambient, fog or ground shadow a Unity stage build stored on the
#     scene (scene["reze"]) is carried through.
#   - Candle flames: an empty named flame.01, flame.02, … at a wick, its local
#     +Y up the flame and scaled to its length, becomes a bone the app stands
#     its Candle Flames effect on.
#
# MIT, © 2026 AmyangXYZ — part of reze-design (blender/).

bl_info = {
    "name": "REZE DESIGN Stage Export",
    "author": "AmyangXYZ <amyang.xyz@gmail.com>",
    "version": (1, 1, 2),
    "blender": (4, 2, 0),
    "location": "File > Export > REZE DESIGN Stage (.glb)",
    "description": "Export the scene as a reze-design stage: lights, world, haze, glow, particles",
    "category": "Import-Export",
}

import base64
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile

import bpy

def note(notes, text):
    notes.append(text)
    if bpy.app.background:
        print("[reze:progress]", text, flush=True)


def step(fraction, text):
    """Where the export has got to, for the menu's progress bar: the operator
    reads these off the background Blender's output."""
    if bpy.app.background:
        print(f"[reze:step] {fraction:.2f} {text}", flush=True)


# ── Reading node trees ──


def _linked_from(socket):
    """The node feeding a socket, reroutes followed, or (None, None)."""
    while socket.links:
        link = socket.links[0]
        if not link.is_valid or link.is_muted:
            return None, None
        node = link.from_node
        if node.type != "REROUTE":
            return node, link.from_socket
        socket = node.inputs[0]
    return None, None


def _constant_colour(node, from_socket):
    """A node's colour output as a constant, or None when it cannot be folded."""
    if node is None:
        return None
    if node.type == "RGB":
        return tuple(node.outputs[0].default_value)[:3]
    if node.type == "VALTORGB":
        fac = node.inputs["Fac"]
        if not fac.links:  # a ramp on a constant is a constant; on position it is a gradient
            return tuple(node.color_ramp.evaluate(fac.default_value))[:3]
        return None
    if node.type == "MIX" and node.data_type == "RGBA":
        a, b = node.inputs[6], node.inputs[7]
        ca = _constant_colour(*_linked_from(a)) if a.links else tuple(a.default_value)[:3]
        cb = _constant_colour(*_linked_from(b)) if b.links else tuple(b.default_value)[:3]
        if ca and cb and not node.inputs["Factor"].links:
            f = node.inputs["Factor"].default_value
            return tuple(ca[c] * (1 - f) + cb[c] * f for c in range(3))
    return None


def _output(mat):
    if not mat.node_tree:
        return None
    outs = [n for n in mat.node_tree.nodes if n.type == "OUTPUT_MATERIAL"]
    return next((n for n in outs if n.is_active_output), outs[0] if outs else None)


def _surface(mat):
    out = _output(mat)
    return _linked_from(out.inputs["Surface"])[0] if out else None


def _volume_only(mat):
    out = _output(mat)
    return bool(out and out.inputs["Volume"].links and not out.inputs["Surface"].links)


def _all_nodes(tree, seen=None):
    """Every node of a tree and of the groups inside it."""
    seen = seen if seen is not None else set()
    for n in tree.nodes:
        yield n
        if n.type == "GROUP" and n.node_tree and n.node_tree.name not in seen:
            seen.add(n.node_tree.name)
            yield from _all_nodes(n.node_tree, seen)


def _trees(mat):
    """A material's node tree and every group tree inside it, once each."""
    yield mat.node_tree
    seen = set()
    for n in _all_nodes(mat.node_tree):
        if n.type == "GROUP" and n.node_tree and n.node_tree.name not in seen:
            seen.add(n.node_tree.name)
            yield n.node_tree


def _uv_vector_ok(tex):
    """An image texture read through the mesh's UVs (optionally a Mapping)."""
    src, sock = _linked_from(tex.inputs["Vector"])
    if src is None or src.type == "UVMAP":
        return True
    if src.type == "TEX_COORD":
        return sock.name == "UV"
    if src.type == "MAPPING" and src.vector_type in ("POINT", "TEXTURE"):
        inner, s2 = _linked_from(src.inputs["Vector"])
        return inner is None or inner.type == "UVMAP" or (inner.type == "TEX_COORD" and s2.name == "UV")
    return False


def _image_fed(socket, outputs=("Color",)):
    src, sock = _linked_from(socket)
    return src is not None and src.type == "TEX_IMAGE" and src.image is not None and sock.name in outputs and _uv_vector_ok(src)


def _fold_emission(mat):
    """A Principled emission colour that comes from constant nodes, written as the constant."""
    node = _surface(mat)
    if node is None or node.type != "BSDF_PRINCIPLED":
        return
    e = node.inputs["Emission Color"]
    if e.links and not _image_fed(e):
        value = _constant_colour(*_linked_from(e))
        if value is not None:
            for link in list(e.links):
                mat.node_tree.links.remove(link)
            e.default_value = (value[0], value[1], value[2], 1.0)


# ── Node groups inlined ──
#
# A material whose surface is built inside a node group (a "flowing light"
# group with its own Principled, noise and ramps) reads to glTF, and to every
# step here that walks a material's nodes, as a group node and nothing else:
# it went out as the default grey surface. Groups on the way to the surface
# are opened up into the material's own tree first, as Blender's own Ungroup
# does, so what is inside can be read, folded or baked. glTF's own settings
# group (its occlusion) is left as it is: the glTF exporter reads it by name.


def _inline_group(nt, gnode):
    """Copy a group node's nodes into `nt`, wired as the group wired them,
    and remove the group node. Returns False when it cannot be done."""
    tree = gnode.node_tree
    if tree is None:
        return False
    made = {}
    gin = [n for n in tree.nodes if n.type == "GROUP_INPUT"]
    gout = next((n for n in tree.nodes if n.type == "GROUP_OUTPUT" and n.is_active_output), None) \
        or next((n for n in tree.nodes if n.type == "GROUP_OUTPUT"), None)
    if gout is None:
        return False
    for n in tree.nodes:
        if n.type in ("GROUP_INPUT", "GROUP_OUTPUT", "FRAME"):
            continue
        c = nt.nodes.new(n.bl_idname)
        for attr in ("operation", "blend_type", "data_type", "interpolation_type", "clamp", "use_clamp",
                     "clamp_factor", "clamp_result", "factor_mode", "vector_type", "noise_dimensions", "noise_type",
                     "normalize", "voronoi_dimensions", "feature", "distance", "wave_type", "bands_direction",
                     "rings_direction", "wave_profile", "gradient_type", "musgrave_dimensions", "interpolation",
                     "projection", "extension", "image", "uv_map", "attribute_name", "attribute_type", "space",
                     "from_instancer", "object", "component", "convert_from", "convert_to", "target", "invert",
                     "distribution", "subsurface_method", "falloff", "blend_method", "label", "hide"):
            if hasattr(n, attr):
                try:
                    setattr(c, attr, getattr(n, attr))
                except (AttributeError, TypeError, ValueError):
                    pass
        if n.type == "VALTORGB":
            r, s = c.color_ramp, n.color_ramp
            r.interpolation, r.color_mode, r.hue_interpolation = s.interpolation, s.color_mode, s.hue_interpolation
            while len(r.elements) > 1:
                r.elements.remove(r.elements[-1])
            r.elements[0].position, r.elements[0].color = s.elements[0].position, tuple(s.elements[0].color)
            for e in s.elements[1:]:
                r.elements.new(e.position).color = tuple(e.color)
        if n.type in ("CURVE_RGB", "CURVE_VEC", "CURVE_FLOAT"):
            m, sm = c.mapping, n.mapping
            for ci, sc in enumerate(sm.curves):
                pts = c.mapping.curves[ci].points
                while len(pts) > len(sc.points):
                    pts.remove(pts[-1])
                while len(pts) < len(sc.points):
                    pts.new(0.0, 0.0)
                for p, sp in zip(pts, sc.points):
                    p.location, p.handle_type = tuple(sp.location), sp.handle_type
            m.update()
        if n.type == "GROUP":
            c.node_tree = n.node_tree
        for i, s in enumerate(n.inputs):
            if i < len(c.inputs) and hasattr(s, "default_value"):
                try:
                    c.inputs[i].default_value = s.default_value
                except (AttributeError, TypeError, ValueError):
                    pass
        for i, s in enumerate(n.outputs):
            if i < len(c.outputs) and hasattr(s, "default_value"):
                try:
                    c.outputs[i].default_value = s.default_value
                except (AttributeError, TypeError, ValueError):
                    pass
        made[n.name] = c

    def source(sock_index):
        """What feeds the group node's input `sock_index`: (socket or None, default)."""
        s = gnode.inputs[sock_index]
        if s.links and s.links[0].is_valid and not s.links[0].is_muted:
            return s.links[0].from_socket, None
        return None, getattr(s, "default_value", None)

    def out_index(sock):
        return list(sock.node.outputs).index(sock)

    def in_index(sock):
        return list(sock.node.inputs).index(sock)
    for l in tree.links:
        if not l.is_valid or l.is_muted:
            continue
        to = l.to_node
        if to.type == "GROUP_OUTPUT":
            continue
        dst = made.get(to.name)
        if dst is None:
            continue
        dsock = dst.inputs[in_index(l.to_socket)]
        if l.from_node.type == "GROUP_INPUT":
            src, value = source(out_index(l.from_socket))
            if src is not None:
                nt.links.new(src, dsock)
            elif value is not None:
                try:
                    dsock.default_value = value
                except (AttributeError, TypeError, ValueError):
                    if hasattr(value, "__len__") and hasattr(dsock.default_value, "__len__"):
                        dsock.default_value = tuple(value)[:len(dsock.default_value)]
                    elif hasattr(value, "__len__"):
                        dsock.default_value = sum(tuple(value)[:3]) / 3.0
            continue
        sn = made.get(l.from_node.name)
        if sn is not None:
            nt.links.new(sn.outputs[out_index(l.from_socket)], dsock)
    # the group's outputs, wired to whatever the group node fed
    for oi, gsock in enumerate(gnode.outputs):
        inner = next((l for l in tree.links if l.to_node == gout and in_index(l.to_socket) == oi and l.is_valid), None)
        for l in list(gsock.links):
            target = l.to_socket
            if inner is None:
                continue
            if inner.from_node.type == "GROUP_INPUT":
                src, value = source(out_index(inner.from_socket))
                if src is not None:
                    nt.links.new(src, target)
                continue
            sn = made.get(inner.from_node.name)
            if sn is not None:
                nt.links.new(sn.outputs[out_index(inner.from_socket)], target)
    nt.nodes.remove(gnode)
    return True


def _inline_surface_groups(notes):
    """Open the node groups on the way to each material's surface."""
    opened = []
    for mat in bpy.data.materials:
        if not mat.users or not mat.node_tree:
            continue
        nt = mat.node_tree
        for _ in range(8):   # groups inside groups, a level at a time
            groups = [n for n in nt.nodes if n.type == "GROUP" and n.node_tree is not None
                      and not n.node_tree.name.lower().startswith("gltf")
                      and any(s.links for s in n.outputs)]
            if not groups:
                break
            for g in groups:
                if _inline_group(nt, g):
                    opened.append(mat.name)
    if opened:
        note(notes, f"node groups opened into their materials, so what is inside can be read and baked: {', '.join(sorted(set(opened)))}")


# ── Unlit sheets: emission over transparency, as a game's effects are drawn ──
#
# A ripped game scene draws most of itself as pictures that take no light:
# Mix(Transparent, Emission(picture)) by the picture's alpha, or Add(Transparent,
# Emission) for glows that add, often tinted per object through Object Info.
# glTF cannot say any of that and wrote them opaque, a black square around
# every cut-out. They are rewritten as the Unity converter writes its painted
# sheets (unity_blender_build.py): a Principled with a black base, the picture
# as its emission, its alpha the picture's, and `reze.unlit` so the app draws
# it as painted; the glows that add are `reze.additive`, the app's light sheet
# (picture × its alpha × strength), their luminance moved into that alpha.


def _sheet_factors(socket, colour):
    """A product of factors feeding `socket`: a list of ("const", v),
    ("tex", node, output) and ("obj", "Color"/"Alpha"), or None when it is
    anything else. `colour` says whether the socket is a colour."""
    if not socket.links:
        v = socket.default_value
        return [("const", tuple(v)[:3] if colour else float(v))]
    node, out = _linked_from(socket)
    if node is None:
        return None
    if node.type == "TEX_IMAGE" and node.image is not None and _uv_vector_ok(node):
        return [("tex", node, out.name)]
    if node.type == "OBJECT_INFO" and out.name in ("Color", "Alpha"):
        return [("obj", out.name)]
    if node.type == "RGBTOBW":
        inner, sock = _linked_from(node.inputs[0])
        if inner is not None and inner.type == "TEX_IMAGE" and inner.image is not None and sock.name == "Color":
            return [("tex", inner, "Luminance")]
        return None
    if node.type == "MATH" and node.operation == "MULTIPLY" and not node.use_clamp:
        a, b = _sheet_factors(node.inputs[0], False), _sheet_factors(node.inputs[1], False)
        return None if a is None or b is None else a + b
    mix = node.type == "MIX" and node.data_type == "RGBA"
    if (mix or node.type == "MIX_RGB") and node.blend_type == "MULTIPLY" \
            and not getattr(node, "clamp_result", False) and not getattr(node, "use_clamp", False):
        fac = node.inputs["Factor"] if mix else node.inputs["Fac"]
        if fac.links or abs(fac.default_value - 1.0) > 1e-6:
            return None
        a, b = (node.inputs[6], node.inputs[7]) if mix else (node.inputs[1], node.inputs[2])
        fa, fb = _sheet_factors(a, True), _sheet_factors(b, True)
        return None if fa is None or fb is None else fa + fb
    return None


def _sheet_shape(mat):
    """How a material draws if it is an unlit sheet: (mode, picture node,
    colour factors, strength factors, alpha factors), mode "opaque" / "alpha"
    / "add"; or None."""
    node = _surface(mat)
    if node is None:
        return None
    alpha = []
    if node.type == "EMISSION":
        mode, emit = "opaque", node
    elif node.type in ("MIX_SHADER", "ADD_SHADER"):
        first = 1 if node.type == "MIX_SHADER" else 0
        a = _linked_from(node.inputs[first])[0]
        b = _linked_from(node.inputs[first + 1])[0]
        if a is None or b is None or a.type != "BSDF_TRANSPARENT" or b.type != "EMISSION":
            return None
        if a.inputs["Color"].links or tuple(a.inputs["Color"].default_value)[:3] != (1.0, 1.0, 1.0):
            return None
        emit = b
        if node.type == "ADD_SHADER":
            mode = "add"
        else:
            mode = "alpha"
            alpha = _sheet_factors(node.inputs[0], False)
            if alpha is None:
                return None
    else:
        return None
    colour = _sheet_factors(emit.inputs["Color"], True)
    strength = _sheet_factors(emit.inputs["Strength"], False)
    if colour is None or strength is None:
        return None
    texs = [f[1] for f in colour + strength + alpha if f[0] == "tex"]
    if not texs or any(t != texs[0] for t in texs):
        return None
    outs = {(where, f[2]) for where, fs in (("c", colour), ("s", strength), ("a", alpha)) for f in fs if f[0] == "tex"}
    # the picture's colour is the colour; its alpha only cuts it out; its
    # luminance only scales a glow that adds
    if not outs <= {("c", "Color"), ("a", "Alpha"), ("s", "Luminance")} or ("c", "Color") not in outs:
        return None
    if ("s", "Luminance") in outs and mode != "add":
        return None
    if mode == "alpha" and ("a", "Alpha") not in outs:
        return None
    return mode, texs[0], colour, strength, alpha


def _product(factors, ob, colour):
    import numpy as np
    v = np.ones(3) if colour else 1.0
    for f in factors:
        if f[0] == "const":
            v = v * (np.array(f[1]) if colour else f[1])
        elif f[0] == "obj":
            v = v * (np.array(tuple(ob.color)[:3]) if f[1] == "Color" else ob.color[3])
    return v


def _luminance_picture(img):
    """A copy of a picture with its alpha replaced by its luminance (linear,
    Blender's RGB to BW weights): the light sheet's scale on its colour."""
    import numpy as np
    w, h = img.size
    if not w or not h:
        return None     # a picture that does not load
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    rgb = px[:, :3]
    # a file from a newer Blender can name a colour space this one lacks
    # (read as blank): a byte picture's default, sRGB
    space = img.colorspace_settings.name or ("Linear Rec.709" if img.is_float else "sRGB")
    if space == "sRGB" and not img.is_float:
        rgb = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    px[:, 3] = np.clip(rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32), 0, 1)
    out = bpy.data.images.new(f"{img.name} glow", w, h, alpha=True)
    out.colorspace_settings.name = space
    out.pixels.foreach_set(px.ravel())
    out.pack()
    return out


def _unlit_sheets(scene, notes):
    import numpy as np
    shapes = {}
    for mat in bpy.data.materials:
        if mat.users and mat.node_tree and not _volume_only(mat):
            shape = _sheet_shape(mat)
            if shape:
                shapes[mat.name] = shape
    if not shapes:
        return
    # one material per tint: Object Info's colour and alpha are each object's
    groups = {}
    for ob in scene.objects:
        for slot in ob.material_slots:
            m = slot.material
            if m is None or m.name not in shapes:
                continue
            _, _, colour, strength, alpha = shapes[m.name]
            uses_obj = any(f[0] == "obj" for f in colour + strength + alpha)
            key = (m.name, tuple(round(c, 4) for c in ob.color) if uses_obj else None)
            groups.setdefault(key, []).append((ob, slot))
    glow_pictures = {}
    counts = {"opaque": 0, "alpha": 0, "add": 0, "unread": 0}
    # the first tint of a material keeps it, the others get copies, all made
    # before any is rewritten
    seen = set()
    work = []
    for (name, _), users in groups.items():
        src = bpy.data.materials[name]
        mat = src if name not in seen else src.copy()
        seen.add(name)
        if mat is not src:
            for _, slot in users:
                slot.material = mat
        work.append((mat, users))
    for mat, users in work:
        mode, tex, colour, strength, alpha = _sheet_shape(mat)
        ob = users[0][0]
        c = _product(colour, ob, True)
        s = float(_product(strength, ob, False))
        a = float(_product(alpha, ob, False)) if mode == "alpha" else 1.0
        nt = mat.node_tree
        out = _output(mat)
        pic = tex
        if mode == "add" and any(f[0] == "tex" and f[2] == "Luminance" for f in strength):
            if tex.image.name not in glow_pictures:
                glow_pictures[tex.image.name] = _luminance_picture(tex.image)
            img = glow_pictures[tex.image.name]
            if img is None:
                counts["unread"] += 1
                continue
            pic = nt.nodes.new("ShaderNodeTexImage")
            pic.image = img
            pic.interpolation = tex.interpolation
            pic.extension = tex.extension
            v = tex.inputs["Vector"]
            if v.links:
                nt.links.new(v.links[0].from_socket, pic.inputs["Vector"])
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1.0)
        bsdf.inputs["Roughness"].default_value = 1.0
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
        feed = pic.outputs["Color"]
        if np.any(np.abs(c - 1.0) > 1e-4):
            mul = nt.nodes.new("ShaderNodeMix")
            mul.data_type = "RGBA"
            mul.blend_type = "MULTIPLY"
            mul.inputs["Factor"].default_value = 1.0
            nt.links.new(feed, mul.inputs[6])
            mul.inputs[7].default_value = (float(c[0]), float(c[1]), float(c[2]), 1.0)
            feed = mul.outputs[2]
        nt.links.new(feed, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = s
        if mode == "alpha":
            if abs(a - 1.0) > 1e-4:
                m2 = nt.nodes.new("ShaderNodeMath")
                m2.operation = "MULTIPLY"
                nt.links.new(tex.outputs["Alpha"], m2.inputs[0])
                m2.inputs[1].default_value = a
                nt.links.new(m2.outputs[0], bsdf.inputs["Alpha"])
            else:
                nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
        for link in list(out.inputs["Surface"].links):
            nt.links.remove(link)
        nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
        r = dict(mat.get("reze") or {})
        r["unlit"] = True
        if mode != "opaque":
            r["castShadow"] = False
        if mode == "add":
            r["additive"] = True
        mat["reze"] = r
        counts[mode] += 1
    note(notes, f"unlit sheets: {counts['alpha']} cut out by their picture's alpha, {counts['add']} adding their light, "
                f"{counts['opaque']} solid — drawn as painted, taking no light (Object Info's tint folded in, "
                "one material per tint)" + (f"; {counts['unread']} left as they were, their picture unreadable" if counts["unread"] else ""))


# ── Sheer surfaces: Mix(Transparent, Principled) as the Principled's alpha ──
#
# Gauze, a dew drop, a butterfly's wing: a Principled mixed with a white
# Transparent BSDF, the mix factor its coverage. glTF reads coverage only from
# the Principled's Alpha, so these went out opaque: a jellyfish canopy of sheer
# organza came out solid white. The Principled is wired straight to the output
# with the coverage as its alpha. A coverage made by nodes that depend on the
# view (1 - |N·I| raised to a power, more cloth at the rim) cannot be a
# picture: it is evaluated over the surface as the scene camera sees it
# (_node_values, with the Geometry node's Normal and Incoming) and its
# on-screen mean (each face by its solid angle) is the alpha. A noise in it
# counts at its mean.


def _sheer_parts(mat):
    """(mix node, principled, principled's input index 1 or 2) when a
    material's surface is Mix(white Transparent, Principled), else None."""
    node = _surface(mat)
    if node is None or node.type != "MIX_SHADER":
        return None
    a = _linked_from(node.inputs[1])[0]
    b = _linked_from(node.inputs[2])[0]
    for clear, bsdf, k in ((a, b, 2), (b, a, 1)):
        if clear is not None and bsdf is not None and clear.type == "BSDF_TRANSPARENT" and bsdf.type == "BSDF_PRINCIPLED" \
                and not clear.inputs["Color"].links and min(tuple(clear.inputs["Color"].default_value)[:3]) > 0.999:
            return node, bsdf, k
    return None


def _seen_coverage(sock, mat, scene, obs):
    """The mean of a node-made coverage over `mat`'s faces on `obs` as the
    scene camera sees them, or None when its nodes cannot be read here."""
    import numpy as np
    from mathutils import Vector
    from bpy_extras.object_utils import world_to_camera_view
    cam = scene.camera
    eye = np.array(tuple(cam.matrix_world.translation)) if cam else np.array((0.0, 0.0, PROBE_HEIGHT))
    dg = bpy.context.evaluated_depsgraph_get()
    vals, weights = [], []
    for ob in obs:
        ev = ob.evaluated_get(dg)
        me = ev.to_mesh()
        try:
            idx = {i for i, s in enumerate(ob.material_slots) if s.material == mat}
            polys = [p for p in me.polygons if p.material_index in idx]
            if not polys:
                continue
            co = np.array([tuple(v.co) for v in me.vertices])
            lo, hi = co.min(0), co.max(0)
            local = np.array([tuple(p.center) for p in polys])
            mw = np.array(ob.matrix_world)
            nm = np.array(ob.matrix_world.to_3x3().inverted_safe().transposed())
            world = local @ mw[:3, :3].T + mw[:3, 3]
            n = np.array([tuple(p.normal) for p in polys]) @ nm.T
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
            to_eye = eye - world
            d = np.maximum(np.linalg.norm(to_eye, axis=1), 1e-6)
            inc = to_eye / d[:, None]
            area = np.array([p.area for p in polys]) * abs(np.linalg.det(mw[:3, :3])) ** (2 / 3)
            gen = (local - lo) / np.where(hi - lo > 1e-9, hi - lo, 1.0)
            v = _node_values(sock, gen, local, {"Normal": n, "Incoming": inc, "Position": world})
            if v is None:
                return None
            v = v if v.ndim == 1 else v.mean(1)
            w = area * np.abs((n * inc).sum(1)) / d ** 2
            if cam:
                inside = np.array([0 <= q.x <= 1 and 0 <= q.y <= 1 and q.z > 0
                                   for q in (world_to_camera_view(scene, cam, Vector(tuple(p))) for p in world)])
                if inside.any():
                    w = w * inside
            vals.append(np.broadcast_to(v, w.shape))
            weights.append(w)
        finally:
            ev.to_mesh_clear()
    if not vals:
        return None
    v, w = np.concatenate(vals), np.concatenate(weights)
    return float(np.clip((v * w).sum() / w.sum(), 0, 1)) if w.sum() > 0 else float(np.clip(v.mean(), 0, 1))


def _sheer_surfaces(scene, notes):
    done, names = [], set()
    for mat in bpy.data.materials:
        if not mat.users or not mat.node_tree or _volume_only(mat):
            continue
        parts = _sheer_parts(mat)
        if parts is None:
            continue
        mix, bsdf, k = parts
        if bsdf.inputs["Alpha"].links:
            continue
        fac = mix.inputs[0]
        if fac.links:
            obs = [ob for ob in scene.objects if ob.type == "MESH" and ob.visible_get() and not ob.hide_render
                   and any(s.material == mat for s in ob.material_slots)]
            f = _seen_coverage(fac, mat, scene, obs) if obs else None
            if f is None:
                continue    # nodes this cannot read: left as glTF writes it
            how = "as the scene camera sees it"
        else:
            f = float(fac.default_value)
            how = "constant"
        cover = f if k == 2 else 1.0 - f
        a = bsdf.inputs["Alpha"].default_value * cover
        nt = mat.node_tree
        out = _output(mat)
        for link in list(out.inputs["Surface"].links):
            nt.links.remove(link)
        nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
        bsdf.inputs["Alpha"].default_value = a
        done.append(f"{mat.name} {a:.2f} ({how})")
        names.add(mat.name)
    if done:
        note(notes, "sheer surfaces (a Principled mixed with Transparent) drawn at their coverage as alpha: " + ", ".join(done))
    return names


# ── Two-sided colours: a base colour that differs on a face's back ──
#
# Geometry's Backfacing choosing between two colours (a parasol pale on top
# and dark blue beneath) is one colour per side, which one glTF material
# cannot say. The faces are doubled, the copy turned round, and each side
# wears a one-sided copy of the material with its own colour.


def _backfacing_colours(mat):
    """(front rgb, back rgb) when a Principled's Base Color is a Mix of two
    constant colours by Geometry's Backfacing, else None."""
    bsdf = _surface(mat)
    if bsdf is None or bsdf.type != "BSDF_PRINCIPLED":
        return None
    node, _ = _linked_from(bsdf.inputs["Base Color"])
    if node is None:
        return None
    if node.type == "MIX" and node.data_type == "RGBA" and node.blend_type == "MIX":
        fac, a, b = node.inputs[0], node.inputs[6], node.inputs[7]
    elif node.type == "MIX_RGB" and node.blend_type == "MIX":
        fac, a, b = node.inputs[0], node.inputs[1], node.inputs[2]
    else:
        return None
    src, sock = _linked_from(fac)
    if src is None or src.type != "NEW_GEOMETRY" or sock.name != "Backfacing":
        return None
    ca = _constant_colour(*_linked_from(a)) if a.links else tuple(a.default_value)[:3]
    cb = _constant_colour(*_linked_from(b)) if b.links else tuple(b.default_value)[:3]
    return (ca, cb) if ca and cb else None


def _two_sided(scene, notes):
    import bmesh
    done, names = [], set()
    dg = bpy.context.evaluated_depsgraph_get()
    for mat in list(bpy.data.materials):
        if not mat.users or not mat.node_tree:
            continue
        cols = _backfacing_colours(mat)
        if cols is None:
            continue
        obs = [ob for ob in scene.objects if ob.type == "MESH" and any(s.material == mat for s in ob.material_slots)]
        back = mat.copy()
        back.name = f"{mat.name} back"
        for m, c in ((mat, cols[0]), (back, cols[1])):
            bsdf = _surface(m)
            sock = bsdf.inputs["Base Color"]
            for link in list(sock.links):
                m.node_tree.links.remove(link)
            sock.default_value = (c[0], c[1], c[2], 1.0)
            m.use_backface_culling = True
        for ob in obs:
            if ob.modifiers:
                ob.data = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
                ob.modifiers.clear()
            elif ob.data.users > 1:
                ob.data = ob.data.copy()
            idx = {i for i, s in enumerate(ob.material_slots) if s.material == mat}
            ob.data.materials.append(back)
            bi = len(ob.material_slots) - 1
            ob.material_slots[bi].link = "DATA"
            ob.material_slots[bi].material = back
            bm = bmesh.new()
            bm.from_mesh(ob.data)
            faces = [f for f in bm.faces if f.material_index in idx]
            dup = bmesh.ops.duplicate(bm, geom=faces)
            new = [g for g in dup["geom"] if isinstance(g, bmesh.types.BMFace)]
            bmesh.ops.reverse_faces(bm, faces=new)
            for f in new:
                f.material_index = bi
            bm.to_mesh(ob.data)
            bm.free()
        done.append(f"{mat.name} on {len(obs)} object(s)")
        names |= {mat.name, back.name}
    if done:
        note(notes, "two-sided colours (Backfacing picking the base colour): the faces doubled, each side one-sided with its own colour: "
                    + ", ".join(done))
    return names


# ── Emission by nodes: an Emission shader whose colour nodes make ──
#
# A sky card glowing a gradient kept in a colour attribute (Emission(Color
# Attribute)) went out as glTF's flat white glow, since the app reads no
# vertex colours: a pale wall where Blender draws blue mist. It is rewritten
# as the painted sheets are (a Principled with a black base and the colour as
# its emission, `reze.unlit`) so the colour bake (_baked_colours) puts the
# colour in a picture.


def _emission_surfaces(notes):
    done = []
    for mat in bpy.data.materials:
        if not mat.users or not mat.node_tree or _volume_only(mat):
            continue
        node = _surface(mat)
        if node is None or node.type != "EMISSION":
            continue
        c, s = node.inputs["Color"], node.inputs["Strength"]
        if s.links or s.default_value <= 0 or not _from_nodes(c):
            continue
        nt = mat.node_tree
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1.0)
        bsdf.inputs["Roughness"].default_value = 1.0
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
        nt.links.new(c.links[0].from_socket, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = s.default_value
        out = _output(mat)
        for link in list(out.inputs["Surface"].links):
            nt.links.remove(link)
        nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
        r = dict(mat.get("reze") or {})
        r["unlit"] = True
        mat["reze"] = r
        done.append(mat.name)
    if done:
        note(notes, f"glows coloured by nodes ({', '.join(done)}): drawn as painted sheets, their colour baked into a picture")
    return set(done)


# ── Seen from where the cast stands ──
#
# A material can ask where the eye is: Camera Data's distance (a mist painted
# onto far hills), Geometry's Incoming (a glow toward the sun), the Light
# Path's Is Camera Ray (a mist the eye sees and no lamp does). A bake has no
# eye, and glTF no such nodes. Each is answered from where the cast stands,
# which is where a stage is looked at from: the distance to that point, the
# direction to it, and a camera ray for every ray.


def _seen_from_the_cast(notes):
    cast = (0.0, 0.0, PROBE_HEIGHT)
    done = []
    for mat in bpy.data.materials:
        if not _mixed(mat):
            continue
        nt = mat.node_tree
        made = {}

        def position():
            if "geo" not in made:
                made["geo"] = nt.nodes.new("ShaderNodeNewGeometry")
            return made["geo"].outputs["Position"]

        def distance():
            if "distance" not in made:
                n = made["distance"] = nt.nodes.new("ShaderNodeVectorMath")
                n.operation = "DISTANCE"
                nt.links.new(position(), n.inputs[0])
                n.inputs[1].default_value = cast
            return made["distance"].outputs["Value"]

        def incoming():
            if "incoming" not in made:
                to = nt.nodes.new("ShaderNodeVectorMath")
                to.operation = "SUBTRACT"
                to.inputs[0].default_value = cast
                nt.links.new(position(), to.inputs[1])
                n = made["incoming"] = nt.nodes.new("ShaderNodeVectorMath")
                n.operation = "NORMALIZE"
                nt.links.new(to.outputs["Vector"], n.inputs[0])
            return made["incoming"].outputs["Vector"]

        def number(v):
            if v not in made:
                made[v] = nt.nodes.new("ShaderNodeValue")
                made[v].outputs[0].default_value = v
            return made[v].outputs[0]

        def rewire(out, source):
            for link in list(out.links):
                to = link.to_socket
                nt.links.remove(link)
                nt.links.new(source(), to)

        seen_only = False
        for n in list(nt.nodes):
            if n.type == "CAMERA":
                for name in ("View Distance", "View Z Depth"):
                    if n.outputs[name].links:
                        rewire(n.outputs[name], distance)
            elif n.type == "NEW_GEOMETRY":
                if n.outputs["Incoming"].links:
                    rewire(n.outputs["Incoming"], incoming)
            elif n.type == "LIGHT_PATH":
                for out in n.outputs:
                    if out.links and out.name.startswith("Is "):
                        eye = out.name == "Is Camera Ray"
                        seen_only = seen_only or eye
                        rewire(out, lambda v=1.0 if eye else 0.0: number(v))
        if made:
            done.append(mat.name)
        if seen_only:
            # what the Light Path shows the eye alone lights nothing: its glow
            # is no lamp (_glow_lamps)
            r = dict(mat.get("reze") or {})
            r["lamp"] = False
            mat["reze"] = r
    if done:
        note(notes, f"view-dependent nodes (camera distance, incoming, light path) answered from where the cast stands: {', '.join(sorted(done))}")


# ── Mixed surfaces: several shaders, written as the one glTF has ──
#
# glTF has one surface, Principled's. A surface mixed from several shaders —
# a mist's Emission over far hills by their distance, a leaf's Diffuse with
# its Translucent, a cut-out's Transparent by a picture's alpha — reads to
# glTF as nothing: the hills went out white and glowing, the leaves black
# with no picture. The mix is folded into one Principled: its base colour and
# glow the two sides' by the mix's factor, a Transparent side its alpha. What
# nodes then make of them the colour bake (_baked_colours) puts in pictures.

_FOLDS = ("BSDF_PRINCIPLED", "BSDF_DIFFUSE", "BSDF_TRANSLUCENT", "EMISSION")


def _clear(node):
    return node is not None and node.type == "BSDF_TRANSPARENT" and not node.inputs["Color"].links \
        and min(tuple(node.inputs["Color"].default_value)[:3]) > 0.999


def _folds(node, depth=0):
    """Whether a shader is one this can write as a Principled."""
    if node is None or depth > 8:
        return False
    if node.type in _FOLDS:
        return not (node.type in ("EMISSION", "BSDF_PRINCIPLED")
                    and node.inputs["Strength" if node.type == "EMISSION" else "Emission Strength"].links)
    if node.type == "MIX_SHADER":
        a, b = _linked_from(node.inputs[1])[0], _linked_from(node.inputs[2])[0]
        if _clear(a) or _clear(b):
            return _folds(b if _clear(a) else a, depth + 1)
        return _folds(a, depth + 1) and _folds(b, depth + 1)
    if node.type == "ADD_SHADER":
        a, b = _linked_from(node.inputs[0])[0], _linked_from(node.inputs[1])[0]
        return _folds(a, depth + 1) and _folds(b, depth + 1) and "EMISSION" in (a.type, b.type)
    return False


def _feed(sock):
    """An input as (the output feeding it or None, its own value)."""
    v = sock.default_value
    return (sock.links[0].from_socket if sock.links else None, tuple(v) if hasattr(v, "__len__") else float(v))


def _put(nt, sock, feed):
    for link in list(sock.links):
        nt.links.remove(link)
    if feed[0] is not None:
        nt.links.new(feed[0], sock)
    else:
        sock.default_value = feed[1]


def _blend(nt, fac, a, b, colour, kind="MIX"):
    """a·(1 − f) + b·f (or a·b, a + b) of two feeds, as a feed: a constant
    where all three are, else a Mix node."""
    if fac[0] is None and a[0] is None and b[0] is None:
        f = min(1.0, max(0.0, fac[1]))
        op = {"MIX": lambda x, y: x * (1 - f) + y * f, "MULTIPLY": lambda x, y: x * y, "ADD": lambda x, y: x + y}[kind]
        return (None, tuple(op(x, y) for x, y in zip(a[1][:3], b[1][:3])) + (1.0,)) if colour else (None, op(a[1], b[1]))
    if kind == "MIX" and fac[0] is None and (fac[1] <= 0 or fac[1] >= 1):
        return a if fac[1] <= 0 else b
    if kind == "MIX" and a == b:
        return a    # both sides the same: nothing to mix
    n = nt.nodes.new("ShaderNodeMix")
    n.data_type = "RGBA" if colour else "FLOAT"
    if colour:
        n.blend_type = kind
        n.clamp_result = False
    elif kind != "MIX":
        # a float Mix only mixes: a product is a Math node
        nt.nodes.remove(n)
        n = nt.nodes.new("ShaderNodeMath")
        n.operation = kind
        _put(nt, n.inputs[0], a)
        _put(nt, n.inputs[1], b)
        return (n.outputs[0], None)
    n.clamp_factor = True
    _put(nt, n.inputs[0], fac)
    _put(nt, n.inputs[6 if colour else 2], a)
    _put(nt, n.inputs[7 if colour else 3], b)
    return (n.outputs[2 if colour else 0], None)


_BLACK = (None, (0.0, 0.0, 0.0, 1.0))
_ONE = (None, 1.0)


def _glow_feed(nt, bsdf):
    """A Principled's glow, colour × strength, as a feed."""
    s = bsdf.inputs["Emission Strength"].default_value
    if s <= 0:
        return _BLACK
    return _blend(nt, _ONE, _feed(bsdf.inputs["Emission Color"]), (None, (s, s, s, 1.0)), True, "MULTIPLY")


def _set_glow(nt, bsdf, glow):
    _put(nt, bsdf.inputs["Emission Color"], glow)
    bsdf.inputs["Emission Strength"].default_value = 0.0 if glow[0] is None and max(glow[1][:3]) <= 0 else 1.0


def _one_principled(nt, node, unlit):
    """The Principled that stands for a shader (_folds says it can); `unlit`
    collects those made from an Emission, which have no surface of their own."""
    t = node.type
    if t == "BSDF_PRINCIPLED":
        return node
    if t in ("BSDF_DIFFUSE", "BSDF_TRANSLUCENT", "EMISSION"):
        p = nt.nodes.new("ShaderNodeBsdfPrincipled")
        p.inputs["Roughness"].default_value = 1.0
        p.inputs["Specular IOR Level"].default_value = 0.0
        if t == "EMISSION":
            p.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1.0)
            _put(nt, p.inputs["Emission Color"], _feed(node.inputs["Color"]))
            p.inputs["Emission Strength"].default_value = node.inputs["Strength"].default_value
            unlit.add(p)
        else:
            # light through a leaf is the leaf's colour: its Translucent is
            # its surface seen from behind
            _put(nt, p.inputs["Base Color"], _feed(node.inputs["Color"]))
            if node.inputs["Normal"].links:
                nt.links.new(node.inputs["Normal"].links[0].from_socket, p.inputs["Normal"])
        return p
    if t == "ADD_SHADER":
        a = _one_principled(nt, _linked_from(node.inputs[0])[0], unlit)
        b = _one_principled(nt, _linked_from(node.inputs[1])[0], unlit)
        keep, other = (b, a) if a in unlit and b not in unlit else (a, b)
        _set_glow(nt, keep, _blend(nt, _ONE, _glow_feed(nt, keep), _glow_feed(nt, other), True, "ADD"))
        return keep
    fac = _feed(node.inputs[0])
    na, nb = _linked_from(node.inputs[1])[0], _linked_from(node.inputs[2])[0]
    if _clear(na) or _clear(nb):
        # a Transparent side is what the other does not cover
        p = _one_principled(nt, nb if _clear(na) else na, unlit)
        cover = fac if _clear(na) else _blend(nt, fac, _ONE, (None, 0.0), False)
        alpha = _feed(p.inputs["Alpha"])
        _put(nt, p.inputs["Alpha"], cover if alpha == _ONE else _blend(nt, _ONE, alpha, cover, False, "MULTIPLY"))
        return p
    a, b = _one_principled(nt, na, unlit), _one_principled(nt, nb, unlit)
    keep = b if a in unlit and b not in unlit else a
    base = _blend(nt, fac, _feed(a.inputs["Base Color"]), _feed(b.inputs["Base Color"]), True)
    glow = _blend(nt, fac, _glow_feed(nt, a), _glow_feed(nt, b), True)
    alpha = _blend(nt, fac, _feed(a.inputs["Alpha"]), _feed(b.inputs["Alpha"]), False)
    if a not in unlit and b not in unlit:
        for key in ("Roughness", "Metallic"):
            _put(nt, keep.inputs[key], _blend(nt, fac, _feed(a.inputs[key]), _feed(b.inputs[key]), False))
    elif a in unlit and b in unlit:
        unlit.add(keep)
    _put(nt, keep.inputs["Base Color"], base)
    _set_glow(nt, keep, glow)
    _put(nt, keep.inputs["Alpha"], alpha)
    return keep


def _mixed(mat):
    """A material whose surface is a mix this folds: a Mix or Add Shader that
    is more than one shader over a Transparent, which glTF's exporter and the
    sheets and sheer surfaces above already read."""
    if not mat.users or not mat.node_tree or _volume_only(mat) or _haze_card(mat):
        return False
    node = _surface(mat)
    if node is None or node.type not in ("MIX_SHADER", "ADD_SHADER") or not _folds(node):
        return False
    if node.type == "MIX_SHADER":
        a, b = _linked_from(node.inputs[1])[0], _linked_from(node.inputs[2])[0]
        if (_clear(a) and b.type in ("BSDF_PRINCIPLED", "EMISSION")) or (_clear(b) and a.type in ("BSDF_PRINCIPLED", "EMISSION")):
            return False
    return True


def _mixed_surfaces(notes):
    done = []
    for mat in bpy.data.materials:
        if not _mixed(mat):
            continue
        node = _surface(mat)
        nt = mat.node_tree
        bsdf = _one_principled(nt, node, set())
        out = _output(mat)
        for link in list(out.inputs["Surface"].links):
            nt.links.remove(link)
        nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
        done.append(mat.name)
    if done:
        note(notes, f"mixed surfaces (shaders mixed by a factor) written as one Principled, their colours and glow mixed by it: {', '.join(sorted(done))}")
    return set(done)


# ── Tinted pictures: a picture times what nodes make ──
#
# A material with a picture keeps the picture's UVs, so its colours cannot be
# baked into an atlas of their own. Where its base colour is the picture
# times something nodes make (a colour attribute's tint, a mist's dimming),
# glTF can say picture × one colour: the nodes' mean over the object, baked
# by Cycles to its vertices with the picture held white. A glow made by nodes
# goes out as its mean the same way. An object each gets its own copy of the
# material, since a mist dims a far ring of trees more than the ones ashore.

TINT_OBJECTS = 16   # objects wearing one material that each get their own mean


def _upstream(socket, seen=None):
    """Every node feeding a socket."""
    seen = seen if seen is not None else {}
    for link in socket.links:
        n = link.from_node
        if n.name not in seen:
            seen[n.name] = n
            for i in n.inputs:
                _upstream(i, seen)
    return list(seen.values())


def _surface_mean(scene, ob, mat, source):
    """The mean of a colour output over `ob`'s faces that wear `mat`."""
    import numpy as np
    nt = mat.node_tree
    out = _output(mat)
    held = out.inputs["Surface"].links[0].from_socket
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(source, em.inputs["Color"])
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    dg = bpy.context.evaluated_depsgraph_get()
    cp = bpy.data.objects.new("reze_mean_part", bpy.data.meshes.new_from_object(ob.evaluated_get(dg)))
    cp.matrix_world = ob.matrix_world
    scene.collection.objects.link(cp)
    me = cp.data
    attr = me.color_attributes.new("reze_mean", "FLOAT_COLOR", "POINT")
    me.color_attributes.active_color = attr
    for o in scene.objects:
        o.select_set(False)
    cp.select_set(True)
    bpy.context.view_layer.objects.active = cp
    c = scene.cycles
    keep = (scene.render.engine, c.samples)
    try:
        scene.render.engine = "CYCLES"
        c.samples = 4
        bpy.ops.object.bake(type="EMIT", target="VERTEX_COLORS")
        px = np.empty(len(me.vertices) * 4, dtype=np.float32)
        me.color_attributes["reze_mean"].data.foreach_get("color", px)
        idx = {i for i, s in enumerate(cp.material_slots) if s.material == mat}
        verts = sorted({v for p in me.polygons if p.material_index in idx for v in p.vertices})
        return px.reshape(-1, 4)[verts, :3].astype(np.float64).mean(0) if verts else None
    finally:
        scene.render.engine, c.samples = keep
        bpy.data.objects.remove(cp)
        bpy.data.meshes.remove(me)
        nt.links.new(held, out.inputs["Surface"])
        nt.nodes.remove(em)


def _tinted_pictures(scene, notes, only):
    done = []
    for mat in list(bpy.data.materials):
        if mat.name not in only or not mat.users or not mat.node_tree:
            continue
        bsdf = _surface(mat)
        if bsdf is None or bsdf.type != "BSDF_PRINCIPLED":
            continue
        if not any(n.type == "TEX_IMAGE" for n in mat.node_tree.nodes):
            continue
        base, glow = bsdf.inputs["Base Color"], bsdf.inputs["Emission Color"]
        tint = _from_nodes(base)
        lit = _from_nodes(glow) and bsdf.inputs["Emission Strength"].default_value > 0
        if not tint and not lit:
            continue
        pictures = [n for n in _upstream(base) if n.type == "TEX_IMAGE" and n.image and _uv_vector_ok(n)] if tint else []
        if len(pictures) > 1:
            continue    # two pictures mixed: no one picture to tint
        obs = [ob for ob in scene.objects if ob.type == "MESH" and ob.visible_get() and not ob.hide_render and ob.data.polygons
               and any(s.material == mat for s in ob.material_slots)]
        if not obs:
            continue
        each = [(obs[0], mat)]
        for ob in obs[1:] if len(obs) <= TINT_OBJECTS else []:
            m = mat.copy()
            for slot in ob.material_slots:
                if slot.material == mat:
                    slot.material = m
            each.append((ob, m))
        for ob, m in each:
            nt = m.node_tree
            b = _surface(m)
            base, glow = b.inputs["Base Color"], b.inputs["Emission Color"]
            if lit:
                mean = _surface_mean(scene, ob, m, glow.links[0].from_socket)
                if mean is not None:
                    top = max(float(mean.max()), 1e-6) * b.inputs["Emission Strength"].default_value
                    _put(nt, glow, (None, tuple(float(v) for v in mean / max(float(mean.max()), 1e-6)) + (1.0,)))
                    b.inputs["Emission Strength"].default_value = top
            if tint:
                pic = next((n for n in nt.nodes if pictures and n.name == pictures[0].name), None)
                white = nt.nodes.new("ShaderNodeRGB")
                white.outputs[0].default_value = (1.0, 1.0, 1.0, 1.0)
                moved = []
                if pic is not None:
                    for link in list(pic.outputs["Color"].links):
                        moved.append(link.to_socket)
                        nt.links.remove(link)
                        nt.links.new(white.outputs[0], moved[-1])
                mean = _surface_mean(scene, ob, m, base.links[0].from_socket)
                for to in moved:
                    nt.links.new(pic.outputs["Color"], to)
                nt.nodes.remove(white)
                if mean is None:
                    continue
                colour = (None, tuple(float(v) for v in mean) + (1.0,))
                if pic is None:
                    _put(nt, base, colour)
                else:
                    # picture × colour, as glTF's exporter reads a base colour factor
                    mul = nt.nodes.new("ShaderNodeMix")
                    mul.data_type = "RGBA"
                    mul.blend_type = "MULTIPLY"
                    mul.inputs[0].default_value = 1.0
                    nt.links.new(pic.outputs["Color"], mul.inputs[6])
                    mul.inputs[7].default_value = colour[1]
                    _put(nt, base, (mul.outputs[2], None))
        done.append(f"{mat.name} on {len(obs)} object(s)")
    if done:
        note(notes, "tinted pictures (a picture times a colour nodes make): the picture times the nodes' mean over each object: " + ", ".join(done))


# ── The stage's mirror ──
#
# Blender mirrors the scene in a still lake or a polished floor; the app's
# materials reflect the sky or a soft capture. Its floor is the one surface
# that draws the scene again, folded through its plane. So a flat, level,
# glossy surface of one colour is marked as the stage's mirror, and the app
# lays its mirror floor there in that colour. The largest one: there is one
# mirror to a scene.

MIRROR_ROUGHNESS = 0.2  # a Principled this smooth reads as a mirror
MIRROR_AREA = 16.0      # m²: a pool or a floor, not a tabletop
MIRROR_LEVEL = 0.005    # m its vertices may leave their plane


def _mirror_surface(scene, notes):
    best = None
    for ob in scene.objects:
        if ob.type != "MESH" or ob.hide_render or not ob.data.polygons:
            continue
        mats = {s.material for s in ob.material_slots if s.material}
        if len(mats) != 1:
            continue
        mat = next(iter(mats))
        bsdf = _surface(mat) if mat.node_tree else None
        if bsdf is None or bsdf.type != "BSDF_PRINCIPLED":
            continue
        ins = bsdf.inputs
        if any(ins[k].links for k in ("Base Color", "Roughness", "Metallic", "Alpha")):
            continue
        if ins["Roughness"].default_value > MIRROR_ROUGHNESS or ins["Alpha"].default_value < 0.999:
            continue
        zs = [(ob.matrix_world @ v.co).z for v in ob.data.vertices]
        if max(zs) - min(zs) > MIRROR_LEVEL:
            continue
        area = _world_area(ob)
        if area >= MIRROR_AREA and (best is None or area > best[0]):
            best = (area, ob, mat, bsdf)
    if best is None:
        return
    area, ob, mat, bsdf = best
    ins = bsdf.inputs
    metal = float(ins["Metallic"].default_value)
    level = ins.get("Specular IOR Level") or ins.get("Specular")
    f0 = 0.08 * (float(level.default_value) if level else 0.5) * (1 - metal) + max(ins["Base Color"].default_value[:3]) * metal
    r = dict(mat.get("reze") or {})
    r["mirror"] = {"reflectivity": round(min(1.0, f0), 4), "roughness": round(float(ins["Roughness"].default_value), 4)}
    mat["reze"] = r
    note(notes, f"mirror: {ob.name} ({mat.name}) is flat, level and glossy over {area:.0f} m²; the app lays its mirror floor there")


# ── Names the app can file ──
#
# The app keeps each material's maps (normal, roughness and metal, glow) in
# files named for the material, every character outside A-Z a-z 0-9 _ . -
# written as an underscore. Two names in Chinese of one length (远山 · 雾中群峰,
# 湖石 · 斑驳岩面) are then one file name, and the hills wore the rocks' glow.
# A material whose file name is taken gets a number after its name.


def _file_names(notes):
    import re
    def filed(name):
        return re.sub(r"[^A-Za-z0-9_.-]", "_", name).lower()
    used = [m for m in bpy.data.materials if m.users and m.node_tree and not _volume_only(m)]
    taken, renamed = set(), []
    for mat in sorted(used, key=lambda m: m.name):
        if filed(mat.name) in taken:
            base, n = mat.name, 2
            while filed(f"{base} {n}") in taken or f"{base} {n}" in bpy.data.materials:
                n += 1
            mat.name = f"{base} {n}"
            renamed.append(mat.name)
        taken.add(filed(mat.name))
    if renamed:
        note(notes, f"materials numbered so the app files their maps apart: {', '.join(renamed)}")


# ── Stated looks: the surface Blender describes, not the one its name suggests ──
#
# The app gives a lit material whose NAME reads as water or glass its own
# Water or Glass look (stageLookFor: WATER_*, *_Glass, *_Lens), unless the
# file states a look; an empty look is "none, draw what the file says". A
# Principled that transmits little is no clear surface whatever its name: a
# dark glossy pool with node-made ripples (WATER_V3_...) was drawn as the
# app's pale water, a dark glass panel and a warm lens as clear glass. Each
# lit Principled transmitting under half states the empty look.


def _stated_looks(notes):
    stated = 0
    for mat in bpy.data.materials:
        if not mat.users or not mat.node_tree or _volume_only(mat):
            continue
        r = dict(mat.get("reze") or {})
        if r.get("unlit") or "look" in r:
            continue
        node = _surface(mat)
        if node is None or node.type != "BSDF_PRINCIPLED":
            continue
        t = node.inputs["Transmission Weight"]
        if t.links or t.default_value >= 0.5:
            continue
        r["look"] = ""
        mat["reze"] = r
        stated += 1
    if stated:
        note(notes, f"looks: {stated} lit Principled material(s) state no surface look, so the app draws them as Blender "
                    "describes them rather than by a look their name suggests (water, glass)")


# ── Numbers from nodes: a roughness or metal made by nodes, as its mean ──
#
# glTF carries roughness and metal as a number or a picture. One made by nodes
# (a noise mapped to 0.22..0.42: wet stone, glossy in patches) went out as
# glTF's default of 1, a matte floor where Blender draws a reflecting one. It
# is evaluated over the surface (_node_values: a noise at its mean) and its
# mean is the number.


def _fold_node_numbers(scene, notes):
    import numpy as np
    done = []
    for mat in bpy.data.materials:
        if not mat.users or not mat.node_tree or _volume_only(mat):
            continue
        bsdf = _surface(mat)
        if bsdf is None or bsdf.type != "BSDF_PRINCIPLED":
            continue
        for key in ("Roughness", "Metallic"):
            sock = bsdf.inputs[key]
            if not sock.links or _image_fed(sock, ("Color", "Alpha")):
                continue
            obs = [ob for ob in scene.objects if ob.type == "MESH" and ob.data.vertices
                   and any(s.material == mat for s in ob.material_slots)]
            if not obs:
                continue
            vals = []
            for ob in obs[:16]:
                co = np.array([tuple(v.co) for v in ob.data.vertices])
                if len(co) > 4096:
                    co = co[np.random.default_rng(5).choice(len(co), 4096, replace=False)]
                lo, hi = co.min(0), co.max(0)
                gen = (co - lo) / np.where(hi - lo > 1e-9, hi - lo, 1.0)
                _RAMPS[0] = True
                try:
                    v = _node_values(sock, gen, co)
                finally:
                    _RAMPS[0] = False
                if v is None:
                    vals = None
                    break
                vals.append(v if v.ndim == 1 else v.mean(1))
            if not vals:
                continue
            mean = float(np.clip(np.concatenate(vals).mean(), 0, 1))
            for link in list(sock.links):
                mat.node_tree.links.remove(link)
            sock.default_value = mean
            done.append(f"{mat.name} {key.lower()} {mean:.2f}")
    if done:
        note(notes, "numbers from nodes, as their mean over the surface: " + ", ".join(done))


# ── Instances made real ──


def _coplanar(scene, notes, lift=0.002, min_area=0.05):
    """Surfaces of different objects that lie in one plane facing the same way
    — a runway's top laid flush on its base, a dance floor on a deck. Cycles
    picks one per ray and never flickers; a depth buffer cannot tell them
    apart and they fight. The smaller of each pair (the one laid ON the other)
    is lifted along the plane's normal by `lift` metres: under a pixel at any
    distance the app is viewed from, and enough to settle the order."""
    from collections import defaultdict
    dg = bpy.context.evaluated_depsgraph_get()
    planes = defaultdict(lambda: defaultdict(list))   # plane -> object -> [(area, lo, hi)]
    normals = {}
    for ob in scene.objects:
        if ob.type != "MESH" or not ob.visible_get() or ob.hide_render or not ob.data.polygons:
            continue
        ev = ob.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ob.matrix_world
        nm = mw.to_3x3().inverted_safe().transposed()
        sc = abs(mw.to_scale().x * mw.to_scale().y)
        for p in me.polygons:
            if p.area * sc < min_area:
                continue
            n = (nm @ p.normal).normalized()
            c = mw @ p.center
            key = (round(n.x, 2), round(n.y, 2), round(n.z, 2), round(n.dot(c) / 0.002))
            vs = [mw @ me.vertices[i].co for i in p.vertices]
            lo = [min(v[k] for v in vs) for k in range(3)]
            hi = [max(v[k] for v in vs) for k in range(3)]
            planes[key][ob.name].append((p.area * sc, lo, hi))
            normals[key] = n
        ev.to_mesh_clear()
    total = defaultdict(float)
    for by in planes.values():
        for name, faces in by.items():
            total[name] += sum(f[0] for f in faces)
    shared = defaultdict(float)   # (small, big) -> overlapping area, and the normal
    normal_of = {}
    for key, by in planes.items():
        if len(by) < 2:
            continue
        # Overlap AREA in the plane, not contact: pleats side by side share an
        # edge and must not count. The axis the normal runs along is dropped.
        n = normals[key]
        flat = max(range(3), key=lambda k: abs(n[k]))
        axes = [k for k in range(3) if k != flat]

        def overlap(a, b):
            area = 1.0
            for k in axes:
                ext = min(a[2][k], b[2][k]) - max(a[1][k], b[1][k])
                if ext <= 0.01:
                    return 0.0
                area *= ext
            return area

        names = sorted(by, key=lambda k: (total[k], k))
        for i, small in enumerate(names):
            for big in names[i + 1:]:
                a = sum(overlap(x, y) for x in by[small][:400] for y in by[big][:400])
                if a > 0:
                    shared[(small, big)] += a
                    normal_of[(small, big)] = n
    # LAID ON, not touching: the overlap is a real share of the smaller object
    # (a runway's top), not the caps of two columns that happen to meet.
    pairs = [(s_, b_) for (s_, b_), a in shared.items() if a >= 0.25 or (a >= 0.01 and a >= 0.1 * total[s_])]
    # Layered from the biggest down, so a surface laid on a lifted one goes
    # above it rather than back level with it.
    offset = {}
    for small, big in sorted(pairs, key=lambda p: (-total[p[1]], -total[p[0]], p)):
        k = offset.get(big, 0.0) + lift
        before = offset.get(small, 0.0)
        if k > before:
            offset[small] = k
            ob = scene.objects[small]
            ob.matrix_world.translation += normal_of[(small, big)] * (k - before)
            note(notes, f"{small}: flush on {big} — lifted {k * 1000:.0f} mm so the two do not flicker")


def _realize(scene, notes):
    """Geometry-node scatters, particle instances and collection instances as
    real objects: glTF has no instances, and a scatter exported as its base."""
    view = bpy.context.view_layer

    def only(ob):
        for o in view.objects:
            o.select_set(False)
        ob.select_set(True)
        view.objects.active = ob

    def shown(source):
        """The copies just made real, rendering: they inherit the instanced
        object's switches, and a particle's object is usually hidden from render
        (a collection's own hidden members stay hidden, as Blender draws them)."""
        for o in bpy.context.selected_objects:
            if o != source:
                o.hide_render = False
                o.hide_set(False)

    for ob in list(scene.objects):
        if not ob.visible_get() or ob.hide_render:
            continue
        if ob.instance_type == "COLLECTION" and ob.instance_collection:
            only(ob)
            bpy.ops.object.duplicates_make_real(use_base_parent=True, use_hierarchy=True)
            note(notes, f"{ob.name}: a collection instance, made real")
        elif ob.type == "MESH" and any(ps.settings.type == "HAIR" and ps.settings.render_type in ("OBJECT", "COLLECTION")
                                       for ps in ob.particle_systems):
            # hair is a scatter that stands still (grass, pebbles): real geometry
            only(ob)
            bpy.ops.object.duplicates_make_real()
            shown(ob)
            if not ob.show_instancer_for_render:
                ob.hide_render = True
            note(notes, f"{ob.name}: scattered instances, made real")
    realize = None
    for ob in list(scene.objects):
        if ob.type in ("MESH", "CURVE", "SURFACE", "META", "FONT") and ob.visible_get() and not ob.hide_render \
                and any(m.type == "NODES" for m in ob.modifiers):
            # Converting keeps a scatter's instances as instances, which the
            # mesh then drops: realize them at the end of the stack first.
            if realize is None:
                realize = bpy.data.node_groups.new("reze_realize", "GeometryNodeTree")
                realize.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
                realize.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
                gi = realize.nodes.new("NodeGroupInput")
                go = realize.nodes.new("NodeGroupOutput")
                rn = realize.nodes.new("GeometryNodeRealizeInstances")
                realize.links.new(gi.outputs[0], rn.inputs[0])
                realize.links.new(rn.outputs[0], go.inputs[0])
            ob.modifiers.new("reze_realize", "NODES").node_group = realize
            only(ob)
            try:
                bpy.ops.object.convert(target="MESH")
                note(notes, f"{ob.name}: geometry nodes, made real")
            except RuntimeError as e:
                note(notes, f"{ob.name}: geometry nodes could not be made real ({e})")


# ── Particles ──
#
# A Blender EMITTER system becomes the app's generated particle effect — the one
# a Unity stage's systems draw through (lib/unity-particles.ts) — so sparks,
# embers, snow and petals keep moving in the app instead of standing frozen at
# the frame the export ran. glTF carries none of it: the systems go to
# extras.reze.particlesJson in Unity's ParticleSystem terms, and each emitter as
# a pair of empties ps<k>_NNN (its emitting axis, then its sideways axis, each
# one metre long; metresPerUnit 1, so the effect's units are metres).
#
# What carries: count over the frame range as a rate, lifetime and its random,
# size and its random, random rotation and spin, an emitter that started before
# the scene (prewarm). THE FLIGHT is read off the simulation at the exported
# frame (_measured_flight): the mean velocity and size of the live particles
# at each age, so damping, drag, force fields and a size texture carry as
# Blender ran them; with too few alive, normal velocity, velocity along the
# object's axes and gravity stand in. Blender's speeds are per simulation
# second (a frame is `timestep` of them), turned into real ones. The emitter's
# shape is its mesh's bounds: a flat mesh is a box across it that emits along
# its normal, a round one a sphere that emits outward, anything else a box
# sending every way. A collection's members each get their share of the
# particles. The picture is the instanced object's image texture, or a soft
# dot of its colour, laid over (an emissive one added); an instance made only
# of light is rendered by Cycles and added. Not carried: physics other than
# Newtonian, each particle's own wander (brownian, turbulence), children, and
# anything a particle does over its life in nodes.


def _soft_dot(size=64):
    import numpy as np
    y, x = np.mgrid[0:size, 0:size]
    r = np.hypot(x - (size - 1) / 2, y - (size - 1) / 2) / (size / 2)
    a = np.clip(1 - r, 0, 1) ** 2
    px = np.ones((size, size, 4), np.float32)
    px[..., 3] = a
    img = bpy.data.images.new("reze_dot", size, size, alpha=True)
    img.pixels.foreach_set(px.ravel())
    return img


def _png(img, max_size=512):
    """An image as base64 PNG bytes, no larger than max_size across."""
    copy = img.copy()
    w, h = copy.size
    if max(w, h) > max_size:
        k = max_size / max(w, h)
        copy.scale(max(1, round(w * k)), max(1, round(h * k)))
    path = os.path.join(tempfile.mkdtemp(prefix="reze_ps_"), "p.png")
    copy.filepath_raw = path
    copy.file_format = "PNG"
    copy.save()
    with open(path, "rb") as f:
        data = f.read()
    bpy.data.images.remove(copy)
    return base64.b64encode(data).decode("ascii")


def _instance_look(ob):
    """(picture image or None, linear colour, emission strength, size of the instance)
    from an instanced object."""
    extent = max(ob.dimensions) or 1.0
    mat = next((s.material for s in ob.material_slots if s.material), None) if ob.type == "MESH" else None
    image, colour, strength = None, (1.0, 1.0, 1.0), 0.0
    node = _surface(mat) if mat and mat.node_tree else None
    if node is not None and node.type == "BSDF_PRINCIPLED":
        i = node.inputs
        src, _ = _linked_from(i["Base Color"])
        image = src.image if src is not None and src.type == "TEX_IMAGE" else None
        colour = tuple(i["Base Color"].default_value)[:3] if not i["Base Color"].links else (1.0, 1.0, 1.0)
        strength = i["Emission Strength"].default_value if not i["Emission Strength"].links else 1.0
        e = i["Emission Color"]
        esrc, _ = _linked_from(e)
        if esrc is not None and esrc.type == "TEX_IMAGE":
            image = image or esrc.image
            ecol = (1.0, 1.0, 1.0)
        else:
            ecol = _constant_colour(esrc, None) if esrc is not None else tuple(e.default_value)[:3]
        if strength > 0 and ecol and max(ecol) > 0:
            colour, strength = ecol, strength
        else:
            strength = 0.0
    elif node is not None and node.type == "EMISSION":
        src, _ = _linked_from(node.inputs["Color"])
        image = src.image if src is not None and src.type == "TEX_IMAGE" else None
        colour = (1.0, 1.0, 1.0) if image else (_constant_colour(src, None) if src is not None else tuple(node.inputs["Color"].default_value)[:3]) or (1.0, 1.0, 1.0)
        strength = node.inputs["Strength"].default_value if not node.inputs["Strength"].links else 1.0
    elif mat is not None:
        colour = tuple(mat.diffuse_color)[:3]
    return image, colour, strength, extent


def _instanced_meshes(settings):
    """The mesh objects a system draws, each with its share of the particles:
    one object, or a collection's members (Blender picks one per particle at
    random, or draws the whole collection on each)."""
    if settings.render_type == "OBJECT":
        ob = settings.instance_object
        return [(ob, 1.0)] if ob is not None and ob.type == "MESH" else []
    meshes = [o for o in (settings.instance_collection.all_objects if settings.instance_collection else []) if o.type == "MESH"]
    if not meshes:
        return []
    if settings.use_whole_collection:     # the first stands for the group (see _particles' note)
        return [(meshes[0], 1.0)]
    return [(o, 1.0 / len(meshes)) for o in meshes]


SHADERS_THAT_ONLY_GLOW = {"EMISSION", "BSDF_TRANSPARENT", "MIX_SHADER", "ADD_SHADER", "HOLDOUT"}


def _only_glows(mat):
    """A material made of light and nothing that takes light: emission, seen
    through or mixed with transparency (a neon edge, a spark). Drawn added."""
    if not mat or not mat.node_tree:
        return False
    out = _output(mat)
    if out is None or not out.inputs["Surface"].links:
        return False
    stack, emits = [_linked_from(out.inputs["Surface"])[0]], False
    while stack:
        n = stack.pop()
        if n is None:
            continue
        if n.type not in SHADERS_THAT_ONLY_GLOW:
            return False
        if n.type == "EMISSION":
            emits = emits or n.inputs["Strength"].links or n.inputs["Strength"].default_value > 0
        for i in n.inputs:
            if i.type == "SHADER" and i.links:
                stack.append(_linked_from(i)[0])
    return bool(emits)


def _instance_sprite(inst, scene, px=64):
    """THE INSTANCE AS CYCLES DRAWS IT: the object alone, from a three-quarter
    view, orthographic, over nothing — so a cube glowing only at its edges
    (emission mixed with transparency by a Fresnel) is that, not a guess at it.
    (premultiplied linear RGBA (px, px, 4), the picture's width in metres)."""
    import numpy as np
    from mathutils import Matrix, Vector
    scale = inst.matrix_world.to_scale()
    co = np.array([tuple(v.co) for v in inst.data.vertices]) * np.array(scale) if inst.data.vertices else np.zeros((1, 3))
    radius = float(np.linalg.norm(co, axis=1).max()) or 0.5
    width = 2.2 * radius
    tmp = bpy.data.scenes.new("reze_sprite")
    world = bpy.data.worlds.new("reze_sprite")
    world.use_nodes = True
    for n in world.node_tree.nodes:
        if n.type == "BACKGROUND":
            n.inputs["Strength"].default_value = 0.0
    tmp.world = world
    r = tmp.render
    r.engine = "CYCLES"
    tmp.cycles.samples = 64
    tmp.cycles.use_denoising = False
    tmp.cycles.device = scene.cycles.device
    r.film_transparent = True
    r.resolution_x = r.resolution_y = px
    r.resolution_percentage = 100
    r.image_settings.file_format = "OPEN_EXR"
    r.image_settings.color_mode = "RGBA"
    ob = bpy.data.objects.new("reze_sprite", inst.data)
    ob.matrix_world = Matrix.Diagonal(Vector((scale.x, scale.y, scale.z, 1.0)))
    tmp.collection.objects.link(ob)
    cam_data = bpy.data.cameras.new("reze_sprite")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = width
    cam = bpy.data.objects.new("reze_sprite_cam", cam_data)
    view = Vector((1.0, -1.3, 0.9)).normalized()
    cam.location = view * (radius * 4 + 1)
    cam.rotation_euler = (-view).to_track_quat("-Z", "Y").to_euler()
    tmp.collection.objects.link(cam)
    tmp.camera = cam
    path = os.path.join(tempfile.mkdtemp(prefix="reze_sprite_"), "sprite.exr")
    r.filepath = path
    try:
        bpy.ops.render.render(write_still=True, scene=tmp.name)
        img = bpy.data.images.load(path)
        out = np.empty(px * px * 4, dtype=np.float32)
        img.pixels.foreach_get(out)
        bpy.data.images.remove(img)
    finally:
        bpy.data.objects.remove(ob)
        bpy.data.objects.remove(cam)
        bpy.data.cameras.remove(cam_data)
        bpy.data.scenes.remove(tmp)
        bpy.data.worlds.remove(world)
        shutil.rmtree(os.path.dirname(path), ignore_errors=True)
    return out.reshape(px, px, 4).astype(np.float64), width


SPRITE_TEXELS = 8


def _sprite_png(premul, texels=SPRITE_TEXELS):
    """An additive particle's picture from the instance's rendered light.

    POOLED SMALL: a spark is a few pixels across on screen and the app samples
    one texel per pixel, unfiltered — a 64-texel cube of one-texel edges came
    out as whichever edge or gap each pixel hit. Averaged down to `texels`, a
    texel holds what a pixel of Cycles' render holds.

    COVERAGE FROM THE LIGHT: the app adds colour × alpha, then divides the sum
    by the summed alpha before its view transform. A thin bright edge at low
    coverage became a colour twenty times over range, clipped to white, then
    faded — grey dots. So alpha is the light's brightest channel (up to 1) and
    the colour the light over it: in range wherever the light is, white only
    where Cycles' pixel would be white too. The picture is that colour over
    its brightest, sRGB-encoded; the tint (returned) brings the light back.
    (base64 PNG, tint)."""
    import numpy as np
    light = np.clip(premul[..., :3], 0, None)
    n = light.shape[0]
    if n > texels and n % texels == 0:
        f = n // texels
        light = light.reshape(texels, f, texels, f, 3).mean(axis=(1, 3))
    a = np.clip(light.max(axis=-1), 0, 1)
    straight = np.where(a[..., None] > 1e-4, light / np.maximum(a[..., None], 1e-4), 0.0)
    top = float(straight.max()) or 1.0
    s = np.clip(straight / top, 0, 1)
    enc = np.where(s <= 0.0031308, s * 12.92, 1.055 * np.power(s, 1 / 2.4) - 0.055)
    h, w = a.shape
    img = bpy.data.images.new("reze_sprite_png", w, h, alpha=True)
    px = np.concatenate([enc, a[..., None]], axis=-1).astype(np.float32)
    img.pixels.foreach_set(px.ravel())
    img.pack()      # a generated picture copies as its generator (black) unless packed
    data = _png(img)
    bpy.data.images.remove(img)
    return data, top


FLIGHT_BINS = 16
FLIGHT_TOGETHER = 0.7   # |mean velocity| over mean speed at or past which they fly together


def _measured_flight(ob, psys, scene, k):
    """THE FLIGHT AS BLENDER SIMULATED IT, read off the particles alive at the
    exported frame: their mean velocity and size at each age, as velocity over
    lifetime (world axes, metres a second) and size over lifetime. That carries
    whatever the simulation did — gravity held back by damping and drag to a
    drift, a force field's push, a size texture over age — where the app's
    module-by-module rules would fall a damped ember a hundred metres.
    ONE VELOCITY FOR ALL: the app moves every particle by the table, so it is
    only the flight when they fly together (a drift, a stream). Sent every way
    (a burst, a fountain's spray) their mean is near nothing and would stand
    them still — then the modules carry it.
    k turns Blender's simulation seconds into real ones. None when too few live
    or when they do not fly together."""
    import numpy as np
    scene.frame_set(scene.frame_current)
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    eps = next((p for p in ev.particle_systems if p.name == psys.name), None)
    if eps is None:
        return None
    alive = [p for p in eps.particles if p.alive_state == "ALIVE" and p.lifetime > 0]
    if len(alive) < 32:
        return None
    age = np.clip(np.array([(scene.frame_current - p.birth_time) / p.lifetime for p in alive]), 0, 0.9999)
    vel = np.array([tuple(p.velocity) for p in alive]) * k
    if np.linalg.norm(vel.mean(0)) < FLIGHT_TOGETHER * np.linalg.norm(vel, axis=1).mean():
        return None
    size = np.array([p.size for p in alive])
    b = (age * FLIGHT_BINS).astype(int)
    v_bins, s_bins = [None] * FLIGHT_BINS, [None] * FLIGHT_BINS
    for i in range(FLIGHT_BINS):
        m = b == i
        if m.sum() >= 3:
            v_bins[i], s_bins[i] = vel[m].mean(0), float(size[m].mean())
    known = [i for i in range(FLIGHT_BINS) if v_bins[i] is not None]
    if len(known) < FLIGHT_BINS // 2:
        return None
    for i in range(FLIGHT_BINS):     # ages no live particle has reached hold the nearest
        if v_bins[i] is None:
            j = min(known, key=lambda j: abs(j - i))
            v_bins[i], s_bins[i] = v_bins[j], s_bins[j]
    return np.array(v_bins), np.array(s_bins)


def _table(values):
    v = [round(float(x), 5) for x in values]
    return {"mode": 1, "lo": min(v), "hi": max(v), "curve": v}


def _emitter_frame(ob):
    """The emitter's shape and axes from its mesh: (shape dict, origin, z axis, x axis), world space."""
    import numpy as np
    from mathutils import Vector
    me = ob.data
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    lo, hi = co.min(0), co.max(0)
    centre_l = (lo + hi) / 2
    m = ob.matrix_world
    axes = [m.col[k].to_3d() for k in range(3)]
    scale = [a.length for a in axes]
    dims = (hi - lo) * np.array(scale)
    units = [a.normalized() for a in axes]
    origin = m @ Vector(centre_l.tolist())
    flat = int(np.argmin(dims))
    shape = {"on": True, "type": 5, "radius": 1.0, "radiusThickness": 1.0, "angle": 0.0, "arc": 360.0, "length": 0.0,
             "position": [0.0, 0.0, 0.0], "rotation": [0.0, 0.0, 0.0], "scale": [1.0, 1.0, 1.0], "randomDirection": 0.0}
    if dims[flat] < 0.01 * max(dims.max(), 1e-6):
        # a sheet: a box across it, sending along its normal
        others = [k for k in range(3) if k != flat]
        z, x = units[flat], units[others[0]]
        normal = np.zeros(3)
        for poly in me.polygons:
            normal += np.array(poly.normal) * poly.area
        if normal[flat] < 0:
            z = -z
        shape["scale"] = [float(dims[others[0]]), float(dims[others[1]]), 0.0]
        return shape, origin, z, x, "a sheet"
    r = np.linalg.norm((co - centre_l) * np.array(scale), axis=1)
    if r.mean() > 0 and r.std() / r.mean() < 0.03 and dims.max() / max(dims.min(), 1e-6) < 1.05:
        shape.update(type=0, radius=float(r.mean()), radiusThickness=0.0)
        return shape, origin, units[2], units[0], "a sphere"
    shape["scale"] = [float(dims[0]), float(dims[1]), float(dims[2])]
    shape["randomDirection"] = 1.0
    return shape, origin, units[2], units[0], "a box sending every way"


def _curve(lo, hi=None):
    hi = lo if hi is None else hi
    return {"mode": 0, "lo": lo, "hi": lo} if abs(hi - lo) < 1e-9 else {"mode": 3, "lo": min(lo, hi), "hi": max(lo, hi)}


def _particles(scene, notes):
    """Emitter systems as the app's particle effects: (classes, empties made)."""
    import numpy as np
    from mathutils import Matrix
    fps = scene.render.fps / (scene.render.fps_base or 1.0)
    g = (abs(scene.gravity[2]) / 9.81) if scene.use_gravity else 0.0
    classes, keys = [], {}
    stage = scene.collection
    for ob in list(scene.objects):
        if ob.type != "MESH" or not ob.visible_get() or ob.hide_render or not ob.particle_systems:
            continue
        for psys in ob.particle_systems:
            st = psys.settings
            if st.type != "EMITTER":
                continue
            if st.render_type not in ("OBJECT", "COLLECTION"):
                note(notes, f"{ob.name} / {psys.name}: renders as {st.render_type.lower()}, which Blender's renderers draw as nothing; left out")
                continue
            if st.physics_type not in ("NEWTON", "NO"):
                note(notes, f"{ob.name} / {psys.name}: {st.physics_type.lower()} physics is not carried; left out")
                continue
            meshes = _instanced_meshes(st)
            if not meshes:
                note(notes, f"{ob.name} / {psys.name}: instances nothing drawable; left out")
                continue
            if st.render_type == "COLLECTION" and st.use_whole_collection:
                note(notes, f"{ob.name} / {psys.name}: draws its whole collection on each particle; "
                            f"only {meshes[0].name} is carried")
            span = max((st.frame_end - st.frame_start) / fps, 1.0 / fps)
            life = st.lifetime / fps
            # A FRAME IS `timestep` OF THE SIMULATION'S SECONDS (0.04 by
            # default, whatever the frame rate), so its speeds run k times
            # faster in real seconds: 1.2 at 30 fps.
            k = st.timestep * st.time_tweak * fps
            speed = st.normal_factor * k
            rnd = st.factor_random * k
            shape, origin, z, x, kind = _emitter_frame(ob)
            if rnd > 0:
                shape["randomDirection"] = max(shape["randomDirection"], min(1.0, rnd / max(speed + rnd, 1e-6)))
                speed = speed if speed > 0 else rnd
            spin = st.angular_velocity_factor * k if (st.use_rotations and st.angular_velocity_mode != "NONE") else 0.0
            flight = None
            try:
                flight = _measured_flight(ob, psys, scene, k)
            except Exception as e:  # noqa: BLE001 — the modules below stand in
                note(notes, f"{ob.name} / {psys.name}: the flight could not be read off the simulation ({e})")
            # velocity along the object's axes, in Unity's world axes (Blender
            # (x, y, z) → glTF (x, z, −y) → Unity (−x, y, z) of glTF)
            av = st.object_align_factor
            world_v = ob.matrix_world.to_3x3() @ av * k if any(abs(c) > 1e-6 for c in av) else None
            velocity = {
                "linear": [_curve(-world_v.x), _curve(world_v.z), _curve(-world_v.y)],
                "orbital": [_curve(0.0)] * 3, "offset": [_curve(0.0)] * 3, "radial": _curve(0.0),
                "speedModifier": _curve(1.0), "world": True,
            } if world_v is not None else None
            gravity = _curve(g * st.effector_weights.gravity * k * k)
            size_over_life = None
            if flight is not None:
                # the measured flight IS the motion: no start speed, no gravity
                v, sz = flight
                speed, gravity = 0.0, _curve(0.0)
                velocity = {"linear": [_table(-v[:, 0]), _table(v[:, 2]), _table(-v[:, 1])],
                            "orbital": [_curve(0.0)] * 3, "offset": [_curve(0.0)] * 3, "radial": _curve(0.0),
                            "speedModifier": _curve(1.0), "world": True}
                birth = st.particle_size * (1 - st.size_random / 2)
                if birth > 0 and np.ptp(sz) > 0.05 * birth:
                    size_over_life = {"separate": False, "x": _table(sz / birth), "y": _table(sz / birth)}
            for inst, share in meshes:
                mat = next((s.material for s in inst.material_slots if s.material), None)
                sprite = None
                if _only_glows(mat):
                    premul, extent = _instance_sprite(inst, scene)
                    picture, top = _sprite_png(premul)
                    sprite, image, colour, strength = picture, None, (1.0, 1.0, 1.0), top
                else:
                    image, colour, strength, extent = _instance_look(inst)
                size = st.particle_size * extent
                spec = {
                    "duration": span, "looping": True, "prewarm": st.frame_start < scene.frame_start,
                    "scalingMode": 1, "simulationSpace": 1, "max": max(1, round(st.count * share)),
                    "lifetime": _curve(life * (1 - st.lifetime_random), life),
                    "speed": _curve(speed),
                    "size3D": False,
                    "size": [_curve(size * (1 - st.size_random), size)] * 3,
                    "rotation3D": False,
                    "rotation": _curve(0.0, 2 * math.pi * st.rotation_factor_random) if st.use_rotations else _curve(0.0),
                    "rotationX": _curve(0.0), "rotationY": _curve(0.0),
                    "color": {"mode": 0, "lo": [1, 1, 1, 1], "hi": [1, 1, 1, 1]},
                    "gravity": gravity,
                    "emission": {"on": True, "rate": _curve(st.count * share / span), "bursts": []},
                    "shape": shape,
                    "sizeOverLife": size_over_life,
                    "rotationOverLife": {"on": True, "z": _curve(spin)} if spin else None,
                    "colorOverLife": None, "uv": None, "clamp": None, "noise": None, "custom": None,
                    "velocity": velocity,
                    "renderer": {"mode": 0, "pivot": [0.0, 0.0, 0.0], "lengthScale": 2.0, "velocityScale": 0.0,
                                 "linear": True, "alignment": 0},
                }
                glow = strength > 0
                key = (st.name, ob.name, inst.name, image.name if image else None, tuple(round(c, 4) for c in colour), round(strength, 4))
                if key not in keys:
                    if sprite is not None:
                        picture = sprite
                    else:
                        dot = None if image else _soft_dot()
                        picture = _png(image or dot)
                        if dot:
                            bpy.data.images.remove(dot)
                    layer = {"scale": [1.0, 1.0], "offset": [0.0, 0.0], "rotation": 0.0, "tiling": False, "speed": [0.0, 0.0], "srgb": True}
                    tint = [c * (strength if glow else 1.0) for c in colour]
                    material = {"layers": {"main": layer}, "mainPow": [1, 1, 1, 0], "color": tint + [1.0], "redAlphaMain": False,
                                "plusPow": [1, 1, 1, 0], "plusColor": [1, 1, 1, 1], "redAlphaPlus": False, "plusStrength": 0,
                                "plusColorOn": 0, "plusAlphaOn": 0, "plusMode": 0, "redAlphaMask": False, "maskStrength": 0,
                                # Unity's blend factors: One adds (a glow), OneMinusSrcAlpha lays over
                                "dstBlend": 1 if glow else 10}
                    keys[key] = len(classes)
                    label = f"{st.name} ({ob.name})" if len(meshes) == 1 else f"{st.name} ({ob.name}, {inst.name})"
                    classes.append({"name": label, "prefix": f"ps{len(classes)}_", "emitters": 0,
                                    "metresPerUnit": 1.0, "spec": spec, "material": material,
                                    "textures": [{"png": picture, "srgb": True}], "_points": []})
                c = classes[keys[key]]
                c["emitters"] += 1
                for axis in (z, x):
                    n = len(c["_points"]) + 1
                    e = bpy.data.objects.new(f"{c['prefix']}{n:03d}", None)
                    e.empty_display_type = "SINGLE_ARROW"
                    e.matrix_world = Matrix.Translation(origin) @ axis.to_track_quat("Z", "Y").to_matrix().to_4x4()
                    stage.objects.link(e)
                    c["_points"].append(e.name)
                how = ("as Cycles draws it, added" if sprite is not None else "glowing") if glow else "laid over"
                note(notes, f"{ob.name} / {psys.name}" + (f" / {inst.name}" if len(meshes) > 1 else "") +
                            f": {round(st.count * share)} particles over {span:.1f}s, {life:.1f}s each, from {kind}, {how}"
                            + (", its flight read off the simulation" if flight is not None else "") + " — drawn as a particle effect")
        # "Show Emitter" off: Blender renders the particles and not the mesh
        if not ob.show_instancer_for_render and any(ps.settings.type == "EMITTER" for ps in ob.particle_systems):
            ob.hide_render = True
    for c in classes:
        c.pop("_points")
    return classes


# ── Lights ──
#
# THE APP'S LAMPS ARE UNITY'S, Blender's are Cycles', and glTF carries only the
# part the two agree on. The loader divides Blender's watts by π (Unity's
# lit term has none) and that much is exact; what glTF cannot say is the rest
# of how a Cycles light behaves, and each gap here is a number the app reads:
#
#   - REACH. glTF writes no range, and the app fades every lamp to nothing at
#     its range — 10 m when none is given — by (1 − (d/R)⁴)². A rig 7 m up was
#     lighting its own deck at a fraction of its power. Each lamp now states
#     the distance where it falls under RANGE_FLOOR of white, which Cycles'
#     plain inverse square never cuts.
#   - SIZE. A point in the app gets brighter without limit as a surface comes
#     close; a Cycles area light cannot — beside it a wall sees the panel's
#     radiance and no more. The app's bulb (near: the inverse square held flat
#     inside it) is set so the peak matches: a panel of area A at radiance L
#     peaks at L, and a point of the same on-axis intensity L·A peaks at
#     L·A/near², so near = √(A/π). A sphere light's bulb is its radius.
#   - AREA LIGHTS become spots: a hemisphere cone, at four times the power,
#     which is a panel's on-axis intensity (P/π where a point's is P/4π).
#   - A light's exposure, its colour temperature and an unnormalised area's
#     size fold into its colour and power.

RANGE_FLOOR = 0.002   # app light units: a lamp this dim is dark on any albedo
LAMP_CAP = 256        # the app's lamps, all told


def _blackbody(kelvin):
    """Linear RGB of a black body, normalised to its brightest channel
    (Tanner Helland's fit, linearised)."""
    t = max(1000.0, min(40000.0, kelvin)) / 100.0
    r = 255.0 if t <= 66 else 329.698727446 * ((t - 60) ** -0.1332047592)
    g = 99.4708025861 * math.log(t) - 161.1195681661 if t <= 66 else 288.1221695283 * ((t - 60) ** -0.0755148492)
    b = 255.0 if t >= 66 else (0.0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307)
    srgb = [max(0.0, min(255.0, c)) / 255.0 for c in (r, g, b)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    top = max(lin) or 1.0
    return [c / top for c in lin]


def _reach(energy, colour):
    """Metres to where a point or spot of this power falls under RANGE_FLOOR:
    its app intensity is P/(4π²) per channel (the loader's P/4π/683·683/π)."""
    peak = energy * max(colour) / (4 * math.pi ** 2)
    return round(min(300.0, max(10.0, math.sqrt(max(peak, 0.0) / RANGE_FLOOR))), 2)


# A PANEL'S CONE. The app shapes a spot by aim², aim running linearly in the
# cosine from the outer edge to the inner; a Lambertian panel falls as cos θ.
# Outer 179°, inner 74.5° is the least-squares fit of the one to the other
# over the hemisphere: exact on the axis, within 0.15 everywhere.
LAMBERT_CONE = {"angle": 179.0, "innerAngle": 74.5}


def _lamp_extras(ob, near, panel=False):
    L = ob.data
    if L.type == "SUN":
        return
    # A light with glossy visibility off fills the room and puts no highlight
    # on anything — a stage rig's way of lighting a shiny floor without
    # flaring it. The app's lamp says so with specular: false.
    glossy = getattr(ob, "visible_glossy", True)
    ob["reze"] = {"range": _reach(L.energy, tuple(L.color)), "near": round(max(near, 0.02), 4),
                  **(LAMBERT_CONE if panel else {}), **({} if glossy else {"specular": False})}


def _lights(scene, notes):
    for ob in scene.objects:
        if ob.type != "LIGHT" or not ob.visible_get() or ob.hide_render:
            continue
        L = ob.data
        exposure = getattr(L, "exposure", 0.0)
        if exposure:
            L.energy *= 2.0 ** exposure
            L.exposure = 0.0
        if getattr(L, "use_temperature", False):
            k = _blackbody(L.temperature)
            L.color = (L.color[0] * k[0], L.color[1] * k[1], L.color[2] * k[2])
            L.use_temperature = False
        if L.type == "AREA":
            w = L.size
            h = L.size_y if L.shape in ("RECTANGLE", "ELLIPSE") else L.size
            area = w * h * (math.pi / 4 if L.shape in ("DISK", "ELLIPSE") else 1.0)
            if hasattr(L, "normalize") and not L.normalize:
                L.energy *= area
            spread = getattr(L, "spread", math.pi)
            power = L.energy * 4.0
            colour = tuple(L.color)
            L.type = "SPOT"
            L = ob.data
            L.energy = power
            L.color = colour
            L.spot_size = min(spread, math.pi)
            L.spot_blend = 1.0
            _lamp_extras(ob, math.sqrt(area / math.pi), panel=spread >= math.pi * 0.99)
            note(notes, f"{ob.name}: an area light, as a hemisphere spot of its on-axis power, its bulb the panel's size")
        else:
            _lamp_extras(ob, getattr(L, "shadow_soft_size", 0.0))


# ── Glowing surfaces as lamps ──
#
# Cycles lights a room from everything that glows — a neon tube, an LED strip,
# a screen — and the app only blooms an emissive surface; it lights nothing.
# So each glowing surface also brings lamps that throw what it emits into the
# room, in Cycles' terms: a surface of emission strength S and colour c has
# radiance L = S·c, and a patch of area A on-axis intensity L·A (a Lambertian
# emitter).
#
#   - a broad, flat panel facing one way (a screen) → a spot along its normal,
#     a hemisphere cone at on-axis intensity L·A, its bulb √(A/π);
#   - anything else (tubes, strips, bulbs, signs) emits every way: points along
#     its length, together of intensity L·A/4 — a closed surface's mean over
#     all directions — gathered into GLOW_CELL cells so a hundred LEDs on one
#     bar are one lamp, and the strongest kept up to the app's lamp cap.
#
# Named "<object> glow" so they can be told apart. A surface whose glow comes
# from nodes (a picture, a gradient) is left to bloom, with a note.

GLOW_CELL = 1.0          # metres
GLOW_MIN = 0.05          # app intensity at 1 m below which a cell lights nothing
PANEL_MIN_AREA = 0.5     # m², a flat emitter smaller than this is a point


def _emission_of(mat):
    """(radiance rgb, from-a-picture) of a material's glow, or None."""
    if not mat or not mat.node_tree:
        return None
    node = _surface(mat)
    if node is None:
        return None
    if node.type == "EMISSION":
        c, s = node.inputs["Color"], node.inputs["Strength"]
        if s.links:
            return None
        col = tuple(c.default_value)[:3]
        return (tuple(v * s.default_value for v in col), bool(c.links))
    if node.type != "BSDF_PRINCIPLED":
        return None
    c, s = node.inputs["Emission Color"], node.inputs["Emission Strength"]
    if s.links or s.default_value <= 0:
        return None
    col = tuple(c.default_value)[:3]
    if c.links:
        folded = _constant_colour(*_linked_from(c))
        if folded is None:
            return ((s.default_value,) * 3, True)
        col = folded
    return (tuple(v * s.default_value for v in col), False)


def _haze_card(mat):
    """One of the haze's glow cards (_glow_cards): air, not a surface."""
    r = (mat.get("reze") or {}) if mat else {}
    return bool(r.get("additive") or r.get("cover"))


def _glow_lamps(scene, notes):
    import numpy as np
    from mathutils import Vector
    existing = sum(1 for ob in scene.objects if ob.type == "LIGHT" and ob.visible_get() and not ob.hide_render)
    budget = max(0, LAMP_CAP - existing - 8)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    cells = {}      # (ix, iy, iz, facing) → [intensity rgb (Cycles W/sr), Σ weight·position, Σ weight, names, Σ weight·normal, faces (centre, area, spread), materials]
    panels = []     # (position, normal, radiance, area, name)
    pictured = set()
    for ob in list(scene.objects):
        if ob.type != "MESH" or not ob.visible_get() or ob.hide_render:
            continue
        # the haze's glow cards are air, not a surface that lights the room
        if any(_haze_card(sl.material) for sl in ob.material_slots):
            continue
        glows = {}
        for i, slot in enumerate(ob.material_slots):
            if slot.material and (slot.material.get("reze") or {}).get("lamp") is False:
                continue    # seen by the eye alone (_seen_from_the_cast)
            e = _emission_of(slot.material)
            if e and max(e[0]) > 0:
                if e[1]:
                    pictured.add(slot.material.name)
                    continue
                glows[i] = np.array(e[0], dtype=np.float64)
        if not glows:
            continue
        ev = ob.evaluated_get(depsgraph)
        me = ev.to_mesh()
        try:
            mw = ob.matrix_world
            n3 = mw.to_3x3().inverted_safe().transposed()
            by = {}
            for p in me.polygons:
                if p.material_index not in glows:
                    continue
                c = mw @ p.center
                n = (n3 @ p.normal)
                # world area: the face's own, through the object's scale
                area = p.area * abs(mw.to_3x3().determinant()) ** (2 / 3)
                if n.length > 0:
                    n.normalize()
                # its spread about its centre, as an even sheet: a quad's is a
                # third of its corners' (a strip that is one long quad has its
                # length here, not in where its centre falls)
                corners = np.array([tuple(mw @ me.vertices[v].co) for v in p.vertices]) - np.array(c)
                spread = corners.T @ corners / (3 * len(corners))
                by.setdefault(p.material_index, []).append((np.array(c), np.array(n), area, spread))
        finally:
            ev.to_mesh_clear()
        for i, faces in by.items():
            L = glows[i]
            mname = ob.material_slots[i].material.name
            centres = np.array([f[0] for f in faces])
            normals = np.array([f[1] for f in faces])
            areas = np.array([f[2] for f in faces])
            spreads = [f[3] for f in faces]
            A = float(areas.sum())
            if A <= 0:
                continue
            # A PANEL is most of its area facing one axis — a sheet, or a thin
            # slab glowing on both sides (each side its own spot).
            axis = np.linalg.eigh((normals * areas[:, None]).T @ normals)[1][:, -1]
            along = normals @ axis
            rest = np.ones(len(faces), dtype=bool)
            if areas[np.abs(along) > 0.9].sum() > 0.85 * A:
                for side in (1.0, -1.0):
                    pick = along * side > 0.9
                    As = float(areas[pick].sum())
                    if As >= PANEL_MIN_AREA:
                        centre = (centres[pick] * areas[pick, None]).sum(0) / As
                        # ONE PLANE, not a run of parallel strips: neon frames
                        # spaced down a tunnel all face the same way, and as one
                        # spot at their middle they lit the tunnel's axis and
                        # none of its walls. Spread along the normal past a
                        # quarter of the panel's own size is strips, lit as points.
                        depth = np.sqrt(((centres[pick] - centre) @ axis) ** 2 @ areas[pick] / As)
                        if depth > 0.25 * math.sqrt(As):
                            continue
                        panels.append((centre, axis * side, L, As, ob.name, {mname}))
                        rest &= ~pick
            # each face's share, L·a/4 every way, into its cell
            for c, nrm, a, sp in zip(centres[rest], normals[rest], areas[rest], [spreads[j] for j in np.flatnonzero(rest)]):
                # binned by the way the face looks too (its main axis and
                # sign), so a slab's two glowing sides are two emitters, each
                # where its face is, not one bulb in the slab's middle
                side = int(np.argmax(np.abs(nrm)))
                key = (*np.floor(c / GLOW_CELL).astype(int).tolist(), side * 2 + int(nrm[side] > 0))
                w = float(a * max(L))
                cell = cells.setdefault(key, [np.zeros(3), np.zeros(3), 0.0, set(), np.zeros(3), [], set()])
                cell[0] += L * a / 4
                cell[1] += c * w
                cell[2] += w
                cell[3].add(ob.name)
                cell[4] += nrm * w
                cell[5].append((c, a, sp))
                cell[6].add(mname)
    for name in sorted(pictured):
        note(notes, f"{name}: its glow comes from nodes (a picture or a gradient), so it blooms but lights nothing")

    lamps = []      # (peak, kind, position, normal, intensity, bulb, name, tube half-axis or None, materials)
    for centre, normal, L, A, name, mats in panels:
        I = L * A                                   # on-axis, Cycles W/sr
        lamps.append((max(I) / math.pi, "panel", centre + normal * 0.05, normal, I, math.sqrt(A / math.pi), name, None, mats))
    for key, (I, pw, w, names, nw, faces, mats) in cells.items():
        if w <= 0:
            continue
        name = sorted(names)[0] + (f" +{len(names) - 1}" if len(names) > 1 else "")
        # A CELL THAT GLOWS ONE WAY (a strip's single face, a sign's front) is
        # a Lambertian emitter, not a bulb: it sends all of its π·L·A into the
        # half space it faces, L·A on its axis falling as the cosine. As a
        # point (L·A/4 every way) half of it went into the wall behind and the
        # room in front got half — measured on a single glowing sheet before a
        # white wall: 0.36 of Cycles' light as a point, 0.98 as this. Faces of
        # one bin that still look several ways (a tube's curve) keep the
        # point, their mean over directions.
        facing = nw / w
        if float(np.linalg.norm(facing)) > 0.9:
            n = facing / float(np.linalg.norm(facing))
            # A STRIP IS A TUBE: a run of faces long across its face and thin
            # (a neon line) is lit as the app's tube lamp along it — its light
            # the segment's, its reflection in a glossy wall a band, where a
            # point gave a dot. Its length from the faces' spread along their
            # main axis (√3·σ is the half-length of an even run), its width the
            # area over that, and the bulb half the width — the strip's own
            # size, so the panel beside it is lit from centimetres away. (The
            # cell's half-size, 0.5 m, held its light flat across the whole
            # half metre around it.)
            fc = np.array([f[0] for f in faces])
            fa = np.array([f[1] for f in faces])
            centre = (fc * fa[:, None]).sum(0) / fa.sum()
            # the cell's spread across its face: where its faces sit, and each
            # face's own
            off = fc - centre
            cov = (off * fa[:, None]).T @ off / fa.sum() + sum(f[2] * f[1] for f in faces) / fa.sum()
            flatten = np.eye(3) - np.outer(n, n)
            cov = flatten @ cov @ flatten
            vals, vecs = np.linalg.eigh(cov)
            half = math.sqrt(3 * max(float(vals[-1]), 0.0))
            width = float(fa.sum()) / max(2 * half, 1e-6)
            if half > 2 * width:
                u = vecs[:, -1]
                lamps.append((max(I * 4) / math.pi, "panel", centre + n * 0.005, n, I * 4, max(width / 2, 0.005), name, u * half, mats))
                continue
            lamps.append((max(I * 4) / math.pi, "panel", pw / w + n * 0.05, n, I * 4, GLOW_CELL / 2, name, None, mats))
            continue
        lamps.append((max(I) / math.pi, "point", pw / w, None, I, GLOW_CELL / 2, name, None, mats))
    lamps = [l for l in lamps if l[0] >= GLOW_MIN]
    lamps.sort(key=lambda l: -l[0])
    kept, dropped = lamps[:budget], lamps[budget:]
    for k, (peak, kind, pos, normal, I, near, name, tube, _mats) in enumerate(kept):
        top = float(max(I))
        data = bpy.data.lights.new(f"{name} glow {k + 1}", "SPOT" if kind == "panel" else "POINT")
        data.color = tuple(float(v) / top for v in I)
        # Blender writes a point's and a spot's watts as P/4π per steradian
        data.energy = 4 * math.pi * top
        data.shadow_soft_size = 0.0
        if kind == "panel":
            data.spot_size = math.pi
            data.spot_blend = 1.0
        ob = bpy.data.objects.new(data.name, data)
        ob.location = Vector(pos.tolist())
        if normal is not None:
            ob.rotation_euler = Vector(normal.tolist()).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(ob)
        _lamp_extras(ob, near, panel=kind == "panel")
        if tube is not None:
            # glTF axes, metres: the lamp is its position ± this
            ob["reze"] = {**ob["reze"].to_dict(), "tube": [round(float(tube[0]), 4), round(float(tube[2]), 4), round(float(-tube[1]), 4)]}
    # A GLOW THE LAMPS CARRY stays out of the app's reflection capture: the
    # lamps already draw its reflection in every glossy surface, and the
    # capture's picture of the strip put it there a second time (the tunnel's
    # walls a fifth too bright). Only where all of a material's glow was kept.
    carried = set().union(*(l[8] for l in kept)) - set().union(*(l[8] for l in dropped)) if kept else set()
    for mname in carried:
        m = bpy.data.materials.get(mname)
        if m is not None:
            m["reze"] = {**(m["reze"].to_dict() if "reze" in m else {}), "inProbe": False}
    # a new object's matrix_world is the identity until the scene updates, and
    # the haze cards that follow find each lamp's box by it — without this
    # every glowing-surface lamp sat at the origin, outside a far-end cloud
    bpy.context.view_layer.update()
    if kept:
        tubes = sum(1 for l in kept if l[7] is not None)
        note(notes, f"glowing surfaces: {len(kept)} lamp(s) throwing their light into the room "
                    f"({tubes} strip tube(s), {sum(1 for l in kept if l[1] == 'panel') - tubes} panel spot(s), "
                    f"{sum(1 for l in kept if l[1] == 'point')} point(s))")
    if dropped:
        share = sum(l[0] for l in dropped) / max(1e-9, sum(l[0] for l in lamps))
        note(notes, f"glowing surfaces: {len(dropped)} weaker lamp(s) left out at the app's {LAMP_CAP}-lamp cap ({share:.0%} of the glow)")


# ── The room's own light: ambient and haze ──
#
# AMBIENT. Cycles bounces a pink rig's light off the deck and the walls, so a
# shadow on that stage is pink. The app's diffuse ambient is nine spherical-
# harmonic coefficients (extras.reze.ambient.sh, glTF axes, the basis the
# loader evaluates: c0 + c1·y + c2·z + c3·x + c4·xy + c5·yz + c6·(3z² − 1) +
# c7·xz + c8·(x² − y²)), and their value multiplies albedo — Unity's units, so
# it is irradiance over π. It is measured, not guessed: Cycles renders the
# room around where the cast stands as a small panorama, with every light and
# glow as Blender has them, the irradiance it delivers is integrated for a
# spread of normals, and the coefficients are fitted to it. The lamps the app
# draws light surfaces directly; this is what those surfaces, the world and
# the haze send back.
#
# HAZE. A volume (a Principled Volume or Volume Scatter box, or the world's
# volume) becomes the app's distance fog (extras.reze.fog, glTF metres): per
# vertex, the colour is pulled toward the fog's by 1 − f, f = 1 − σ·(depth −
# d₀), σ the volume's extinction and d₀ how far the scene camera stands
# outside the box. The fog's colour is the light the haze scatters toward the
# eye once it is thick enough to hide what is behind it: its albedo × the
# radiance the lamps deliver, averaged over the volume (isotropic, no
# shadowing). It is uniform: a beam through it is not drawn.

PROBE_HEIGHT = 1.2


def _cycles_device(scene):
    """Cycles on a GPU when there is one; the name of what it runs on."""
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
            try:
                prefs.compute_device_type = kind
            except TypeError:
                continue
            prefs.get_devices()
            if any(d.type != "CPU" for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type != "CPU"
                scene.cycles.device = "GPU"
                return kind
    except Exception:  # noqa: BLE001 — any trouble here means CPU
        pass
    scene.cycles.device = "CPU"
    return "CPU"


def _probe_render(scene, at, width=128):
    """The room seen from `at` as an equirect panorama (centre +X, up +Z), as
    linear float pixels (H, W, 3), with Cycles."""
    import numpy as np
    from mathutils import Vector
    cam_data = bpy.data.cameras.new("reze_probe_cam")
    cam_data.type = "PANO"
    if hasattr(cam_data, "panorama_type"):
        cam_data.panorama_type = "EQUIRECTANGULAR"
    else:
        cam_data.cycles.panorama_type = "EQUIRECTANGULAR"
    cam = bpy.data.objects.new("reze_probe_cam", cam_data)
    cam.location = Vector(at)
    cam.rotation_euler = (math.pi / 2, 0.0, -math.pi / 2)
    scene.collection.objects.link(cam)
    r = scene.render
    keep = (scene.camera, r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage, r.filepath,
            r.image_settings.file_format, scene.cycles.samples, scene.cycles.use_denoising)
    path = os.path.join(tempfile.mkdtemp(prefix="reze_probe_"), "probe.hdr")
    try:
        scene.camera = cam
        r.engine = "CYCLES"
        r.resolution_x, r.resolution_y, r.resolution_percentage = width, width // 2, 100
        scene.cycles.samples = 64
        scene.cycles.use_denoising = True
        r.image_settings.file_format = "HDR"
        r.filepath = path
        bpy.ops.render.render(write_still=True, scene=scene.name)
        img = bpy.data.images.load(path)
        px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        out = px.reshape(img.size[1], img.size[0], 4)[..., :3].astype(np.float64)
        bpy.data.images.remove(img)
        return out
    finally:
        (scene.camera, r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage, r.filepath,
         r.image_settings.file_format, scene.cycles.samples, scene.cycles.use_denoising) = keep
        bpy.data.objects.remove(cam)
        bpy.data.cameras.remove(cam_data)
        shutil.rmtree(os.path.dirname(path), ignore_errors=True)


def _sh_basis(d):
    """The loader's nine-term basis at glTF directions d (N, 3)."""
    import numpy as np
    x, y, z = d[:, 0], d[:, 1], d[:, 2]
    return np.stack([np.ones_like(x), y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y], axis=1)


def _ambient(scene, notes):
    """Nine RGB coefficients (glTF axes) fitted to the irradiance/π Cycles
    delivers where the cast stands, or None."""
    import numpy as np
    # INDIRECT ONLY. The app adds every light and every glowing surface as a
    # lamp of its own, so what the probe may count is what the room sends back,
    # not those sources seen straight on: they are hidden from camera rays for
    # the probe (they still light the walls it sees), and the light arriving
    # from them directly is left to the lamps.
    hidden = []
    for ob in scene.objects:
        if not ob.visible_get() or ob.hide_render or not hasattr(ob, "visible_camera"):
            continue
        glows = ob.type == "MESH" and any(_emission_of(s.material) for s in ob.material_slots)
        if (ob.type == "LIGHT" or glows) and ob.visible_camera:
            ob.visible_camera = False
            hidden.append(ob)
    try:
        pano = _probe_render(scene, (0.0, 0.0, PROBE_HEIGHT))
    finally:
        for ob in hidden:
            ob.visible_camera = True
    H, W, _ = pano.shape
    # pixel directions, Blender axes: rows bottom-up, u = 0.5 − atan2(y, x)/2π
    v = (np.arange(H) + 0.5) / H
    u = (np.arange(W) + 0.5) / W
    lat = (v - 0.5) * math.pi
    lon = (0.5 - u) * 2 * math.pi
    LA, LO = np.meshgrid(lat, lon, indexing="ij")
    bx, by, bz = np.cos(LA) * np.cos(LO), np.cos(LA) * np.sin(LO), np.sin(LA)
    omega = np.stack([bx, bz, -by], axis=-1).reshape(-1, 3)          # glTF (x, z, −y)
    dA = (2 * math.pi / W) * (math.pi / H) * np.cos(LA).reshape(-1)
    radiance = pano.reshape(-1, 3)
    # normals over the sphere (Fibonacci), the irradiance/π each receives
    n = 400
    k = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * k / n)
    th = math.pi * (1 + 5 ** 0.5) * k
    normals = np.stack([np.cos(th) * np.sin(phi), np.cos(phi), np.sin(th) * np.sin(phi)], axis=1)
    cosines = np.clip(normals @ omega.T, 0, None) * dA[None, :]
    target = cosines @ radiance / math.pi                              # (n, 3)
    coeffs, *_ = np.linalg.lstsq(_sh_basis(normals), target, rcond=None)
    sh = [float(coeffs[i, ch]) for i in range(9) for ch in range(3)]
    mean = target.mean(0)
    note(notes, f"ambient: measured by Cycles where the cast stands — irradiance/π mean "
                f"({mean[0]:.3f}, {mean[1]:.3f}, {mean[2]:.3f})")
    return sh


_RAMPS = [False]   # colour ramps are read while a roughness or metal is folded (_fold_node_numbers)


def _node_values(socket, gen, obj, geo=None):
    """A float or vector input evaluated at N points, as an (N,) or (N, 3)
    array: its default when unlinked, else the nodes feeding it, for the few
    a density is usually made of (texture coordinates, maths, map range).
    `gen` and `obj` are the points' Generated and Object coordinates, `geo`
    the Geometry node's outputs there (a surface's Normal and Incoming). None
    for a node it does not know (a noise texture, an attribute)."""
    import numpy as np
    n = len(gen)
    if not socket.is_linked:
        v = socket.default_value
        if hasattr(v, "__len__"):
            return np.broadcast_to(np.array(tuple(v)[:3], dtype=np.float64), (n, 3))
        return np.full(n, float(v))
    link = socket.links[0]
    node, out = link.from_node, link.from_socket
    if node.type == "REROUTE":
        return _node_values(node.inputs[0], gen, obj, geo)

    def inp(i):
        return _node_values(node.inputs[i], gen, obj, geo)

    def as_float(v):
        return v if v is None or v.ndim == 1 else v.mean(1)
    if node.type == "TEX_COORD":
        return {"Generated": gen, "Object": obj}.get(out.name)
    if node.type == "NEW_GEOMETRY":
        return (geo or {}).get(out.name)
    if node.type == "VALUE":
        return np.full(n, float(out.default_value))
    if node.type == "TEX_NOISE" and out.name in ("Fac", "Factor", "Color"):
        # its MEAN, which is what the caller takes over the box: Blender's
        # noise is centred on 0.5 (a mist's density as falloff × noise)
        return np.full(n, 0.5) if out.name != "Color" else np.full((n, 3), 0.5)
    if node.type == "SEPXYZ":
        v = inp(0)
        return None if v is None else v[:, "XYZ".index(out.name)]
    if node.type == "VALTORGB" and _RAMPS[0]:
        f = as_float(inp(0))
        if f is None:
            return None
        table = np.array([tuple(node.color_ramp.evaluate(i / 255.0)) for i in range(256)])
        x = np.clip(f, 0, 1) * 255.0
        steps = np.arange(256)
        if out.name == "Alpha":
            return np.interp(x, steps, table[:, 3])
        return np.stack([np.interp(x, steps, table[:, c]) for c in range(3)], axis=1)
    if node.type == "VECT_MATH":
        a, b = inp(0), inp(1)
        if a is None or b is None:
            return None
        op = node.operation
        if op == "LENGTH":
            return np.linalg.norm(a, axis=1)
        if op == "DISTANCE":
            return np.linalg.norm(a - b, axis=1)
        if op == "DOT_PRODUCT":
            return (a * b).sum(1)
        if op == "SCALE":
            return a * as_float(inp(3))[:, None]
        f = {"ADD": np.add, "SUBTRACT": np.subtract, "MULTIPLY": np.multiply, "MINIMUM": np.minimum,
             "MAXIMUM": np.maximum}.get(op)
        if f is not None:
            return f(a, b)
        if op == "ABSOLUTE":
            return np.abs(a)
        return None
    if node.type == "MATH":
        a, b = as_float(inp(0)), as_float(inp(1))
        if a is None or b is None:
            return None
        op = node.operation
        f = {"ADD": lambda: a + b, "SUBTRACT": lambda: a - b, "MULTIPLY": lambda: a * b,
             "DIVIDE": lambda: np.divide(a, b, out=np.zeros_like(a), where=b != 0),
             "POWER": lambda: np.power(np.maximum(a, 0), b), "MINIMUM": lambda: np.minimum(a, b),
             "MAXIMUM": lambda: np.maximum(a, b), "ABSOLUTE": lambda: np.abs(a),
             "LESS_THAN": lambda: (a < b).astype(float), "GREATER_THAN": lambda: (a > b).astype(float)}.get(op)
        if f is None:
            return None
        v = f()
        return np.clip(v, 0, 1) if node.use_clamp else v
    if node.type == "CLAMP":
        v, lo, hi = as_float(inp(0)), as_float(inp(1)), as_float(inp(2))
        return None if v is None or lo is None or hi is None else np.clip(v, lo, hi)
    if node.type == "MAP_RANGE" and node.data_type == "FLOAT" and node.interpolation_type in ("LINEAR", "SMOOTHSTEP"):
        v, a0, a1, b0, b1 = (as_float(inp(i)) for i in range(5))
        if any(x is None for x in (v, a0, a1, b0, b1)):
            return None
        t = np.divide(v - a0, a1 - a0, out=np.zeros_like(v), where=(a1 - a0) != 0)
        if node.interpolation_type == "SMOOTHSTEP":
            t = np.clip(t, 0, 1)
            t = t * t * (3 - 2 * t)
        r = b0 + t * (b1 - b0)
        return np.clip(r, np.minimum(b0, b1), np.maximum(b0, b1)) if node.clamp else r
    return None


def _density(sock, ob):
    """A volume's density: its number, or when nodes drive it (a soft ball
    fading out to the box's edges) their MEAN over the object's box, which a
    uniform fog stands in for. None when the nodes cannot be read here."""
    if not sock.is_linked:
        return sock.default_value
    if ob is None or ob.type != "MESH" or not ob.data.vertices:
        return None
    import numpy as np
    co = np.array([tuple(v.co) for v in ob.data.vertices])
    lo, hi = co.min(0), co.max(0)
    u = np.random.default_rng(3).random((4096, 3))
    d = _node_values(sock, u, lo + u * (hi - lo))
    if d is None:
        return None
    return float(np.maximum(d if d.ndim == 1 else d.mean(1), 0).mean())


def _density_at(ob, points):
    """A volume object's density at world points (an (N,) array), from its
    material's nodes, or None when they cannot be read here (then the box's
    mean stands in). Generated coordinates are the mesh's own bounds."""
    import numpy as np
    mat = ob.material_slots[0].material if ob.material_slots else None
    out = _output(mat) if mat else None
    node = _linked_from(out.inputs["Volume"])[0] if out else None
    if node is None or node.type not in ("PRINCIPLED_VOLUME", "VOLUME_SCATTER", "VOLUME_ABSORPTION"):
        return None
    sock = node.inputs["Density"]
    if not sock.is_linked:
        return np.full(len(points), float(sock.default_value))
    co = np.array([tuple(v.co) for v in ob.data.vertices])
    lo, hi = co.min(0), co.max(0)
    inv = np.array(ob.matrix_world.inverted_safe())
    local = (np.c_[points, np.ones(len(points))] @ inv.T)[:, :3]
    gen = (local - lo) / np.where(hi - lo > 0, hi - lo, 1.0)
    d = _node_values(sock, gen, local)
    if d is None:
        return None
    d = d if d.ndim == 1 else d.mean(1)
    # outside the box there is no haze
    inside = np.all((gen >= 0) & (gen <= 1), axis=1)
    return np.where(inside, np.maximum(d, 0), 0.0)


def _volume_params(mat, ob=None):
    """(extinction per metre, albedo rgb) of a volume material, or None."""
    out = _output(mat)
    node = _linked_from(out.inputs["Volume"])[0] if out else None
    if node is None:
        return None
    if node.type in ("PRINCIPLED_VOLUME", "VOLUME_SCATTER", "VOLUME_ABSORPTION"):
        sock = node.inputs["Density"]
        d = _density(sock, ob)
        if d is None:
            # nodes this cannot read: their default, as before
            d = sock.default_value
        c = tuple(node.inputs["Color"].default_value)[:3] if node.type != "VOLUME_ABSORPTION" else (0.0, 0.0, 0.0)
    else:
        return None
    return (d, c) if d > 0 else None


def _lamp_radiance(points, scene):
    """Σ over the lights of the radiance an isotropic medium scatters at each
    point per unit albedo: E/4π, Cycles units. points (N, 3), Blender axes."""
    import numpy as np
    S = np.zeros((len(points), 3))
    for ob in scene.objects:
        if ob.type != "LIGHT" or not ob.visible_get() or ob.hide_render:
            continue
        L = ob.data
        col = np.array(tuple(L.color))
        if L.type == "SUN":
            S += col * L.energy / (4 * math.pi)
            continue
        I = L.energy / (4 * math.pi)
        rel = points - np.array(ob.matrix_world.translation)
        d2 = np.maximum((rel * rel).sum(1), max(L.shadow_soft_size, 0.05) ** 2)
        e = I / d2
        if L.type == "SPOT":
            aim = -np.array(ob.matrix_world.to_3x3().col[2])
            cosang = (rel @ aim) / np.sqrt(d2)
            outer = math.cos(L.spot_size / 2)
            inner = math.cos(L.spot_size / 2 * (1 - L.spot_blend))
            t = np.clip((cosang - outer) / max(inner - outer, 1e-4), 0, 1)
            e = e * t * t * (3 - 2 * t)
        elif L.type == "AREA":
            aim = -np.array(ob.matrix_world.to_3x3().col[2])
            e = e * 4 * np.clip((rel @ aim) / np.sqrt(d2), 0, None)
        S += e[:, None] * col[None, :] / (4 * math.pi)
    return S


def _scattered(probe, sigma, lo, hi):
    """The radiance the haze scatters toward the eye once thick enough to hide
    what is behind it, MEASURED: per ray from the probe, Cycles shows
    world·T + L·(1 − T), T = e^(−σd) over the ray's length d inside the box, and
    `bare` is the world alone — so L is solved for over the whole sphere."""
    import numpy as np
    pano, bare = probe
    if bare is None:
        return None
    H, W, _ = pano.shape
    v = (np.arange(H) + 0.5) / H
    u = (np.arange(W) + 0.5) / W
    lat = (v - 0.5) * math.pi
    lon = (0.5 - u) * 2 * math.pi
    LA, LO = np.meshgrid(lat, lon, indexing="ij")
    d = np.stack([np.cos(LA) * np.cos(LO), np.cos(LA) * np.sin(LO), np.sin(LA)], axis=-1).reshape(-1, 3)
    p = np.array([0.0, 0.0, PROBE_HEIGHT])
    with np.errstate(divide="ignore", invalid="ignore"):
        t = np.where(d > 0, (hi - p) / d, np.where(d < 0, (lo - p) / d, np.inf))
    length = np.clip(t.min(axis=1), 0, None)
    T = np.exp(-sigma * length)
    w = np.cos(LA).reshape(-1)
    num = ((pano.reshape(-1, 3) - bare.reshape(-1, 3) * T[:, None]) * w[:, None]).sum(0)
    den = ((1 - T) * w).sum()
    return None if den <= 1e-6 else np.clip(num / den, 0, None)


def _camera_render(scene, width=192, samples=64):
    """The scene camera's view as linear float pixels (H, W, 3), rows bottom-up."""
    import numpy as np
    r = scene.render
    aspect = r.resolution_x / max(1, r.resolution_y)
    keep = (r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage, r.filepath,
            r.image_settings.file_format, scene.cycles.samples, scene.cycles.use_denoising)
    path = os.path.join(tempfile.mkdtemp(prefix="reze_cam_"), "cam.hdr")
    try:
        r.engine = "CYCLES"
        r.resolution_x, r.resolution_y, r.resolution_percentage = width, max(1, round(width / aspect)), 100
        scene.cycles.samples = samples
        scene.cycles.use_denoising = True
        r.image_settings.file_format = "HDR"
        r.filepath = path
        bpy.ops.render.render(write_still=True, scene=scene.name)
        img = bpy.data.images.load(path)
        px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        out = px.reshape(img.size[1], img.size[0], 4)[..., :3].astype(np.float64)
        bpy.data.images.remove(img)
        return out
    finally:
        (r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage, r.filepath,
         r.image_settings.file_format, scene.cycles.samples, scene.cycles.use_denoising) = keep
        shutil.rmtree(os.path.dirname(path), ignore_errors=True)


def _scattered_seen(scene, box_ob, sigma, lo, hi):
    """The haze's scattered radiance AS THE CAMERA SEES IT, measured: Cycles
    renders the scene camera's view with the haze (C1) and without (C0); per
    pixel C1 = C0·T + L·(1 − T), T = e^(−σ·ℓ), ℓ the ray's length inside the
    volume up to the first surface — so L, the colour the app's fog pulls
    toward, is solved over the picture. The haze is not uniform (it glows by
    the lamps, dim in the stalls); this is its weight where the shot looks."""
    import numpy as np
    from mathutils import Vector
    cam = scene.camera
    if cam is None:
        return None
    # SMALL ON PURPOSE: one median colour comes out of this, and every pixel
    # costs a Python ray cast below — 192 px wide took 139 s on a real stage,
    # 64 px takes 8 s and lands within 3% of it.
    c1 = _camera_render(scene, width=64, samples=32)
    box_ob.hide_render = True
    try:
        c0 = _camera_render(scene, width=64, samples=32)
    finally:
        box_ob.hide_render = False
    H, W, _ = c1.shape
    frame = cam.data.view_frame(scene=scene)
    tr, br, bl, tl = [cam.matrix_world @ v for v in frame]
    o = cam.matrix_world.translation
    dg = bpy.context.evaluated_depsgraph_get()
    T = np.ones((H, W))
    for j in range(H):
        fv = 1 - (j + 0.5) / H                       # row 0 is the bottom
        for i in range(W):
            fu = (i + 0.5) / W
            p = tl.lerp(tr, fu).lerp(bl.lerp(br, fu), fv)
            d = (p - o).normalized()
            start, far = o, 1e9
            for _ in range(6):
                hit, loc, _n, _i, ob, _m = scene.ray_cast(dg, start, d)
                if not hit:
                    break
                if ob.name != box_ob.name:
                    far = (loc - o).length
                    break
                start = loc + d * 0.01
            dd = np.array(d)
            oo = np.array(o)
            with np.errstate(divide="ignore", invalid="ignore"):
                t1 = (lo - oo) / dd
                t2 = (hi - oo) / dd
            tn = np.nanmax(np.minimum(t1, t2))
            tf = np.nanmin(np.maximum(t1, t2))
            seg = max(0.0, min(tf, far) - max(tn, 0.0))
            T[j, i] = math.exp(-sigma * seg)
    w = (1 - T).reshape(-1)
    # THE MEDIAN, per channel, over every pixel the haze reaches enough to
    # measure (≥ 3% of the way to opaque): the haze glows hard by the lamps and
    # is dim where most of a shot looks, and one fog colour stands for all of
    # it — a mean is dragged up by the glow and lifts every shadow with it.
    ok = w > 0.03
    if ok.sum() < 16:
        return None
    per = (c1 - c0 * T[..., None]).reshape(-1, 3)[ok] / w[ok][:, None]
    return np.clip(np.median(per, axis=0), 0, None)


def _haze(scene, notes, probe=None):
    """The app's fog for the scene's haze, or None."""
    import numpy as np
    boxes = []
    for ob in scene.objects:
        if ob.type == "MESH" and ob.visible_get() and not ob.hide_render and ob.material_slots \
                and all(s.material and _volume_only(s.material) for s in ob.material_slots):
            p = _volume_params(ob.material_slots[0].material, ob)
            if p:
                corners = [ob.matrix_world @ v.co for v in ob.data.vertices]
                lo = np.min(np.array(corners), 0)
                hi = np.max(np.array(corners), 0)
                boxes.append((ob.name, p, lo, hi))
    w = scene.world
    if not boxes and w and w.node_tree:
        out = next((n for n in w.node_tree.nodes if n.type == "OUTPUT_WORLD" and n.is_active_output), None)
        vol = _linked_from(out.inputs["Volume"])[0] if out else None
        if vol is not None and vol.type in ("PRINCIPLED_VOLUME", "VOLUME_SCATTER") and vol.inputs["Density"].default_value > 0:
            p = (vol.inputs["Density"].default_value, tuple(vol.inputs["Color"].default_value)[:3])
            if p:
                meshes = [o for o in scene.objects if o.type == "MESH" and o.visible_get()]
                pts = np.array([o.matrix_world @ v.co for o in meshes for v in o.data.vertices[:200]])
                boxes.append(("the world's volume", p, pts.min(0), pts.max(0)))
    if not boxes:
        return None
    name, (sigma, albedo), lo, hi = max(boxes, key=lambda b: b[1][0] * float(np.prod(b[3] - b[2])))
    box = next((ob for ob in scene.objects if ob.name == name), None)
    if box is not None and not _holds_cast(lo, hi):
        # A LOCAL CLOUD, not the room's air: a haze box away from where the cast
        # stands (around a few lamps at the end of a tunnel) dims only what is
        # seen through it, and the app's fog dims everything by its distance
        # from the eye — from out in front, the whole stage went to the haze's
        # colour. Its glow is the cards' job (_glow_cards), kept inside the box.
        note(notes, f"haze: {name} is a local volume away from where the cast stands — not fog; "
                    "its glow around the lights inside it is drawn by cards")
        return None
    measured = None
    if box is not None:
        try:
            # the haze's own glow, without the lamps' and glows' — the cards
            # draw those where they are; in the fog's one colour they lit the
            # whole room, the seats and side walls as bright as the stage
            with _CardedOff(scene):
                measured = _scattered_seen(scene, box, sigma, lo, hi)
        except Exception as e:  # noqa: BLE001
            note(notes, f"haze: could not be measured from the camera ({e})")
    if measured is not None:
        colour = measured.tolist()
        how = "measured by Cycles from the scene camera"
    else:
        rng = np.random.default_rng(7)
        pts = lo + rng.random((800, 3)) * (hi - lo)
        S = _lamp_radiance(pts, scene).mean(0)
        colour = (np.array(albedo) * S).tolist()
        how = "from the lamps it scatters"
    cam = scene.camera
    d0 = 0.0
    if cam:
        e = np.array(cam.matrix_world.translation)
        d0 = float(np.linalg.norm(np.maximum(0, np.maximum(lo - e, e - hi))))
    if len(boxes) > 1:
        note(notes, f"haze: {len(boxes)} volumes; the largest ({name}) is the fog")
    note(notes, f"haze: {name} as distance fog — extinction {sigma:.4f}/m from {d0:.1f} m out, "
                f"colour ({colour[0]:.3f}, {colour[1]:.3f}, {colour[2]:.3f}) {how}")
    return {"color": [round(c, 5) for c in colour], "amount": 1.0,
            "distance": [-sigma, 1.0 + sigma * d0], "height": [0.0, 1e6]}


# ── Glow in the haze ──

GLOW_FLOOR = 1.0 / 255.0   # radiance under which a glow is not drawn
GLOW_TEX = 128
# HOW MANY TIMES A GLOW THE CARDS SHOW, averaged over every view direction:
# an emissive plane is as bright per pixel at any tilt (tilting only squeezes
# it), so a pixel b from the light sees each plane's L at that plane's own
# distance. Integrated numerically for an L ∝ 1/b profile: the six planes of a
# point glow sum to 3.82 L(b), the three planes through a spot's axis to 1.91.
POINT_PLANE_SUM = 3.82
SPOT_PLANE_SUM = 1.91
# Added cards (a glow inside the haze the cast stands in) are drawn as much as
# they face the eye, |N·V| (stageLightSheetGraph's haze sheet), which took
# the edge-on stripes away: across a beam its three planes 60° apart then sum
# to Σcos², exactly 3/2 from every side (against Σ|cos|, 1.91 on average). The
# point's six scaled the same way, Σcos² = 2 against Σ|cos| ≈ 3 on average
# (not yet checked against Cycles).
POINT_FACING_SUM = POINT_PLANE_SUM * 2.0 / 3.0
SPOT_FACING_SUM = 1.5


def _haze_boxes(scene):
    """Each volume-only box in the scene: (object, extinction per metre,
    scattering colour, lo, hi), world axes."""
    import numpy as np
    out = []
    for ob in scene.objects:
        if ob.type == "MESH" and ob.visible_get() and not ob.hide_render and ob.material_slots \
                and all(s.material and _volume_only(s.material) for s in ob.material_slots):
            p = _volume_params(ob.material_slots[0].material, ob)
            if p:
                corners = np.array([ob.matrix_world @ v.co for v in ob.data.vertices])
                out.append((ob, p[0], p[1], corners.min(0), corners.max(0)))
    return out


def _surfaces_bvh(scene):
    """One BVH of every surface that renders, world space — what blocks a
    light's air. Haze boxes, glow cards and hidden objects are left out. One
    tree: a scene ray cast through two thousand objects took 12 s for a rig."""
    import numpy as np
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    verts, tris, base = [], [], 0
    for ob in scene.objects:
        if ob.type != "MESH" or not ob.visible_get() or ob.hide_render or not ob.material_slots:
            continue
        if all(s.material and (_volume_only(s.material) or _haze_card(s.material)) for s in ob.material_slots):
            continue
        ev = ob.evaluated_get(dg)
        me = ev.to_mesh()
        try:
            me.calc_loop_triangles()
            nv, nt = len(me.vertices), len(me.loop_triangles)
            if not nv or not nt:
                continue
            co = np.empty(nv * 3, dtype=np.float64)
            me.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
            m = np.array(ob.matrix_world)
            verts.append(co @ m[:3, :3].T + m[:3, 3])
            tv = np.empty(nt * 3, dtype=np.int64)
            me.loop_triangles.foreach_get("vertices", tv)
            tris.append(tv.reshape(-1, 3) + base)
            base += nv
        finally:
            ev.to_mesh_clear()
    if not verts:
        return None
    return BVHTree.FromPolygons(np.concatenate(verts).tolist(), np.concatenate(tris).tolist(), all_triangles=True)


def _mean_exit(bvh, at, lo, hi, n=64, skip=0.0):
    """How far a light's air reaches, averaged over directions: to the haze
    box's wall or the first surface, whichever comes first — a wall the light
    cannot see past casts the air behind it into shadow. Surfaces nearer than
    `skip` (the light's own bulb: a glowing strip's lamp sits in the strip)
    are passed through."""
    import numpy as np
    from mathutils import Vector
    k = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * k / n)
    th = math.pi * (1 + 5 ** 0.5) * k
    d = np.stack([np.cos(th) * np.sin(phi), np.sin(th) * np.sin(phi), np.cos(phi)], axis=1)
    with np.errstate(divide="ignore", invalid="ignore"):
        t = np.where(d > 0, (hi - at) / d, np.where(d < 0, (lo - at) / d, np.inf))
    reach = np.clip(t.min(axis=1), 0, None)
    if bvh is None:
        return float(reach.mean())
    origin = Vector(at.tolist())
    for i in range(n):
        ray = Vector(d[i].tolist())
        gone = 0.0
        for _ in range(8):
            loc, _n, _f, dist = bvh.ray_cast(origin + ray * gone, ray, float(reach[i]) - gone)
            if loc is None:
                break
            if gone + dist > skip:
                reach[i] = gone + dist
                break
            gone += dist + 1e-3
    return float(reach.mean())


def _glow_image(name, size, fn, cover=None):
    """An emissive picture of a glow: fn(u, v) -> 0..1 shape, u and v in -1..1.
    With cover(u, v) (how much the card veils what is behind it, 0..1), the
    picture is the light per unit of that alpha, scaled to its brightest, and
    the alpha is the veil. (image, the scale the strength takes on)."""
    import numpy as np
    img = bpy.data.images.new(name, size, size, alpha=True)
    t = (np.arange(size) + 0.5) / size * 2 - 1
    u, v = np.meshgrid(t, t)
    shape = np.clip(fn(u, v), 0.0, 1.0)
    alpha = np.ones_like(shape)
    top = 1.0
    if cover is not None:
        alpha = np.clip(cover(u, v), 0.0, 1.0)
        per = np.where(alpha > 1e-4, shape / np.maximum(alpha, 1e-4), 0.0)
        top = float(per.max()) or 1.0
        shape = per / top
    # STORED sRGB-ENCODED: an 8-bit picture is colour data, decoded to linear
    # where it is drawn — written raw, a tail at 0.15 came back as 0.02 and
    # the glow was its core alone.
    enc = np.where(shape <= 0.0031308, shape * 12.92, 1.055 * np.power(shape, 1 / 2.4) - 0.055)
    px = np.zeros((size, size, 4), dtype=np.float32)
    px[..., 0] = px[..., 1] = px[..., 2] = enc
    px[..., 3] = alpha
    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img, top


def _glow_material(name, colour, strength, image, cover=False):
    """Unlit and added: light, not cover (stageLightSheetGraph in the app,
    which draws the emissive picture times its strength). The colour is
    multiplied into the picture's emission, so it travels in the picture.
    With cover, laid over at the picture's alpha instead (stageHazeSheetGraph):
    a haze cloud's glow, which veils what is behind it."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tint = nt.nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    tint.inputs["Factor"].default_value = 1.0
    nt.links.new(tex.outputs["Color"], tint.inputs[6])
    tint.inputs[7].default_value = (colour[0], colour[1], colour[2], 1.0)
    nt.links.new(tint.outputs[2], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = strength
    # BLENDED, so it is drawn in the transparent pass after the room — where
    # the app's additive blend applies. An opaque sheet would cover what is
    # behind it with its own near-black.
    # under the app's transparent line (alpha < 0.999), which is what puts
    # a stage material in the transparent pass with depth left alone
    bsdf.inputs["Alpha"].default_value = 0.99
    if hasattr(m, "surface_render_method"):
        m.surface_render_method = "BLENDED"
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    m.use_backface_culling = False
    # fogged: light in the haze, dimmed by the haze between it and the eye as
    # a surface there would be (the app's fog leaves an emission-only sheet alone)
    m["reze"] = {"unlit": True, "cover": True, "castShadow": False} if cover else {"unlit": True, "additive": True, "castShadow": False, "fogged": True}
    return m


def _glow_planes(name, quads, material, scene):
    """A mesh of quads, each (centre, half-axis u, half-axis v); UVs 0..1 across."""
    import bmesh
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    for c, au, av in quads:
        vs = [bm.verts.new(c - au - av), bm.verts.new(c + au - av), bm.verts.new(c + au + av), bm.verts.new(c - au + av)]
        f = bm.faces.new(vs)
        for loop, t in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop[uv].uv = t
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob


VEIL_MIN = 0.05   # a haze cloud's veil below which its cards add light instead of laying it over


def _glow_cards(scene, notes, only=None):
    """THE HAZE'S GLOW, as cards the app already draws.

    A light inside a haze lights the air around it: single scattering, which
    the app's one uniform fog cannot hold. Each light in a haze box gets soft
    additive cards whose radiance is that scattering, from the box's own
    density and scattering colour and the light's own power - no constants
    chosen for a look:
      a point (or area) light of power P, seen past its centre at distance b:
        L(b) = sigma_s * P / (16 pi b)        (isotropic phase; integral of 1/(b^2+t^2) = pi/b)
      a spot, across its beam at distance r from the lamp, u across the cone:
        L = sigma_s * I * tan(theta) * sqrt(1 - u^2) / (2 pi r),  I = P / 4pi
    held flat inside the lamp's bulb, faded to nothing where L < 1/255.
    A point glows on six planes through it, spread over directions; a spot on
    three planes through its axis; each divided by what the set sums to on
    average (POINT_PLANE_SUM, SPOT_PLANE_SUM). Cycles units, which are the
    app's. Checked against Cycles on a single light in a haze box."""
    import numpy as np
    from mathutils import Quaternion, Vector
    boxes = _haze_boxes(scene)
    if not boxes:
        return
    made = veiled = 0
    bvh = False     # built on the first light inside a haze
    for ob in list(scene.objects):
        if ob.type != "LIGHT" or not ob.visible_get() or ob.hide_render:
            continue
        if only is not None and ob.name not in only:
            continue
        L = ob.data
        if L.type == "SUN":
            continue
        at = np.array(ob.matrix_world.translation)
        box = next((b for b in boxes if np.all(at >= b[3] - 0.01) and np.all(at <= b[4] + 0.01)), None)
        if box is None:
            continue
        sigma, albedo = box[1], np.array(box[2])
        # THE GLOW STOPS WHERE THE HAZE DOES: past the box's walls there is no
        # air to light, and behind a wall the air is in the light's shadow —
        # the cards drew a glow metres out, over the tunnel's roof and the sky.
        # Its reach is held to how far the light's air goes, on average over
        # directions (the shape fades to nothing there).
        # the bulb: a Blender light's soft size, or a glowing surface lamp's
        # own (the panel's √(A/π), a strip cell's half length — its "near")
        # an area light's is its panel's √(A/π) — its shadow_soft_size (0.25 by
        # default) squeezed a 4 m panel's glow into a hot 25 cm blob
        if L.type == "AREA":
            sx = L.size * ob.matrix_world.to_scale().x
            sy = (L.size_y if L.shape in ("RECTANGLE", "ELLIPSE") else L.size) * ob.matrix_world.to_scale().y
            bulb = math.sqrt(abs(sx * sy) / math.pi) if L.shape in ("RECTANGLE", "SQUARE") else math.sqrt(abs(sx * sy)) / 2
        else:
            bulb = getattr(L, "shadow_soft_size", 0.1)
        r0 = max(bulb, (ob.get("reze") or {}).get("near", 0.0), 0.15)
        if bvh is False:
            bvh = _surfaces_bvh(scene)
        span = _mean_exit(bvh, at, box[3], box[4], skip=r0)
        power = L.energy * (2.0 ** getattr(L, "exposure", 0.0))
        # THE AIR THIS LIGHT LIGHTS: a haze whose density fades out toward its
        # box's edges (a soft cloud) is thin where a light at its edge stands,
        # and the box's mean drew a rim light at a rose arch's edge as a bright
        # star where Blender shows nothing. The density is read where the glow
        # is: down a spot's beam, in the ball around anything else.
        rng = np.random.default_rng(11)
        if L.type == "SPOT" and L.spot_size < math.radians(170):
            ax0 = np.array((ob.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized())
            with np.errstate(divide="ignore", invalid="ignore"):
                tt = np.where(ax0 > 0, (box[4] - at) / ax0, np.where(ax0 < 0, (box[3] - at) / ax0, np.inf))
            run = max(float(tt.min()), r0)
            pts = at + np.outer(np.linspace(r0, run, 64), ax0)
        else:
            rad = max(r0, min(span, 2.0))
            dirs = rng.normal(size=(512, 3))
            dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
            pts = at + dirs * (rad * rng.random((512, 1)) ** (1 / 3))
        local = _density_at(box[0], pts)
        if local is not None:
            sigma = float(local.mean())
        col = np.array(L.color) * albedo * sigma            # sigma_s, per channel
        if col.max() <= 0 or power <= 0 or span < 2 * r0:
            continue
        mw = ob.matrix_world
        # A CLOUD AWAY FROM THE CAST (see _haze) stands in open air, the world
        # sky behind it, and an added card claims full coverage there: a black
        # quad. Its cards are laid over instead, their alpha the veil the haze
        # draws over what is behind it, e^(-sigma*l) through the cloud's middle
        # (l twice the light's reach), shared among the planes.
        veil = 1 - math.exp(-sigma * 2 * span) if not _holds_cast(box[3], box[4]) else 0.0
        # A VEIL TOO THIN TO HIDE ANYTHING is light, not cover: shared over the
        # planes its alpha is under one step of the picture's 8 bits, and the
        # colour (light / alpha) came out as flat blocks and grey stars over a
        # rose garden's thin mist. Below VEIL_MIN the glow is added.
        if veil < VEIL_MIN:
            veil = 0.0

        def card(shape, envelope, planes, colour, strength):
            cover = (lambda u, v: 1 - (1 - veil * envelope(u, v)) ** (1 / planes)) if veil else None
            img, top = _glow_image(f"{ob.name} glow", GLOW_TEX, shape, cover)
            return _glow_material(f"{ob.name} haze glow", colour, strength / planes * top, img, cover=bool(veil))
        # a cone past 170° is a panel's hemisphere (a glowing screen), not a beam
        if L.type == "SPOT" and L.spot_size < math.radians(170):
            theta = L.spot_size / 2
            tan_t = math.tan(theta)
            I = power / (4 * math.pi)
            k = col * I * tan_t / (2 * math.pi)             # L = k * sqrt(1 - u^2) / r
            # A BEAM RUNS TO WHAT IT LIGHTS: down its axis to the first surface
            # (the floor it pools on) or out of the box, a little past so no
            # gap shows where it meets the floor, which hides the rest. Along
            # it the light is only dimmed by the haze, e^(-sigma d); fitted to
            # the mean reach over all directions and faded by (1 - r)^2 it
            # died out half way down.
            axis = (mw.to_3x3() @ Vector((0, 0, -1))).normalized()
            ax = np.array(axis)
            with np.errstate(divide="ignore", invalid="ignore"):
                t = np.where(ax > 0, (box[4] - at) / ax, np.where(ax < 0, (box[3] - at) / ax, np.inf))
            out = float(t.min())
            hit = bvh.ray_cast(Vector(at) + axis * r0, axis, out) if bvh else (None, None, None, None)
            to = (hit[3] + r0) if hit[0] is not None else out
            reach = float(min(25.0, out, to * 1.05 + 0.05, max(0.5, k.max() / GLOW_FLOOR)))
            peak = k / r0
            strength = float(peak.max())
            blend = max(L.spot_blend, 0.05)
            ratio = r0 / reach
            dim = sigma * reach

            def envelope(u, v, blend=blend, dim=dim):
                r = (v + 1) / 2                              # 0 at the lamp, 1 at the reach
                across = np.abs(u) / np.maximum(r, 1e-4)    # across the cone's width there
                edge = np.clip((1 - across) / blend, 0, 1)
                edge = edge * edge * (3 - 2 * edge)
                return np.sqrt(np.clip(1 - across ** 2, 0, 1)) * edge * np.exp(-dim * r)

            def shape(u, v, ratio=ratio):
                return ratio / np.maximum((v + 1) / 2, ratio) * envelope(u, v)
            mat = card(shape, envelope, SPOT_PLANE_SUM if veil else SPOT_FACING_SUM, (peak / strength).tolist(), strength)
            side = axis.orthogonal().normalized()
            quads = []
            for j in range(3):
                q = side.copy()
                q.rotate(Quaternion(axis, j * math.pi / 3))
                quads.append((mw.translation + axis * (reach / 2), q * (reach * tan_t), axis * (reach / 2)))
            _glow_planes(f"{ob.name} haze glow", quads, mat, scene)
        else:
            # a panel (a hemisphere spot) sends π·I into the air, the
            # cosine-weighted half sphere, where a point of the same on-axis
            # intensity sends 4π·I
            if L.type == "SPOT":
                power *= 0.25
            k = col * power / (16 * math.pi)                 # L = k / b
            # an area light sends all of it forward, none behind its panel: the
            # glow in front is twice a bulb's, its cards centred a bulb out
            front = mw.translation.copy()
            if L.type == "AREA":
                k = k * 2
                front = mw.translation + (mw.to_3x3() @ Vector((0, 0, -1))).normalized() * r0
            reach = float(min(20.0, span, max(0.3, k.max() / GLOW_FLOOR)))
            peak = k / r0
            strength = float(peak.max())
            ratio = r0 / reach

            def envelope(u, v):
                return np.clip(1 - u * u - v * v, 0, 1) ** 2

            def shape(u, v, ratio=ratio):
                return ratio / np.maximum(np.sqrt(u * u + v * v), ratio) * envelope(u, v)
            mat = card(shape, envelope, POINT_PLANE_SUM if veil else POINT_FACING_SUM, (peak / strength).tolist(), strength)
            phi = (1 + 5 ** 0.5) / 2
            dirs = [Vector(d).normalized() for d in ((0, 1, phi), (0, -1, phi), (1, phi, 0), (-1, phi, 0), (phi, 0, 1), (-phi, 0, 1))]
            quads = []
            for n in dirs:
                a = n.orthogonal().normalized()
                b = n.cross(a).normalized()
                quads.append((front.copy(), a * reach, b * reach))
            _glow_planes(f"{ob.name} haze glow", quads, mat, scene)
        made += 1
        veiled += bool(veil)
    if made:
        what = "glowing surface lamp(s)" if only is not None else "light(s)"
        how = "cards laid over, veiling what is behind (a cloud in open air)" if veiled == made else "additive cards"
        note(notes, f"haze glow: {made} {what} light the air around them - {how}, from the haze's density and each light's power")


# ── The world ──


def _hdr_bytes(rgb, w=4, h=2):
    """A flat Radiance picture of one linear colour: how a flat world is seen
    behind the stage, as Cycles shows it — the app draws a world picture as
    the background and a world colour only as light."""
    def rgbe(c):
        m = max(c)
        if m < 1e-32:
            return bytes(4)
        mant, e = math.frexp(m)
        scale = mant * 256.0 / m
        return bytes([min(255, int(v * scale)) for v in c] + [e + 128])
    px = rgbe(rgb)
    return b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n" + f"-Y {h} +X {w}\n".encode() + px * (w * h)


def _hdr_bytes_image(px):
    """A Radiance picture of linear float pixels (H, W, 3), rows top-down, in
    flat (unencoded) RGBE scanlines."""
    import numpy as np
    h, w, _ = px.shape
    m = px.max(axis=2)
    mant, e = np.frexp(m)
    scale = np.where(m > 1e-32, mant * 256.0 / np.maximum(m, 1e-32), 0.0)
    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[..., :3] = np.clip(px * scale[..., None], 0, 255).astype(np.uint8)
    out[..., 3] = np.where(m > 1e-32, e + 128, 0).astype(np.uint8)
    return b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n" + f"-Y {h} +X {w}\n".encode() + out.tobytes()


def _world_panorama(scene, notes, width=1024):
    """Render a world built from nodes to an equirect HDR, as the app reads an
    environment image: centre +X, up +Z."""
    tmp = bpy.data.scenes.new("reze_world")
    tmp.world = scene.world
    tmp.render.engine = "CYCLES"
    tmp.cycles.samples = 16
    tmp.cycles.use_denoising = False
    tmp.cycles.device = scene.cycles.device
    tmp.render.resolution_x = width
    tmp.render.resolution_y = width // 2
    tmp.render.resolution_percentage = 100
    tmp.render.film_transparent = False
    tmp.render.image_settings.file_format = "HDR"
    cam_data = bpy.data.cameras.new("reze_world_cam")
    cam_data.type = "PANO"
    if hasattr(cam_data, "panorama_type"):
        cam_data.panorama_type = "EQUIRECTANGULAR"
    else:
        cam_data.cycles.panorama_type = "EQUIRECTANGULAR"
    cam = bpy.data.objects.new("reze_world_cam", cam_data)
    cam.rotation_euler = (math.pi / 2, 0.0, -math.pi / 2)
    tmp.collection.objects.link(cam)
    tmp.camera = cam
    path = os.path.join(tempfile.mkdtemp(prefix="reze_world_"), "world.hdr")
    tmp.render.filepath = path
    try:
        bpy.ops.render.render(write_still=True, scene=tmp.name)
        with open(path, "rb") as f:
            data = f.read()
    finally:
        bpy.data.objects.remove(cam)
        bpy.data.cameras.remove(cam_data)
        bpy.data.scenes.remove(tmp)
    return data


# THE ROOM'S OWN REFLECTION. A dark glossy room lit by its own neon — a
# tunnel, a club — looks the way it does in Cycles because its walls and floor
# mirror the strips. The app's reflection probe captures exactly that, but by
# itself it is one cube for the whole stage, box-projected over every surface,
# so a floor that runs on past the room turns the room's colour where Cycles
# shows it reflecting the plain world. Unity's answer is a box probe per room:
# the room captured from inside it, projected onto its own box, and a surface
# outside the box reflecting the sky. The room is what the cast sees from where
# it stands, rays from the cast's spot over the whole sphere: the box of the
# first hits that are under the room's roof (a surface above them, or met
# looking up), then stretched through its openings to what the cast sees
# beyond them inside the room's own cross-section — the floor in front of a
# tunnel's mouth mirrors the tunnel; the floor beside its walls does not. A
# centimetre over, so the surfaces it was measured on count as inside. It is a
# room only when it roofs the cast — most rays into the upper half find a
# surface; under an open sky the world is what everything reflects, as before.

ROOM_RAYS = 2048
ROOM_LEVEL = 0.25  # the rays that test for walls: up to this far above level (sin of 14.5°)


def _room_probe(scene, notes):
    """extras.reze.probe for a stage whose cast stands in a roofed room, glTF
    axes and metres: {at, min, max}. None in the open, or with no surfaces."""
    import numpy as np
    from mathutils import Vector
    bvh = _surfaces_bvh(scene)
    if bvh is None:
        return None
    at = Vector((0.0, 0.0, PROBE_HEIGHT))
    n = ROOM_RAYS
    k = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * k / n)
    th = math.pi * (1 + 5 ** 0.5) * k
    d = np.stack([np.cos(th) * np.sin(phi), np.sin(th) * np.sin(phi), np.cos(phi)], axis=1)
    sky = Vector((0.0, 0.0, 1.0))
    inside, beyond, up, roofed, level, walled = [], [], 0, 0, 0, 0
    for i in range(n):
        ray = Vector(d[i].tolist())
        loc, normal, _f, _dist = bvh.ray_cast(at, ray)
        if d[i][2] > 0:
            up += 1
            roofed += loc is not None
        # just above eye level: a room's walls stop these under its roof, a
        # pavilion's open sides let them out to the hills
        if 0 < d[i][2] < ROOM_LEVEL:
            level += 1
            walled += loc is not None and bvh.ray_cast(loc - ray * 1e-3, sky)[0] is not None
        if loc is None:
            continue
        under = d[i][2] > 0 or bvh.ray_cast(loc + normal * 1e-3 + sky * 1e-3, sky)[0] is not None
        (inside if under else beyond).append(tuple(loc))
    if not inside or roofed * 2 <= up:
        return None
    if walled * 2 <= level:
        note(notes, f"reflections: the cast stands under a roof open at its sides ({walled / level:.0%} of eye level is walled), so the stage reflects its world")
        return None
    h = np.array(inside)
    room_lo, room_hi = h.min(0), h.max(0)
    lo, hi = room_lo.copy(), room_hi.copy()
    # through the openings, within the cross-section: a hit outside the
    # roofed room on one axis only stretches the box along that axis
    for q in beyond:
        out = [k for k in range(3) if not room_lo[k] <= q[k] <= room_hi[k]]
        if len(out) == 1:
            lo[out[0]], hi[out[0]] = min(lo[out[0]], q[out[0]]), max(hi[out[0]], q[out[0]])
    lo, hi = lo - 0.01, hi + 0.01
    note(notes, f"reflections: the cast stands in a room ({roofed / up:.0%} of the sky above it is roofed), "
                f"{hi[0] - lo[0]:.1f} x {hi[1] - lo[1]:.1f} x {hi[2] - lo[2]:.1f} m; it reflects itself, outside it the world")
    gl = lambda v: [float(v[0]), float(v[2]), float(-v[1])]  # noqa: E731 — Blender to glTF axes
    return {"at": gl(at), "min": [float(lo[0]), float(lo[2]), float(-hi[1])], "max": [float(hi[0]), float(hi[2]), float(-lo[1])]}


def _holds_cast(lo, hi):
    """Whether a haze box takes in where the cast stands (the origin, at the
    probe's height): the room's air rather than a cloud somewhere in it."""
    p = (0.0, 0.0, PROBE_HEIGHT)
    return all(lo[k] - 1e-3 <= p[k] <= hi[k] + 1e-3 for k in range(3))


def _has_haze(scene):
    """A haze the cast stands in: the world's volume, or a volume box around
    the origin. A cloud elsewhere is the glow cards' alone."""
    if scene.world and scene.world.node_tree:
        out = next((n for n in scene.world.node_tree.nodes if n.type == "OUTPUT_WORLD" and n.is_active_output), None)
        if out and out.inputs["Volume"].links:
            return True
    return any(_holds_cast(b[3], b[4]) for b in _haze_boxes(scene))


class _CardedOff:
    """Inside it, the light the haze's glow cards stand for is off: every light
    but a sun inside a haze box hidden, and every glowing surface's emission
    (a plain strength, which _glow_lamps turns into lamps with cards of their
    own) at zero. What Cycles then shows of the haze is what the cards do not
    draw. Yields how many lights it hid."""

    def __init__(self, scene):
        self.scene = scene

    def __enter__(self):
        import numpy as np
        boxes = _haze_boxes(self.scene)
        self.lights = [ob for ob in self.scene.objects if ob.type == "LIGHT" and ob.data.type != "SUN" and ob.visible_get() and not ob.hide_render
                       and any(np.all(np.array(ob.matrix_world.translation) >= b[3] - 0.01)
                               and np.all(np.array(ob.matrix_world.translation) <= b[4] + 0.01) for b in boxes)]
        self.glows = []
        if boxes:
            for m in bpy.data.materials:
                src = _surface(m) if m.users and m.node_tree else None
                if src is not None and src.type == "BSDF_PRINCIPLED":
                    i = src.inputs["Emission Strength"]
                    if not i.links and i.default_value > 0:
                        self.glows.append((i, i.default_value))
                        i.default_value = 0.0
        for ob in self.lights:
            ob.hide_render = True
        return len(self.lights)

    def __exit__(self, *exc):
        for ob in self.lights:
            ob.hide_render = False
        for i, v in self.glows:
            i.default_value = v
        return False


def _haze_world(scene, notes, width=512):
    """THE SKY THROUGH THE HAZE. Where a room's haze glows, Cycles shows that
    glow wherever there is nothing behind it — lamp light scattered toward the
    eye in front of the dark world — and the app's fog tints surfaces only. So
    the world travels as Cycles sees it from where the cast stands with every
    surface hidden from camera rays: the world, plus what the haze scatters of
    the lights and glows (which still shine, just unseen). Rendered before the
    lights are converted, so it is Blender's own rig that lights it. Equirect
    HDR bytes."""
    import numpy as np
    hidden = []
    volumes = []
    for ob in scene.objects:
        if not ob.visible_get() or ob.hide_render or not hasattr(ob, "visible_camera"):
            continue
        volume = ob.type == "MESH" and ob.material_slots and all(sl.material and _volume_only(sl.material) for sl in ob.material_slots)
        if volume:
            volumes.append(ob)
        elif ob.type in ("MESH", "CURVE", "SURFACE", "META", "FONT", "LIGHT") and ob.visible_camera:
            ob.visible_camera = False
            hidden.append(ob)
    try:
        pano = _probe_render(scene, (0.0, 0.0, PROBE_HEIGHT), width)
        # the same sky with the haze taken away — what the haze dims
        bare = None
        if volumes:
            for ob in volumes:
                ob.hide_render = True
            try:
                bare = _probe_render(scene, (0.0, 0.0, PROBE_HEIGHT), width)
            finally:
                for ob in volumes:
                    ob.hide_render = False
        # THE SKY ITSELF without the lights the haze's glow cards stand for
        # (_glow_cards: every light but a sun inside a haze box). Their light in
        # the air is drawn by the cards where it is; left in this picture as
        # well it came twice, and as a backdrop at infinity it is seen from
        # where the cast stands — beside a beam, the whole sky glowed its colour
        # in the gaps where the camera looks through dark air.
        with _CardedOff(scene) as carded:
            sky = _probe_render(scene, (0.0, 0.0, PROBE_HEIGHT), width) if carded else pano
    finally:
        for ob in hidden:
            ob.visible_camera = True
    note(notes, "world: rendered by Cycles through the haze, so the haze glows where nothing stands behind it"
                + (f" (without the {carded} light(s) and the glows its cards draw)" if carded else ""))
    return _hdr_bytes_image(np.ascontiguousarray(sky[::-1])), (pano, bare)


def _world_turned(data):
    """A panorama in Blender's layout (centre +X, +Y a quarter to the left)
    in the app's: it reads the centre column as Blender's +Y, a quarter turn
    on (u = 0.5 + atan2(x, z)/2π in its axes, which are Blender's x, z, y).
    Left as it was, a camera looking down Blender's +Y saw the +X sky — the
    sun's glow on the horizon off to one side."""
    import numpy as np
    tmp = tempfile.mkdtemp(prefix="reze_turn_")
    try:
        src = os.path.join(tmp, "in.hdr")
        with open(src, "wb") as f:
            f.write(data)
        img = bpy.data.images.load(src)
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        px = np.roll(px.reshape(h, w, 4), w // 4, axis=1)
        out = bpy.data.images.new("reze_world_turned", w, h, float_buffer=True)
        out.pixels.foreach_set(px.ravel())
        dst = os.path.join(tmp, "out.hdr")
        out.filepath_raw = dst
        out.file_format = "HDR"
        out.save()
        bpy.data.images.remove(out)
        with open(dst, "rb") as f:
            return f.read()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _world(scene, notes, haze=None):
    w = _world_blender(scene, notes, haze)
    if w and w.get("format") == "hdr" and not w.pop("flat", False):
        w["base64"] = base64.b64encode(_world_turned(base64.b64decode(w["base64"]))).decode("ascii")
    return w


def _world_blender(scene, notes, haze=None):
    """The world as an .hdr in Blender's own panorama layout (see _world_turned)."""
    if haze is not None:
        return {"format": "hdr", "base64": base64.b64encode(haze).decode("ascii"), "strength": 1.0}
    w = scene.world
    if not w or not w.node_tree:
        return None
    out = next((n for n in w.node_tree.nodes if n.type == "OUTPUT_WORLD" and n.is_active_output), None)
    bg, _ = _linked_from(out.inputs["Surface"]) if out else (None, None)
    if bg is None:
        return None
    if bg.type == "BACKGROUND" and not bg.inputs["Strength"].links:
        strength = bg.inputs["Strength"].default_value
        src, _ = _linked_from(bg.inputs["Color"])
        if src is None:
            c = tuple(bg.inputs["Color"].default_value)[:3]
            data = _hdr_bytes(c)
            return {"format": "hdr", "base64": base64.b64encode(data).decode("ascii"), "strength": strength, "flat": True}
        if src.type == "TEX_ENVIRONMENT" and src.image and not src.inputs["Vector"].links:
            image = src.image
            path = bpy.path.abspath(image.filepath) if image.filepath else ""
            ext = os.path.splitext(path)[1].lower()
            data = bytes(image.packed_file.data) if image.packed_file else (
                open(path, "rb").read() if path and os.path.exists(path) else None)
            if data and ext in (".hdr", ".exr"):
                return {"format": ext[1:], "base64": base64.b64encode(data).decode("ascii"), "strength": strength}
    # anything else — a sky texture, a gradient, a rotated or 8-bit image —
    # is rendered as the world shows it
    data = _world_panorama(scene, notes)
    note(notes, "world: built from nodes, rendered to an HDR panorama")
    return {"format": "hdr", "base64": base64.b64encode(data).decode("ascii"), "strength": 1.0}


# THE VIEW, AS BLENDER COMPUTES IT. AgX's curve ships as a LUT inside
# Blender's colour configuration, not as a formula, and every Look bends it
# further — so instead of naming the nearest curve the app has, the add-on asks
# Blender's own colour management what each colour becomes: a cube of
# scene-linear inputs on the engine's fixed log2 range (VIEW_LUT_LOG2 in the
# engine, 2^-12.5 to 2^7, a texel every 19.5/(n − 1) stops), saved through the
# scene's view transform and look at exposure 0 — the app applies the exposure
# before the cube, as Blender does before the transform.

# THE PIXEL FILTER. Cycles builds each pixel from the light around it, through
# a Blackman-Harris window twice its filter width across (1.5 px by default),
# or a box. On a surface it is invisible; on something smaller than a pixel and
# far brighter than white it decides the look — a 3 cm ember glowing at twenty
# times white spreads into a coloured square several pixels wide, and a neon
# edge gets its coloured fringe. The app draws each pixel as its own square, so
# the stage carries the filter (view.filter) and the app applies it to the
# scene's light before the view transform. Cycles' own setting, whatever engine
# the .blend is set to: Cycles is the render it is matched against.


def _pixel_filter(scene):
    """view.filter, {width (px), type}, or None for a filter the app lacks."""
    c = getattr(scene, "cycles", None)
    if c is None:
        return None
    kind = {"BLACKMAN_HARRIS": "blackman-harris", "BOX": "box"}.get(getattr(c, "filter_type", "BLACKMAN_HARRIS"))
    width = float(getattr(c, "filter_width", 1.5))
    return {"width": round(width, 4), "type": kind} if kind and width > 0 else None


# THE GLARE. Cycles and EEVEE (4.2+) bloom only through a compositor Glare
# node, so the stage carries the .blend's own: its threshold (scene-linear, the
# brightest channel the app tests), its strength as the glow's intensity, its
# tint, and its size as how wide the glow leans (the app's scatter, 0..1). No
# Glare node — or compositing off — is no bloom, which is what Blender renders.


def _glare(scene):
    """extras.reze.bloom for the scene's compositor glare, {enabled: False} for none."""
    if not getattr(scene.render, "use_compositing", True):
        return {"enabled": False}
    # 5.x keeps the compositor as a node group; 4.x as scene.node_tree, behind
    # use_nodes — and a 5.x scene without one has no node_tree attribute at all.
    nt = getattr(scene, "compositing_node_group", None)
    if nt is None and getattr(scene, "use_nodes", False):
        nt = getattr(scene, "node_tree", None)
    glare = next((n for n in nt.nodes if n.type == "GLARE" and not n.mute), None) if nt else None
    if glare is None:
        return {"enabled": False}

    def value(name, legacy=None, default=None):
        if name in glare.inputs and not glare.inputs[name].links:
            v = glare.inputs[name].default_value
            return tuple(v) if hasattr(v, "__len__") and not isinstance(v, str) else v
        return getattr(glare, legacy, default) if legacy else default

    kind = value("Type", "glare_type", "FOG_GLOW")
    kind = "".join(kind) if isinstance(kind, tuple) else str(kind)
    if kind.replace(" ", "").upper() not in ("FOGGLOW", "FOG_GLOW", "BLOOM"):
        return {"enabled": False, "note": f"a {kind} glare, which the app does not draw"}
    tint = value("Tint", None, (1.0, 1.0, 1.0, 1.0))
    size = value("Size", None, None)
    if size is None:                                   # legacy 6..9 → 0..1
        size = (getattr(glare, "size", 8) - 6) / 3
    return {"enabled": True, "threshold": float(value("Threshold", "threshold", 1.0)),
            "intensity": float(value("Strength", None, 1.0)), "scatter": float(min(max(size, 0.0), 1.0)),
            "color": [float(c) for c in tint[:3]]}


VIEW_LUT_LOG2 = (-12.5, 7.0)
VIEW_LUT_SIZE = 33


def _view_lut(scene):
    """{size, format, range, base64} — the scene's view transform and look as
    16-bit display values over VIEW_LUT_LOG2, red fastest — or None."""
    import numpy as np
    n = VIEW_LUT_SIZE
    lo, hi = VIEW_LUT_LOG2
    steps = 2.0 ** (lo + (hi - lo) * np.arange(n) / (n - 1))
    b, g, r = np.meshgrid(steps, steps, steps, indexing="ij")          # texel r + n·g + n²·b
    px = np.stack([r, g, b, np.ones_like(r)], axis=-1).reshape(-1).astype(np.float32)
    img = bpy.data.images.new("reze_view_lut", n * n, n, alpha=True, float_buffer=True)
    for name in ("Linear Rec.709", "Linear"):
        try:
            img.colorspace_settings.name = name
            break
        except TypeError:
            continue
    img.pixels.foreach_set(px)
    vs, fmt = scene.view_settings, scene.render.image_settings
    keep = (vs.exposure, vs.gamma, fmt.file_format, fmt.color_depth, fmt.color_mode)
    path = os.path.join(tempfile.mkdtemp(prefix="reze_view_"), "view.png")
    try:
        vs.exposure, vs.gamma = 0.0, 1.0
        fmt.file_format, fmt.color_depth, fmt.color_mode = "PNG", "16", "RGB"
        img.save_render(path, scene=scene)
        out = bpy.data.images.load(path)
        out.colorspace_settings.name = "Non-Color"
        got = np.empty(out.size[0] * out.size[1] * 4, dtype=np.float32)
        out.pixels.foreach_get(got)
        bpy.data.images.remove(out)
    finally:
        vs.exposure, vs.gamma, fmt.file_format, fmt.color_depth, fmt.color_mode = keep
        bpy.data.images.remove(img)
        shutil.rmtree(os.path.dirname(path), ignore_errors=True)
    rgb = got.reshape(-1, 4)[:, :3]
    data = np.clip(np.round(rgb * 65535), 0, 65535).astype("<u2").tobytes()
    return {"size": n, "format": "rgb16-display", "range": list(VIEW_LUT_LOG2), "base64": base64.b64encode(data).decode("ascii")}


def _missing_pictures(notes):
    """Pictures a material uses that cannot travel: a video, or a file that is
    neither packed nor on disk.

    A MISSING ONE IS DRAWN AS BLENDER DRAWS IT: magenta (1, 0, 1). That is
    what Cycles and EEVEE show for an image with no data, and on a stage it is
    rarely small — a missing screen video lit by the key lights tints the
    floor that mirrors it and the bounce around it. Exporting it white (glTF's
    "no texture") made the app a different room from the one in the viewport.
    A video that IS on disk cannot travel either and is left as it was, noted."""
    seen = set()
    for mat in bpy.data.materials:
        if not mat.node_tree or mat.users == 0:
            continue
        for tree in list(_trees(mat)):
            for n in list(tree.nodes):
                if n.type != "TEX_IMAGE" or not n.image:
                    continue
                im = n.image
                path = bpy.path.abspath(im.filepath) if im.filepath else ""
                on_disk = bool(im.packed_file) or (path and os.path.exists(path))
                missing = not on_disk and im.source in ("FILE", "MOVIE", "SEQUENCE")
                if not missing:
                    if im.source == "MOVIE" and im.name not in seen:
                        note(notes, f"{mat.name}: its picture is a video ({os.path.basename(path)}), which glTF cannot carry — it shows white")
                    seen.add(im.name)
                    continue
                rgb = tree.nodes.new("ShaderNodeRGB")
                rgb.outputs[0].default_value = (1.0, 0.0, 1.0, 1.0)
                for link in list(n.outputs["Color"].links):
                    tree.links.new(rgb.outputs[0], link.to_socket)
                for link in list(n.outputs["Alpha"].links):
                    to = link.to_socket
                    tree.links.remove(link)
                    if hasattr(to, "default_value") and not hasattr(to.default_value, "__len__"):
                        to.default_value = 1.0
                tree.nodes.remove(n)
                if im.name not in seen:
                    note(notes, f"{mat.name}: its picture {os.path.basename(path) or im.name} is missing (not packed, not on disk) — "
                                "drawn magenta, as Blender draws it")
                seen.add(im.name)


# ── The export ──


def _stored(previous, key):
    v = previous.get(key) if hasattr(previous, "get") else None
    return v.to_dict() if hasattr(v, "to_dict") else v


# ── Colours from nodes, baked by Cycles ──
#
# glTF carries a colour as a constant or a picture. A base or glow colour made
# by nodes — a Voronoi through a ramp, a noise, a gradient on the object's
# coordinates — went out as the exporter's grey: a cube glowing cyan through
# cells came out a dull box. Such a colour is baked by Cycles into a picture on
# a fresh UV layout (only on objects whose materials use no pictures, so no
# other map loses its UVs): the base colour as DIFFUSE colour, the glow as
# EMIT, which is colour × strength, stored over its brightest with that as the
# strength.

BAKE_TEXELS_PER_M = 128
BAKE_MAX = 1024
# A LANDSCAPE: a scene whose surfaces one atlas would hold at under this many
# texels per metre (a lake and far hills around a pavilion). A room, a hall or
# a street is over it and is baked into its one atlas; a landscape is baked
# by size (below) into larger ones.
LANDSCAPE_TEXELS_PER_M = 4.0
LANDSCAPE_MAX = 2048
# ATLASES BY SIZE: one atlas for a whole scene gives every object the same
# texels per metre, so a 400 m lake took three quarters of the picture and a
# pavilion's thousand parts a texel or two each — flat colour where Blender
# draws grain. Objects are laid out with others of their own size: those one
# atlas holds at full density (LANDSCAPE_MAX / BAKE_TEXELS_PER_M squared, 256 m²)
# together, then each sixteen times the area (four times the length) above.
BAKE_CLASS = 16.0


def _from_nodes(socket):
    """A colour input fed by nodes that fold to no constant and are no plain picture."""
    if not socket.links:
        return False
    if _image_fed(socket):
        return False
    return _constant_colour(*_linked_from(socket)) is None


def _alpha_from_nodes(socket):
    """An alpha fed by nodes that are no picture and no number."""
    if not socket.links:
        return False
    if _image_fed(socket, ("Color", "Alpha")):
        return False
    node = _linked_from(socket)[0]
    return node is not None and node.type != "VALUE"


def _world_area(ob):
    s = ob.matrix_world.to_scale()
    return sum(p.area for p in ob.data.polygons) * abs(s.x * s.y)


_BAKING = []   # [fraction, text] of the atlas being baked, for its progress lines


def _baking(what):
    """A progress line for one bake of a landscape's atlas: each is seconds
    long, and a menu that says nothing for a minute looks stuck."""
    if _BAKING:
        step(_BAKING[0], f"{_BAKING[1]}: {what}")


def _size_classes(obs):
    """Objects grouped with others of their own surface area, smallest first."""
    full = (LANDSCAPE_MAX / BAKE_TEXELS_PER_M) ** 2
    classes = {}
    for ob in obs:
        s = ob.matrix_world.to_scale()
        area = sum(p.area for p in ob.data.polygons) * abs(s.x * s.y)
        k = 0 if area <= full else 1 + int(math.log(area / full, BAKE_CLASS))
        classes.setdefault(k, []).append(ob)
    return [classes[k] for k in sorted(classes)]


def _baked_colours(scene, notes, only=None):
    targets = {}
    for mat in bpy.data.materials:
        if not mat.node_tree or mat.users == 0 or _volume_only(mat) or _haze_card(mat):
            continue
        if only is not None and mat.name not in only:
            continue    # baked in an atlas of their own (see export_stage)
        node = _surface(mat)
        if node is None or node.type != "BSDF_PRINCIPLED":
            continue
        if any(n.type in ("TEX_IMAGE", "TEX_ENVIRONMENT") for n in _all_nodes(mat.node_tree)):
            continue
        i = node.inputs
        base = _from_nodes(i["Base Color"])
        glow = _from_nodes(i["Emission Color"]) and not i["Emission Strength"].links and i["Emission Strength"].default_value > 0
        # A CUT-OUT MADE BY NODES (a noise ramped into alpha): baked into the
        # colour picture's alpha, so the colour picture is made too
        alpha = _alpha_from_nodes(i["Alpha"])
        # A BUMP MADE BY NODES (a noise through a Bump node: water's ripples)
        # baked into a normal map, which glTF carries; a picture already in a
        # Normal Map node goes out as it is
        bump = bool(i["Normal"].links) and _linked_from(i["Normal"])[0] is not None \
            and _linked_from(i["Normal"])[0].type != "NORMAL_MAP"
        if base or glow or alpha or bump:
            targets[mat.name] = (base or alpha, glow, alpha, bump)
    if not targets:
        return
    obs = [ob for ob in scene.objects if ob.type == "MESH" and ob.visible_get() and not ob.hide_render and ob.data.polygons
           and any(s.material and s.material.name in targets for s in ob.material_slots)
           and all(s.material and not any(n.type in ("TEX_IMAGE", "TEX_ENVIRONMENT") for n in _all_nodes(s.material.node_tree))
                   for s in ob.material_slots if s.material and s.material.node_tree)]
    if not obs:
        return
    baked, cut, bump, sizes = set(), set(), set(), []
    landscape = BAKE_MAX / math.sqrt(max(sum(_world_area(ob) for ob in obs), 1e-9)) < LANDSCAPE_TEXELS_PER_M
    parts = _size_classes(obs) if landscape else [obs]
    for k, part in enumerate(parts):
        _BAKING[:] = [0.32 + 0.03 * k / len(parts), f"Colours from nodes, atlas {k + 1} of {len(parts)}"] if landscape else []
        worn = {s.material.name for ob in part for s in ob.material_slots if s.material}
        b, c, u, size = _bake_part(scene, {n: t for n, t in targets.items() if n in worn}, part, landscape)
        if b:
            baked |= b
            cut |= c
            bump |= u
            sizes.append(f"{size}x{size} on {len(part)}")
    if baked:
        note(notes, f"colours from nodes: {', '.join(sorted(baked))} baked by Cycles into pictures on atlases by object size "
                    f"({', '.join(sizes)} object(s); base colour and glow), which glTF can carry"
                    + (f"; the cut-out made by nodes in {', '.join(sorted(cut))} into the picture's alpha" if cut else "")
                    + (f"; the bump made by nodes in {', '.join(sorted(bump))} into a normal map" if bump else ""))


FINE_TEXELS = 16.0   # texels a face needs to be laid out by its own facing
# A BUMP NEEDS TEXELS: a ripple or a grain is centimetres across, and baked at
# a texel a metre it is no relief, only noise in the tangents of the atlas'
# stretched faces — streaks and dark specks down a far hillside. Under this
# many texels per metre the surface goes out smooth.
BUMP_TEXELS_PER_M = 16.0
# A LANDSCAPE'S BAKES ARE THE EXPORT'S TIME: on a pavilion by a lake, twelve
# bakes at 16 samples took three minutes of a four-minute export, and the menu
# looked stuck. A colour made by nodes has no noise to average, so four
# samples bake it as sixteen do; the texels a bake writes are read off the
# colour bake's own alpha; and objects outside the atlas are left out of the
# render unless a material looks for its neighbours (Ambient Occlusion, Bevel).
LANDSCAPE_SAMPLES = 4


def _lay_out(scene, obs, size):
    """One atlas for `obs` on their active UV layers. Smart project cuts a
    mesh wherever its faces turn 66° apart, which suits a room's boxes. A
    mesh finer than the atlas (a hillside of 60,000 faces at a texel each)
    it cut into thousands of islands smaller than a texel, each reading its
    neighbour in the atlas — the lake — instead of its neighbour on the hill.
    Such a mesh is cut only where it turns right round (89°), so it stays in
    a few pieces whose texels are each other's neighbours on the surface."""
    def area(ob):
        s = ob.matrix_world.to_scale()
        return sum(p.area for p in ob.data.polygons) * abs(s.x * s.y)
    areas = {ob.name: area(ob) for ob in obs}
    total = max(sum(areas.values()), 1e-9)
    # half the atlas is what a layout fills
    fine = [ob for ob in obs if 0.5 * size * size * areas[ob.name] / total / len(ob.data.polygons) < FINE_TEXELS]
    coarse = [ob for ob in obs if ob not in fine]

    def edit(group):
        for o in scene.objects:
            o.select_set(False)
        for ob in group:
            ob.select_set(True)
        bpy.context.view_layer.objects.active = group[0]
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")

    for group, angle in ((coarse, 66), (fine, 89)):
        if group:
            edit(group)
            bpy.ops.uv.smart_project(angle_limit=math.radians(angle), margin_method="FRACTION", island_margin=2.0 / size,
                                     area_weight=0.0, scale_to_bounds=False)
            bpy.ops.object.mode_set(mode="OBJECT")
    if fine and coarse:
        # the two layouts into one, at one texel density
        edit(obs)
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.average_islands_scale()
        bpy.ops.uv.pack_islands(margin_method="FRACTION", margin=2.0 / size)
        bpy.ops.object.mode_set(mode="OBJECT")


def _bake_part(scene, targets, obs, landscape):
    """One atlas: `obs` laid out together and their target materials baked.
    Returns the materials baked, those with a cut-out, those with a bump, and
    the atlas' size. A `landscape`'s atlas is larger, laid out for its fine
    meshes (_lay_out) and left with no empty texel (_filled)."""
    import numpy as np
    most = LANDSCAPE_MAX if landscape else BAKE_MAX
    if landscape and most / math.sqrt(max(sum(_world_area(ob) for ob in obs), 1e-9)) < BUMP_TEXELS_PER_M:
        targets = {n: (t[0], t[1], t[2], False) for n, t in targets.items() if any(t[:3])}
        if not targets:
            return set(), set(), set(), 0
    # ONE ATLAS, ONE BAKE: Cycles syncs the whole scene for every bake call,
    # so one call per object synced a room of 1,200 objects 65 times over for
    # its 65 stones. The objects are laid out together (as the occlusion's
    # atlas is) and baked as one joined copy (_bake_atlas), and each target
    # material wears the one picture on their shared UV layout.
    inside = set(obs)
    for name in list(targets):
        m = bpy.data.materials[name]
        if any(s.material == m for ob in scene.objects if ob not in inside for s in ob.material_slots):
            # also worn by something not laid out: those keep the nodes, and
            # the laid-out ones get a copy that wears the picture
            cp = m.copy()
            targets[cp.name] = targets[name]
            for ob in obs:
                for slot in ob.material_slots:
                    if slot.material == m:
                        slot.material = cp
            del targets[name]
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in obs:
        if ob.modifiers:
            ob.data = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
            ob.modifiers.clear()
        elif ob.data.users > 1:
            ob.data = ob.data.copy()
        # THE OBJECT'S OWN UVs STAY: a pattern read through them (a noise
        # stretched along a ring's UVs) is what the bake has to see. The
        # atlas is a layer of its own, the one baked into (active) while the
        # nodes go on reading the old one (active for render).
        me = ob.data
        render = next((uv for uv in me.uv_layers if uv.active_render), None)
        bake_uv = me.uv_layers.get("reze_bake") or me.uv_layers.new(name="reze_bake")
        me.uv_layers.active = bake_uv
        if render is not None:
            render.active_render = True
    size = _atlas_size(obs, BAKE_TEXELS_PER_M, most)
    if landscape:
        _baking("layout")
        _lay_out(scene, obs, size)
    else:
        vl = bpy.context.view_layer
        for o in scene.objects:
            o.select_set(False)
        for ob in obs:
            ob.select_set(True)
        vl.objects.active = obs[0]
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=2.0 / size, area_weight=0.0, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")
    # every material the joined copy wears gets the bake's image node (Cycles
    # bakes the active image node of each); the others' texels go unused
    worn = {s.material.name for ob in obs for s in ob.material_slots if s.material}
    baked = set()
    # the bakes read colour and glow at full coverage: Cycles weighs a
    # closure by the surface's alpha, so a cut-out's colours baked dim
    held = {}
    for n in targets:
        sock = _surface(bpy.data.materials[n]).inputs["Alpha"]
        held[n] = (sock.links[0].from_socket if sock.links else None, sock.default_value)
        for link in list(sock.links):
            sock.id_data.links.remove(link)
        sock.default_value = 1.0
    samples = LANDSCAPE_SAMPLES if landscape else 16
    alone = landscape and not any(n.type in ("AMBIENT_OCCLUSION", "BEVEL") for name in worn
                                  for n in _all_nodes(bpy.data.materials[name].node_tree))
    cover = colour = None
    if landscape and any(t[0] for t in targets.values()):
        _baking("colour")
        raw = _bake_raw(scene, obs, worn, size, samples, "reze_bake", alpha=True, alone=alone, type="DIFFUSE", pass_filter={"COLOR"})
        cover = raw[..., 3] > 0
        colour = _filled(raw[..., :3], cover)
    elif landscape:
        cover = _atlas_cover(scene, obs, worn, size, uv="reze_bake", alone=alone)
    coverage = None
    if any(t[2] for t in targets.values()):
        # the alpha baked as a glow: its source wired into the emission for
        # this one bake, the emission put back after
        kept = {}
        for n, t in targets.items():
            if not t[2]:
                continue
            nt = bpy.data.materials[n].node_tree
            bsdf = _surface(bpy.data.materials[n])
            ec, es = bsdf.inputs["Emission Color"], bsdf.inputs["Emission Strength"]
            kept[n] = (ec.links[0].from_socket if ec.links else None, tuple(ec.default_value), es.default_value)
            for link in list(ec.links):
                nt.links.remove(link)
            nt.links.new(held[n][0], ec)
            es.default_value = 1.0
        try:
            coverage = np.clip(_bake_atlas(scene, obs, worn, size, samples, uv="reze_bake", smooth=False, cover=cover, alone=alone, type="EMIT")[..., 0], 0, 1)
        finally:
            for n, (src, colour, strength) in kept.items():
                nt = bpy.data.materials[n].node_tree
                bsdf = _surface(bpy.data.materials[n])
                ec = bsdf.inputs["Emission Color"]
                for link in list(ec.links):
                    nt.links.remove(link)
                if src is not None:
                    nt.links.new(src, ec)
                ec.default_value = colour
                bsdf.inputs["Emission Strength"].default_value = strength
    bumped = [n for n in targets if targets[n][3]]
    if bumped:
        _baking("bump")
        # tangent space on the atlas' own UVs, which glTF's tangents follow
        nrm = _bake_atlas(scene, obs, worn, size, samples, uv="reze_bake", smooth=False, cover=cover, alone=alone, type="NORMAL", normal_space="TANGENT")
        img = bpy.data.images.new("reze normal", size, size)
        img.colorspace_settings.name = "Non-Color"
        img.pixels.foreach_set(np.concatenate([np.clip(nrm, 0, 1), np.ones((size, size, 1))], axis=-1).astype(np.float32).ravel())
        img.pack()
        for n in bumped:
            m = bpy.data.materials[n]
            nt = m.node_tree
            bsdf = _surface(m)
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = img
            tex.interpolation = "Linear"
            uvn = nt.nodes.new("ShaderNodeUVMap")
            uvn.uv_map = "reze_bake"
            nt.links.new(uvn.outputs[0], tex.inputs["Vector"])
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.uv_map = "reze_bake"
            nt.links.new(tex.outputs["Color"], nm.inputs["Color"])
            for link in list(bsdf.inputs["Normal"].links):
                nt.links.remove(link)
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
            baked.add(n)
    for kind in ("EMIT", "DIFFUSE"):
        want = [bpy.data.materials[n] for n in targets if targets[n][0 if kind == "DIFFUSE" else 1]]
        if not want:
            continue
        if kind == "DIFFUSE" and colour is not None:
            rgb = colour
        elif kind == "DIFFUSE":
            rgb = _bake_atlas(scene, obs, worn, size, samples, uv="reze_bake", smooth=False, cover=cover, alone=alone, type="DIFFUSE", pass_filter={"COLOR"})
        else:
            _baking("glow")
            rgb = _bake_atlas(scene, obs, worn, size, samples, uv="reze_bake", smooth=False, cover=cover, alone=alone, type="EMIT")
        top = float(rgb.max()) if kind == "EMIT" else 1.0
        if top <= 0:
            continue
        # a glow under 1 is kept as it is: glTF writes a strength under 1 as
        # a factor on the picture, which the app does not read beside one —
        # a mist at 0.4 went in at 1
        top = max(top, 1.0)
        v = np.clip(rgb / top, 0, 1)
        enc = np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)
        a = coverage[..., None] if kind == "DIFFUSE" and coverage is not None else np.ones((size, size, 1))
        out = bpy.data.images.new(f"reze {'glow' if kind == 'EMIT' else 'colour'}", size, size, alpha=True)
        out.pixels.foreach_set(np.concatenate([enc, a], axis=-1).astype(np.float32).ravel())
        out.pack()
        for m in want:
            nt = m.node_tree
            bsdf = _surface(m)
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = out
            uvn = nt.nodes.new("ShaderNodeUVMap")
            uvn.uv_map = "reze_bake"
            nt.links.new(uvn.outputs[0], tex.inputs["Vector"])
            if kind == "DIFFUSE" and targets[m.name][2]:
                nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
            sock = bsdf.inputs["Emission Color" if kind == "EMIT" else "Base Color"]
            for link in list(sock.links):
                nt.links.remove(link)
            nt.links.new(tex.outputs["Color"], sock)
            if kind == "EMIT":
                bsdf.inputs["Emission Strength"].default_value = top
            baked.add(m.name)
    # the pictures stand in for every node that read the object's own UVs (its
    # materials hold no other pictures), so the atlas becomes its only layer:
    # the app reads base colour and glow through the first
    for ob in obs:
        me = ob.data
        for uv in [uv for uv in me.uv_layers if uv.name != "reze_bake"]:
            me.uv_layers.remove(uv)
        if "reze_bake" in me.uv_layers:
            me.uv_layers["reze_bake"].active = True
            me.uv_layers["reze_bake"].active_render = True
    for n, (src, value) in held.items():
        sock = _surface(bpy.data.materials[n]).inputs["Alpha"]
        if sock.links:
            continue    # the baked alpha
        sock.default_value = value
        if src is not None:
            sock.id_data.links.new(src, sock)
    return (baked, {n for n in baked if targets.get(n, (0, 0, 0, 0))[2]},
            {n for n in baked if targets.get(n, (0, 0, 0, 0))[3]}, size)


# ── Occlusion: the room's own contact darkening, baked by Cycles ──

OCC_TEXELS_PER_M = 16    # texels per metre across the atlas, before the size cap
OCC_MAX = 1024           # the atlas' side at most
OCC_SAMPLES = 16
OCC_DISTANCE = 1.0      # m: the bake's reach, a contact shadow (see _occlusion)


def _plain_material(mat):
    """A lit material with no pictures at all: its UVs are free for the bake,
    and its roughness and metal are single numbers the occlusion map can carry."""
    if not mat or not mat.use_nodes or not mat.node_tree or _volume_only(mat):
        return False
    if (mat.get("reze") or {}).get("unlit"):
        return False
    src = _surface(mat)
    if src is None or src.type != "BSDF_PRINCIPLED":
        return False
    if any(n.type in ("TEX_IMAGE", "TEX_ENVIRONMENT") for n in _all_nodes(mat.node_tree)):
        return False
    return not (src.inputs["Roughness"].links or src.inputs["Metallic"].links)


_ATLAS = {}


def _atlas(scene, texels_per_m=OCC_TEXELS_PER_M, most=OCC_MAX):
    """The objects whose materials are all plain, each with its own mesh and
    one fresh UV layer laid out as one atlas for the scene (smart project),
    and those materials' names. Laid out once, its islands spaced for a
    picture at `texels_per_m` (_ATLAS["size"]): the light bake and the
    occlusion share it."""
    if "obs" in _ATLAS:
        return _ATLAS["obs"], _ATLAS["plain"]
    plain = {m.name for m in bpy.data.materials if _plain_material(m)}
    meshes = [ob for ob in scene.objects if ob.type == "MESH" and ob.visible_get() and not ob.hide_render and ob.data.polygons]
    # a material also worn by an object that cannot be laid out is left as it is
    while True:
        obs = [ob for ob in meshes if ob.material_slots and all(s.material and s.material.name in plain for s in ob.material_slots)]
        keep_obs = set(obs)
        drop = {s.material.name for ob in meshes if ob not in keep_obs for s in ob.material_slots if s.material} & plain
        if not drop:
            break
        plain -= drop
    _ATLAS.update(obs=obs, plain=plain)
    if not obs:
        return obs, plain
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in obs:
        # its own mesh, modifiers applied, one UV layer: the atlas
        if ob.modifiers:
            ob.data = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
            ob.modifiers.clear()
        elif ob.data.users > 1:
            ob.data = ob.data.copy()
        me = ob.data
        for uv in list(me.uv_layers):
            me.uv_layers.remove(uv)
        me.uv_layers.new(name="UVMap")
        _face_the_cast(ob)
    size = _ATLAS["size"] = _atlas_size(obs, texels_per_m, most)
    vl = bpy.context.view_layer
    for ob in scene.objects:
        ob.select_set(False)
    for ob in obs:
        ob.select_set(True)
    vl.objects.active = obs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=2.0 / size, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    return obs, plain


def _face_the_cast(ob):
    """An OPEN surface (a plane, a wall of one sheet) has two sides and Cycles
    shades whichever one it sees, but a bake reads only the side its normal is
    on. Faces of an open mesh turned away from where the cast stands are
    flipped, so the bake and the app's lamps both work on the side the room
    sees. A closed mesh's normals already point out of it."""
    import bmesh
    from mathutils import Vector
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    if not any(e.is_boundary for e in bm.edges):
        bm.free()
        return
    mw = ob.matrix_world
    nm = mw.to_3x3().inverted_safe().transposed()
    cast = Vector((0.0, 0.0, PROBE_HEIGHT))
    away = [f for f in bm.faces if (nm @ f.normal).dot(cast - mw @ f.calc_center_median()) < 0]
    if away:
        bmesh.ops.reverse_faces(bm, faces=away)
        bm.to_mesh(ob.data)
    bm.free()


def _atlas_size(obs, texels_per_m, most):
    area = 0.0
    for ob in obs:
        s = ob.matrix_world.to_scale()
        area += sum(p.area for p in ob.data.polygons) * abs(s.x * s.y)
    return int(min(most, max(64, 2 ** math.ceil(math.log2(max(1.0, math.sqrt(area) * texels_per_m))))))


def _filled(rgb, baked):
    """A bake with every texel it left empty given the colour of the baked
    texels nearest it, coarser and coarser (pull-push). A face smaller than a
    texel covers no texel's centre and bakes nothing; drawn, it read the
    atlas' black ground: stair risers and far hillsides went out as black
    patches."""
    import numpy as np
    if baked.all() or not baked.any():
        return rgb
    levels = []
    c, w = rgb * baked[..., None], baked.astype(np.float64)
    while c.shape[0] > 1:
        levels.append((c, w))
        h = c.shape[0] // 2
        c = c.reshape(h, 2, h, 2, 3).sum((1, 3))
        w = w.reshape(h, 2, h, 2).sum((1, 3))
    fill = c / np.maximum(w[..., None], 1e-12)
    for c, w in reversed(levels):
        up = fill.repeat(2, 0).repeat(2, 1)
        fill = np.where(w[..., None] > 0, c / np.maximum(w[..., None], 1e-12), up)
    return fill


def _bake_atlas(scene, obs, plain, size, samples, uv=None, smooth=True, cover=None, alone=False, **bake):
    """Cycles bakes the atlas objects into one float picture of `size`, on
    their active UV layer or the one named `uv`, returned as an (H, W, 3)
    array, smoothed over 3x3 texels unless `smooth` is off. With `cover`
    (_atlas_cover), no texel is left empty (_filled)."""
    import numpy as np
    px = _bake_raw(scene, obs, plain, size, samples, uv, alone=alone, **bake)
    rgb = px[..., :3] if cover is None else _filled(px[..., :3], cover)
    if not smooth:
        return rgb
    # the bake's grain, smoothed over 3x3 texels
    pad = np.pad(rgb, ((1, 1), (1, 1), (0, 0)), mode="edge")
    return sum(pad[1 + dy:1 + dy + size, 1 + dx:1 + dx + size] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9.0


def _atlas_cover(scene, obs, plain, size, uv=None, alone=False):
    """The atlas' texels a bake writes, as an (H, W) mask: a colour bake's
    alpha, which is the one pass that marks them."""
    return _bake_raw(scene, obs, plain, size, 1, uv, alpha=True, alone=alone, type="DIFFUSE", pass_filter={"COLOR"})[..., 3] > 0


def _bake_raw(scene, obs, plain, size, samples, uv=None, alpha=False, alone=False, **bake):
    """One Cycles bake of the atlas objects, as an (H, W, 4) array. `alone`
    leaves every other object out of the render."""
    import numpy as np
    img = bpy.data.images.new("reze_atlas_bake", size, size, alpha=alpha, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    added = []
    for name in plain:
        nt = bpy.data.materials[name].node_tree
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = img
        nt.nodes.active = n
        added.append((nt, n))
    # what is not a surface does not occlude: the haze's glow cards
    hidden = [ob for ob in scene.objects if ob.type == "MESH" and not ob.hide_render and ob.material_slots
              and all(s.material and (s.material.get("reze") or {}).get("unlit") for s in ob.material_slots)]
    if alone:
        inside = set(obs)
        hidden += [ob for ob in scene.objects if ob.type == "MESH" and not ob.hide_render and ob not in inside and ob not in hidden]
    for ob in hidden:
        ob.hide_render = True
    # BAKED AS ONE OBJECT: Cycles bakes the selected objects one by one, each
    # a whole scene sync, so two thousand props took minutes. A joined copy
    # stands in for them (the originals hidden meanwhile), one sync, one pass.
    vl = bpy.context.view_layer
    copies = []
    for ob in obs:
        cp = bpy.data.objects.new("reze_occ_part", ob.data.copy())
        cp.matrix_world = ob.matrix_world
        if uv:
            cp.data.uv_layers.active = cp.data.uv_layers[uv]
        scene.collection.objects.link(cp)
        copies.append(cp)
        ob.hide_render = True
    for ob in scene.objects:
        ob.select_set(False)
    for cp in copies:
        cp.select_set(True)
    vl.objects.active = copies[0]
    bpy.ops.object.join()
    joined = vl.objects.active
    c = scene.cycles
    keep = (scene.render.engine, c.samples, c.use_denoising)
    try:
        scene.render.engine = "CYCLES"
        c.samples = samples
        bpy.ops.object.bake(margin=2, use_clear=True, **bake)
    finally:
        scene.render.engine, c.samples, c.use_denoising = keep
        me = joined.data
        bpy.data.objects.remove(joined)
        bpy.data.meshes.remove(me)
        for ob in obs:
            ob.hide_render = False
        for ob in hidden:
            ob.hide_render = False
        for nt, n in added:
            nt.nodes.remove(n)
    px = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(size, size, 4).astype(np.float64)


# ── Baked light: Cycles' diffuse (lamps, sky, bounce, shadows) as the surface's glow ──

LIGHT_TEXELS_PER_M = 48   # texels per metre across the atlas, before the size cap
LIGHT_MAX = 2048
LIGHT_SAMPLES = 256


def _light_bake(scene, notes):
    """BAKED LIGHT, opt-in: the stage's dielectric surfaces leave as Cycles
    lights them — lamps, glows, sky, bounce and shadows — and the app adds
    only their highlights and reflections, which stay live. Run with
    Blender's own rig, before any light is converted. The cast's shadows do
    not fall on these surfaces, and the app's lights do not change them.

      a PLAIN surface (no pictures): its diffuse, times its colour, baked
        into the shared atlas on its own fresh UVs, out as its glow over a
        black base colour (_write_occlusion).
      a TEXTURED surface: the light alone on a second UV layer, LightUV, one
        atlas for all of them; out as its emissive picture on TEXCOORD_1,
        flagged `lightmap`, which the app multiplies by the surface's own
        colour at full resolution (stageLightmapGraph).

    Returns {"plain": {material: (H, W, 3) radiance},
             "maps": {material: (H, W, 3) irradiance/π}}."""
    import numpy as np
    from mathutils import Vector
    out = {"plain": {}, "maps": {}}
    obs, plain = _atlas(scene, LIGHT_TEXELS_PER_M, LIGHT_MAX)

    def takes_light(name):
        # a metal has no diffuse to bake; a glowing surface is its own light
        i = _surface(bpy.data.materials[name]).inputs
        glows = i["Emission Strength"].default_value > 0 and any(c > 0 for c in i["Emission Color"].default_value[:3])
        return i["Metallic"].default_value < 0.5 and not glows
    lit = {n for n in plain if takes_light(n)} if obs else set()
    mapped, maps = _lightmap_objects(scene, set(plain))
    if not lit and not maps:
        return out
    # A BAKE DOES NOT KNOW IT STARTS IN THE HAZE: its rays leave the surface
    # with no volume around them, so a lamp's light reached the floor
    # undimmed (a stage's pools 1.3x Cycles' own). For the bake the haze is
    # taken away and each light inside it dimmed by e^(-sigma d) over its own
    # way to what it lights: a spot down its axis to what it hits, any other
    # light the mean way to the surfaces round it.
    boxes = _haze_boxes(scene)
    dimmed, gone = [], []
    if boxes:
        bvh = _surfaces_bvh(scene)
        for ob in scene.objects:
            if ob.type != "LIGHT" or ob.data.type == "SUN" or not ob.visible_get() or ob.hide_render:
                continue
            at = np.array(ob.matrix_world.translation)
            box = next((b for b in boxes if np.all(at >= b[3] - 0.01) and np.all(at <= b[4] + 0.01)), None)
            if box is None:
                continue
            d = _mean_exit(bvh, at, box[3], box[4]) if bvh else 0.0
            if ob.data.type == "SPOT" and bvh:
                axis = (ob.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized()
                hit = bvh.ray_cast(Vector(at), axis, 1e4)
                if hit[0] is not None:
                    d = hit[3]
            dimmed.append((ob.data, ob.data.energy))
            ob.data.energy *= math.exp(-box[1] * d)
        gone = [b[0] for b in boxes]
        for ob in gone:
            ob.hide_render = True
    try:
        if lit:
            size = _ATLAS["size"]
            rad = _bake_atlas(scene, obs, plain, size, LIGHT_SAMPLES, type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT", "COLOR"})
            out["plain"] = {n: rad for n in lit}
            note(notes, f"baked light: {len(lit)} plain material(s) leave as Cycles lights them ({size}x{size} atlas, "
                        f"{LIGHT_SAMPLES} samples); the app adds only their highlights, and the cast's shadows do not fall on them")
        if maps:
            size = _atlas_size(mapped, LIGHTMAP_TEXELS_PER_M, LIGHTMAP_MAX)
            every = {sl.material.name for ob in mapped for sl in ob.material_slots if sl.material and sl.material.node_tree}
            light = _bake_atlas(scene, mapped, every, size, LIGHT_SAMPLES, uv="LightUV", type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"})
            out["maps"] = {n: light for n in maps}
            note(notes, f"baked light: {len(maps)} textured material(s) on {len(mapped)} object(s) carry Cycles' light as a light map "
                        f"({size}x{size}, second UVs); the app multiplies it by their own colour")
    finally:
        for data, energy in dimmed:
            data.energy = energy
        for ob in gone:
            ob.hide_render = False
    return out


LIGHTMAP_TEXELS_PER_M = 24
LIGHTMAP_MAX = 4096


def _lightmap_material(mat):
    """A lit dielectric with pictures: the light-map bake's (the plain bake
    takes the ones without)."""
    if not mat or not mat.use_nodes or not mat.node_tree or _volume_only(mat) or _plain_material(mat):
        return False
    r = mat.get("reze") or {}
    if r.get("unlit") or r.get("additive") or r.get("cover"):
        return False
    src = _surface(mat)
    if src is None or src.type != "BSDF_PRINCIPLED":
        return False
    i = src.inputs
    if i["Metallic"].links or i["Metallic"].default_value >= 0.5:
        return False
    if "Transmission Weight" in i and (i["Transmission Weight"].links or i["Transmission Weight"].default_value > 0.5):
        return False
    glows = i["Emission Strength"].links or (i["Emission Strength"].default_value > 0 and (
        i["Emission Color"].links or any(c > 0 for c in i["Emission Color"].default_value[:3])))
    return not glows


def _lightmap_objects(scene, plain):
    """The objects wearing a light-mapped material, each with its own mesh and a
    second UV layer, LightUV, laid out as one atlas for them all (smart
    project; their first UVs are their pictures'), and those materials."""
    maps = {m.name for m in bpy.data.materials if _lightmap_material(m)}
    def own_uvs(ob):
        # LightUV must be the second layer (TEXCOORD_1), so the others go:
        # not on an object whose materials name a layer other than its first
        first = ob.data.uv_layers[0].name
        return all(n.uv_map in ("", first) for sl in ob.material_slots if sl.material and sl.material.node_tree
                   for n in _all_nodes(sl.material.node_tree) if n.type == "UVMAP")
    obs = [ob for ob in scene.objects if ob.type == "MESH" and ob.visible_get() and not ob.hide_render and ob.data.polygons
           and ob.data.uv_layers and any(sl.material and sl.material.name in maps for sl in ob.material_slots) and own_uvs(ob)]
    if not obs:
        return [], set()
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in obs:
        if ob.modifiers:
            ob.data = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
            ob.modifiers.clear()
        elif ob.data.users > 1:
            ob.data = ob.data.copy()
        me = ob.data
        while len(me.uv_layers) > 1:
            me.uv_layers.remove(me.uv_layers[-1])
        me.uv_layers.new(name="LightUV")
        me.uv_layers.active = me.uv_layers["LightUV"]
        me.uv_layers[0].active_render = True
        _face_the_cast(ob)
    size = _atlas_size(obs, LIGHTMAP_TEXELS_PER_M, LIGHTMAP_MAX)
    vl = bpy.context.view_layer
    for ob in scene.objects:
        ob.select_set(False)
    for ob in obs:
        ob.select_set(True)
    vl.objects.active = obs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=2.0 / size, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    for ob in obs:
        ob.data.uv_layers.active = ob.data.uv_layers[0]
    return obs, {n for n in maps if any(sl.material and sl.material.name == n for ob in obs for sl in ob.material_slots)}


def _occlusion(scene, notes):
    """AMBIENT OCCLUSION, LIGHT ONLY, into glTF's occlusion channel.

    The app's ambient and its reflection probe light every point of a surface
    alike: nothing darkens a corner, the floor under a chair or a stage's lip.
    Cycles bakes how much of the room each point sees (AO, out to the world's
    own AO distance) and it goes out as the R of each plain material's
    occlusion-roughness-metal map; the colours are not touched. Only
    materials without pictures (their UVs are free, so the add-on lays them out
    afresh, one atlas for the scene). The app scales only the ambient and the
    reflections by it, as glTF and Unity do: a lamp's direct light is not
    shadowed by it.

    Returns {material name: (atlas (H, W) floats, roughness, metal)} for
    _write_occlusion, which adds the maps to the written .glb."""
    obs, plain = _atlas(scene)
    if not obs:
        return {}
    # at the size the atlas was spaced for: smaller, its islands bleed together
    size = _ATLAS["size"]
    # CONTACT SHADOW ONLY: the ambient is measured by Cycles inside the room,
    # so how much of the room a point sees is in it already; out to the
    # world's AO distance (10 m by default) a closed room baked black
    ls = scene.world.light_settings if scene.world else None
    keep_dist = ls.distance if ls else None
    distance = min(keep_dist or OCC_DISTANCE, OCC_DISTANCE)
    if ls:
        ls.distance = distance
    try:
        ao = _bake_atlas(scene, obs, plain, size, OCC_SAMPLES, type="AO")[..., 0]
    finally:
        if ls:
            ls.distance = keep_dist
    out = {}
    for name in plain:
        src = _surface(bpy.data.materials[name])
        out[name] = (ao, float(src.inputs["Roughness"].default_value), float(src.inputs["Metallic"].default_value))
    note(notes, f"occlusion: {len(out)} plain material(s) on {len(obs)} object(s) baked by Cycles into one {size}x{size} atlas "
                f"(AO out to {distance:.1f} m); it darkens their ambient and reflections, not the lamps")
    return out


def _write_occlusion(path, occ, webp=True, quality=90, light=None, lightmaps=None):
    """Add each plain material's occlusion-roughness-metal map to the written
    .glb: R the baked occlusion, G its roughness, B its metal, as glTF packs
    them, on TEXCOORD_0 (the atlas). A material in `light` (_light_bake) also
    gets its baked light as its emissive picture, at the emissive strength of
    its brightest texel, over a black base colour. A material in `lightmaps`
    gets its light map as its emissive picture on TEXCOORD_1, flagged
    extras.reze.lightmap; its own colour stays."""
    light = light or {}
    lightmaps = lightmaps or {}
    import struct
    import numpy as np
    if not occ and not light and not lightmaps:
        return
    with open(path, "rb") as f:
        data = f.read()
    jlen = struct.unpack_from("<I", data, 12)[0]
    g = json.loads(data[20:20 + jlen])
    blen = struct.unpack_from("<I", data, 20 + jlen)[0]
    binary = bytearray(data[28 + jlen:28 + jlen + blen])
    ext = "webp" if webp else "png"
    tmp = tempfile.mkdtemp(prefix="reze_occ_")
    settings = bpy.context.scene.render.image_settings
    keep = (settings.file_format, settings.quality, settings.color_mode)
    try:
        settings.file_format = "WEBP" if webp else "PNG"
        settings.quality = quality
        settings.color_mode = "RGB"
        def add_texture(px, name):
            h, w = px.shape[:2]
            img = bpy.data.images.new(name, w, h)
            img.colorspace_settings.name = "Non-Color"
            img.pixels.foreach_set(px.astype(np.float32).ravel())
            file = os.path.join(tmp, f"{name}.{ext}")
            img.filepath_raw = file
            img.file_format = settings.file_format
            img.save()
            bpy.data.images.remove(img)
            with open(file, "rb") as f:
                blob = f.read()
            while len(binary) % 4:
                binary.append(0)
            g.setdefault("bufferViews", []).append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(blob)})
            binary.extend(blob)
            g.setdefault("images", []).append({"bufferView": len(g["bufferViews"]) - 1, "mimeType": f"image/{ext}"})
            image = len(g["images"]) - 1
            g.setdefault("textures", []).append({"extensions": {"EXT_texture_webp": {"source": image}}} if webp else {"source": image})
            return len(g["textures"]) - 1

        light_tex = {}
        for m in g.get("materials", []):
            if m["name"] in light:
                rad = light[m["name"]]
                if id(rad) not in light_tex:
                    top = float(rad.max())
                    v = np.clip(rad / max(top, 1e-9), 0, 1)
                    enc = np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)
                    light_tex[id(rad)] = (add_texture(np.concatenate([enc, np.ones(enc.shape[:2] + (1,))], axis=-1), "light"), top)
                t, top = light_tex[id(rad)]
                pbr = m.setdefault("pbrMetallicRoughness", {})
                pbr["baseColorFactor"] = [0.0, 0.0, 0.0, (pbr.get("baseColorFactor") or [1, 1, 1, 1])[3]]
                m["emissiveTexture"] = {"index": t}
                m["emissiveFactor"] = [1.0, 1.0, 1.0]
                m.setdefault("extensions", {})["KHR_materials_emissive_strength"] = {"emissiveStrength": top}
                if "KHR_materials_emissive_strength" not in g.setdefault("extensionsUsed", []):
                    g["extensionsUsed"].append("KHR_materials_emissive_strength")
            if m["name"] in lightmaps:
                irr = lightmaps[m["name"]]
                if id(irr) not in light_tex:
                    top = float(irr.max())
                    v = np.clip(irr / max(top, 1e-9), 0, 1)
                    enc = np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)
                    light_tex[id(irr)] = (add_texture(np.concatenate([enc, np.ones(enc.shape[:2] + (1,))], axis=-1), "lightmap"), top)
                t, top = light_tex[id(irr)]
                m["emissiveTexture"] = {"index": t, "texCoord": 1}
                m["emissiveFactor"] = [1.0, 1.0, 1.0]
                m.setdefault("extensions", {})["KHR_materials_emissive_strength"] = {"emissiveStrength": top}
                m.setdefault("extras", {}).setdefault("reze", {})["lightmap"] = True
                if "KHR_materials_emissive_strength" not in g.setdefault("extensionsUsed", []):
                    g["extensionsUsed"].append("KHR_materials_emissive_strength")
            if m["name"] not in occ:
                continue
            ao, rough, metal = occ[m["name"]]
            h, w = ao.shape
            img = bpy.data.images.new("reze_orm", w, h)
            img.colorspace_settings.name = "Non-Color"
            px = np.empty((h, w, 4), dtype=np.float32)
            px[..., 0] = np.clip(ao, 0, 1)
            px[..., 1] = rough
            px[..., 2] = metal
            px[..., 3] = 1.0
            img.pixels.foreach_set(px.ravel())
            file = os.path.join(tmp, f"orm.{ext}")
            img.filepath_raw = file
            img.file_format = settings.file_format
            img.save()
            bpy.data.images.remove(img)
            with open(file, "rb") as f:
                blob = f.read()
            while len(binary) % 4:
                binary.append(0)
            g.setdefault("bufferViews", []).append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(blob)})
            binary += blob
            g.setdefault("images", []).append({"bufferView": len(g["bufferViews"]) - 1, "mimeType": f"image/{ext}"})
            image = len(g["images"]) - 1
            g.setdefault("textures", []).append({"extensions": {"EXT_texture_webp": {"source": image}}} if webp else {"source": image})
            t = len(g["textures"]) - 1
            pbr = m.setdefault("pbrMetallicRoughness", {})
            pbr["metallicRoughnessTexture"] = {"index": t}
            pbr["metallicFactor"] = 1.0
            pbr["roughnessFactor"] = 1.0
            m["occlusionTexture"] = {"index": t}
    finally:
        settings.file_format, settings.quality, settings.color_mode = keep
        shutil.rmtree(tmp, ignore_errors=True)
    if webp and "EXT_texture_webp" not in g.setdefault("extensionsUsed", []):
        g["extensionsUsed"].append("EXT_texture_webp")
    while len(binary) % 4:
        binary.append(0)
    g["buffers"][0]["byteLength"] = len(binary)
    js = json.dumps(g, separators=(",", ":"), ensure_ascii=False).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binary)) + struct.pack("<II", len(js), 0x4E4F534A) + js \
        + struct.pack("<II", len(binary), 0x004E4942) + bytes(binary)
    with open(path, "wb") as f:
        f.write(out)


def export_stage(out_path, webp=True, quality=90, bake_light=False):
    """Write the current scene as a stage .glb. Returns the notes it made."""
    scene = bpy.context.scene
    _ATLAS.clear()
    notes = []
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")

    step(0.05, "Reading the scene")
    _missing_pictures(notes)

    step(0.15, "Particles")
    particles = _particles(scene, notes)
    step(0.3, "Making instances real")
    _realize(scene, notes)
    _coplanar(scene, notes)
    _inline_surface_groups(notes)
    _unlit_sheets(scene, notes)
    sheer = _sheer_surfaces(scene, notes)
    sheer |= _two_sided(scene, notes)
    glows = _emission_surfaces(notes)
    try:
        _seen_from_the_cast(notes)
        _tinted_pictures(scene, notes, _mixed_surfaces(notes))
    except Exception as e:  # noqa: BLE001 — those surfaces then go out as glTF reads them
        note(notes, f"mixed surfaces: could not be written as one ({e})")
    _fold_node_numbers(scene, notes)
    for mat in bpy.data.materials:
        _fold_emission(mat)

    previous = scene.get("reze")
    carried = {k: _stored(previous, k) for k in ("grading", "ambient", "fog", "groundShadow")}
    device = _cycles_device(scene)
    step(0.32, "Colours from nodes")
    # a sky card or a sheet of gauze in an atlas of its own: one 280 m card
    # laid out with the rocks would take nearly all of their texels
    for only in (glows, sheer, None):
        if only is not None and not only:
            continue
        try:
            _baked_colours(scene, notes, only=only)
        except Exception as e:  # noqa: BLE001 — the stage still exports without them
            note(notes, f"colours from nodes: could not be baked ({e})")
    # before anything below keeps a material by its name (the occlusion, the baked light)
    _file_names(notes)
    ambient = None
    if not carried.get("ambient"):
        step(0.35, f"Measuring the room's light (Cycles on {device})")
        try:
            ambient = {"sh": _ambient(scene, notes)}
        except Exception as e:  # noqa: BLE001 — the stage still exports without it
            note(notes, f"ambient: could not be measured ({e})")
    light = {"plain": {}, "maps": {}}
    if bake_light:
        step(0.4, f"Baking the light (Cycles on {device})")
        try:
            light = _light_bake(scene, notes)
        except Exception as e:  # noqa: BLE001 — the stage still exports, lit live
            note(notes, f"baked light: could not be baked ({e})")
    haze_world = None
    haze_probe = None
    if _has_haze(scene):
        step(0.45, "The sky through the haze")
        try:
            haze_world, haze_probe = _haze_world(scene, notes)
        except Exception as e:  # noqa: BLE001
            note(notes, f"world: the haze could not be rendered into it ({e})")
    # the haze is measured with Blender's own rig, before any light is converted
    fog = None if carried.get("fog") else _haze(scene, notes, haze_probe)
    step(0.48, "Glow in the haze")
    try:
        _glow_cards(scene, notes)
    except Exception as e:  # noqa: BLE001
        note(notes, f"haze glow: could not be built ({e})")
    step(0.5, "Lights")
    _lights(scene, notes)
    step(0.55, "Glowing surfaces")
    before = {ob.name for ob in scene.objects if ob.type == "LIGHT"}
    _glow_lamps(scene, notes)
    # the glowing surfaces light the haze as the lights do
    try:
        _glow_cards(scene, notes, only={ob.name for ob in scene.objects if ob.type == "LIGHT"} - before)
    except Exception as e:  # noqa: BLE001
        note(notes, f"haze glow: the glowing surfaces' could not be built ({e})")
    # the volumes themselves stay behind: glTF would draw each as a solid box
    for ob in scene.objects:
        if ob.type == "MESH" and ob.material_slots and all(s.material and _volume_only(s.material) for s in ob.material_slots):
            ob.hide_render = True
    step(0.6, "World")
    world = _world(scene, notes, haze_world)

    step(0.65, "Occlusion")
    occ = {}
    try:
        _mirror_surface(scene, notes)
    except Exception as e:  # noqa: BLE001 — the surface then reflects the world like the rest
        note(notes, f"mirror: could not be read ({e})")
    try:
        occ = _occlusion(scene, notes)
    except Exception as e:  # noqa: BLE001 — the stage still exports without it
        note(notes, f"occlusion: could not be baked ({e})")

    vs = scene.view_settings
    view = {"transform": vs.view_transform, "look": vs.look, "exposure": vs.exposure, "gamma": vs.gamma}
    pixel = _pixel_filter(scene)
    if pixel:
        view["filter"] = pixel
    try:
        view["lut"] = _view_lut(scene)
        note(notes, f"view: {vs.view_transform}" + (f" / {vs.look}" if vs.look not in ("", "None") else "") + " baked from Blender's colour management")
    except Exception as e:  # noqa: BLE001 — the app's nearest curve then stands in
        note(notes, f"view: could not be baked ({e}); the app's nearest curve stands in")

    bloom = _glare(scene)
    note(notes, "glare: " + (f"bloom from {bloom['threshold']:.2f} at {bloom['intensity']:.2f}, scatter {bloom['scatter']:.2f}" if bloom["enabled"]
                             else bloom.get("note", "none in the compositor, so no bloom")))
    bloom.pop("note", None)
    probe = None
    if haze_world is None:
        try:
            probe = _room_probe(scene, notes)
        except Exception as e:  # noqa: BLE001 — the world then stands in for the reflections
            note(notes, f"reflections: the room could not be measured ({e})")
    scene["reze"] = {"version": 1, "world": world, "view": view, "bloom": bloom, "notes": notes,
                     # Principled's highlights: Schlick's Fresnel on every lamp,
                     # where a Unity stage keeps URP's fixed reflectance
                     "shading": "principled",
                     **({"ambient": ambient} if ambient else {}), **({"fog": fog} if fog else {}),
                     # The world picture is what Cycles sees from the stage,
                     # haze included, so the stage reflects that rather than the
                     # app's own capture (lit without the lamps' shadows, it
                     # comes out too bright on a shiny floor).
                     # Unless the cast stands in a roofed room of its own, which
                     # then reflects itself (_room_probe).
                     # With the light baked the app's own capture of the stage is
                     # Cycles' picture of it, shadows and all, and reflects that.
                     **({"probe": probe} if probe else {"reflections": "world"} if world and world.get("format") == "hdr" and not (light["plain"] or light["maps"]) else {}),
                     **{k: v for k, v in carried.items() if v},
                     **({"particlesJson": json.dumps(particles)} if particles else {})}

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    _stated_looks(notes)
    step(0.75, "Writing the glTF")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_apply=True,
        export_lights=True,
        export_extras=True,
        use_visible=True,
        use_renderable=True,
        export_animations=False,
        export_yup=True,
        export_image_format="WEBP" if webp else "AUTO",
        export_image_webp_fallback=False,
        export_image_quality=quality,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
    )
    _write_occlusion(out_path, occ, webp, quality, light["plain"], light["maps"])
    lights = sum(1 for ob in scene.objects if ob.type == "LIGHT" and ob.visible_get())
    sky = "image" if world and "base64" in world else ("colour" if world else "none")
    notes.insert(0, f"wrote {os.path.basename(out_path)} ({os.path.getsize(out_path) / 1e6:.1f} MB): "
                    f"{lights} lights, world {sky}, view {view['transform']} at {view['exposure']:+.2f}, "
                    f"textures {'WebP q%d' % quality if webp else 'PNG/JPEG'}")
    return notes


# ── The menu entry ──

try:
    from bpy_extras.io_utils import ExportHelper
except ImportError:  # pragma: no cover
    ExportHelper = object


class EXPORT_OT_reze_stage(bpy.types.Operator, ExportHelper):
    """Export the scene as a reze-design stage (.glb). The open file is not changed"""
    bl_idname = "export_scene.reze_stage"
    bl_label = "Export REZE DESIGN Stage"
    bl_options = {"PRESET"}

    filename_ext = ".glb"
    filter_glob: bpy.props.StringProperty(default="*.glb", options={"HIDDEN"})
    webp: bpy.props.BoolProperty(name="WebP textures", default=True,
                                 description="About five times smaller; off keeps PNG/JPEG")
    quality: bpy.props.IntProperty(name="Quality", default=90, min=1, max=100,
                                   description="WebP quality (same resolution either way)")

    def execute(self, context):
        # Everything the export does to the scene happens on a copy, in a
        # background Blender, so the file you have open stays as it is.
        self._tmp_dir = tempfile.mkdtemp(prefix="reze_stage_")
        tmp_blend = os.path.join(self._tmp_dir, "stage.blend")
        bpy.ops.wm.save_as_mainfile(filepath=tmp_blend, copy=True, relative_remap=True, check_existing=False)
        cmd = [bpy.app.binary_path, "-b", tmp_blend, "--python", os.path.abspath(__file__), "--",
               self.filepath, "--quality", str(self.quality)] + ([] if self.webp else ["--png"])
        if bpy.app.background or context.window is None:
            # From a script with no window: a modal has nothing to run in, so wait.
            r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
            return self._finish(r.returncode, r.stdout.splitlines())
        # From the menu: run it beside Blender and show how far it has got.
        import queue
        import threading
        self._lines = []
        self._queue = queue.Queue()
        self._proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                      encoding="utf-8", errors="replace", bufsize=1)

        def read(proc, q):
            for line in proc.stdout:
                q.put(line.rstrip("\n"))

        self._reader = threading.Thread(target=read, args=(self._proc, self._queue), daemon=True)
        self._reader.start()
        wm = context.window_manager
        wm.progress_begin(0, 1)
        self._timer = wm.event_timer_add(0.1, window=context.window)
        wm.modal_handler_add(self)
        self._status(context, "Exporting the stage… (Esc cancels)")
        return {"RUNNING_MODAL"}

    def modal(self, context, event):
        if event.type == "ESC":
            self._proc.terminate()
            self._end(context)
            self.report({"WARNING"}, "Stage export cancelled")
            return {"CANCELLED"}
        if event.type != "TIMER":
            return {"PASS_THROUGH"}
        while not self._queue.empty():
            line = self._queue.get_nowait()
            self._lines.append(line)
            if line.startswith("[reze:step] "):
                fraction, _, text = line[len("[reze:step] "):].partition(" ")
                context.window_manager.progress_update(float(fraction))
                self._status(context, f"Exporting the stage: {text}… (Esc cancels)")
                self.report({"INFO"}, f"Stage export: {text}")
        if self._proc.poll() is None:
            return {"PASS_THROUGH"}
        self._reader.join(timeout=2)
        while not self._queue.empty():
            self._lines.append(self._queue.get_nowait())
        code = self._proc.returncode
        self._end(context)
        return self._finish(code, self._lines)

    @staticmethod
    def _status(context, text):
        if context.workspace:
            context.workspace.status_text_set(text)

    def _end(self, context):
        wm = context.window_manager
        wm.event_timer_remove(self._timer)
        wm.progress_end()
        if context.workspace:
            context.workspace.status_text_set(None)
        self._cleanup()

    def _cleanup(self):
        shutil.rmtree(getattr(self, "_tmp_dir", ""), ignore_errors=True)

    def _finish(self, code, lines):
        self._cleanup()
        notes = [l[len("[reze] "):] for l in lines if l.startswith("[reze] ")]
        if code or not os.path.isfile(self.filepath):
            print("\n".join(lines[-80:]))
            self.report({"ERROR"}, "The stage export failed; see the system console")
            return {"CANCELLED"}
        for l in notes[1:]:
            print("reze stage:", l)
        self.report({"INFO"}, notes[0] if notes else f"wrote {self.filepath}")
        return {"FINISHED"}


def _menu(self, context):
    self.layout.operator(EXPORT_OT_reze_stage.bl_idname, text="REZE DESIGN Stage (.glb)")


def register():
    bpy.utils.register_class(EXPORT_OT_reze_stage)
    bpy.types.TOPBAR_MT_file_export.append(_menu)


def unregister():
    bpy.types.TOPBAR_MT_file_export.remove(_menu)
    bpy.utils.unregister_class(EXPORT_OT_reze_stage)


# ── From a terminal: blender -b Stage.blend --python reze_stage_export.py -- Stage.glb ──

if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if bpy.app.background and args:
        def opt(name, default):
            return type(default)(args[args.index(name) + 1]) if name in args else default
        out = args[0]
        for line in export_stage(out, webp="--png" not in args, quality=opt("--quality", 90), bake_light="--bake-light" in args):
            print("[reze]", line, flush=True)
    else:
        register()  # run from the Text Editor: adds the menu entry for this session
