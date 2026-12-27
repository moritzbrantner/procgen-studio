"""Compose editable dressed characters from the checked Blender collections and release descriptors."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
import tempfile

import bpy
sys.path.insert(0, str(Path(__file__).parent))
import resident_expression
from resident_motion import DEFAULT, annotate, select_motion, transition
from mathutils import Matrix, Quaternion, Vector

library, folder, presets, output = map(lambda value: Path(value).resolve(), sys.argv[sys.argv.index("--") + 1:])
bundles = {b["release"]: b for b in json.loads((library / "library.json").read_text())["bundles"]}
axis = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def resource(release, path):
    bundle = bundles[release]
    base = library / bundle["sha256"]
    file = (base / path).resolve()
    if base.parent != library or not file.is_relative_to(base) or sha256(file.read_bytes()).hexdigest() != bundle["hashes"][file.relative_to(base).as_posix()]:
        raise ValueError("Invalid resource " + str(path))
    return file


def descriptor(release, key, field, value=None):
    for path in bundles[release]["hashes"]:
        if path.startswith("attachments/") and path.endswith(".json"):
            data = json.loads(resource(release, path).read_text())
            if key in data and (value is None or data.get(field) == value):
                return data
    raise ValueError("Missing descriptor for " + release)


def collection(release, key, variant):
    name = key + " · " + variant
    with bpy.data.libraries.load(str(folder / (release + ".blend"))) as (src, dest):
        if name not in src.collections:
            raise ValueError("Missing collection " + name)
        dest.collections = [name]
    return dest.collections[0]


def transform(frame):
    x, y, z, w = frame.get("rotation", (0, 0, 0, 1))
    return Matrix.LocRotScale(Vector(frame.get("translation", (0, 0, 0))), Quaternion((w, x, y, z)),
                              Vector(frame.get("scale", (1, 1, 1))))


def joint_world(nodes, joint):
    parents = {child: i for i, node in enumerate(nodes) for child in node.get("children", [])}
    i = next(i for i, n in enumerate(nodes) if n.get("name") == joint)
    result = Matrix.Identity(4)
    while i is not None:
        node = nodes[i]
        local = Matrix([node["matrix"][j::4] for j in range(4)]) if "matrix" in node else transform(node)
        result = local @ result
        i = parents.get(i)
    return result


def rig_actions(release, key, rig, names, grip):
    # Clip-only glTFs have no skin. Supply the verified matching joint list to
    # Blender so its importer produces pose curves with its own bone correction.
    catalog = descriptor(release, "clips", "schema", "humanoid-clips-v1")
    nodes, motion, streams, inventory = select_motion(resource, release, key, bundles[release]["hashes"],
                                                       catalog, names, grip)
    records = {c["name"]: c for c in catalog["clips"]}
    bpy.context.scene.render.fps = 30
    bpy.context.scene["motionInventory"] = json.dumps(inventory)
    bpy.context.scene["motionBody"] = release
    bpy.context.scene["motionBundle"] = bundles[release]["sha256"]
    before = set(bpy.data.objects)
    with tempfile.TemporaryDirectory() as work:
        for buf, source in zip(motion["buffers"], streams, strict=True):
            buf["uri"] = os.path.relpath(source, work)
        file = Path(work) / "motion.gltf"
        file.write_text(json.dumps(motion))
        bpy.ops.import_scene.gltf(filepath=str(file), disable_bone_shape=True)
    imported = set(bpy.data.objects) - before
    source, = [o for o in imported if o.type == "ARMATURE"]
    if set(source.data.bones.keys()) != set(rig.data.bones.keys()):
        raise ValueError("Motion joint mismatch")
    for bone in source.data.bones:
        rest = rig.data.bones[bone.name].matrix_local
        if max(abs(x) for row in bone.matrix_local - rest for x in row) > .0001:
            raise ValueError("Different rest pose for " + bone.name)
    for obj in imported:
        bpy.data.objects.remove(obj, do_unlink=True)
    for name in names:
        action = bpy.data.actions[name]
        action.use_fake_user = True
        action.asset_mark()
        action["motionSource"] = json.dumps({k:v for k,v in records[name].items() if k != "secondaryPose"})
        action["motionBody"] = release
    return nodes


def control(host, name, value, low=0., high=1.):
    if type(value) not in (int, float) or not low <= value <= high:
        raise ValueError("Out of range " + name)
    host[name] = float(value)
    host.id_properties_ui(name).update(min=low, max=high, default=float(value))


def drive(target, path, host, name, expression, index=None):
    curve = target.driver_add(path) if index is None else target.driver_add(path, index)
    driver = curve.driver
    var = driver.variables.new()
    var.name = "amount"
    var.type = "SINGLE_PROP"
    var.targets[0].id = host
    var.targets[0].data_path = '["' + name + '"]'
    driver.expression = expression


def morphs(host, appearance, objects, values):
    controls = {**appearance["physique"]["controls"], **appearance["face"]["controls"]}
    keys = {}
    for obj in objects:
        if obj.data.shape_keys:
            for block in obj.data.shape_keys.key_blocks[1:]:
                keys.setdefault(block.name, []).append(block)
    used = set()
    for name, row in controls.items():
        low, high = row["lower"], row["upper"]
        if low not in keys or high not in keys:
            continue
        control(host, name, values.get(name, row["default"]), row["min"], row["max"])
        for key, expression in ((low, "max(0,1-2*amount)"), (high, "max(0,2*amount-1)")):
            for block in keys[key]:
                drive(block, "value", host, name, expression)
        used.add(name)
    for name in sorted(k for k in keys if k.startswith("age.")):
        control(host, name, values.get(name, 0))
        for block in keys[name]:
            drive(block, "value", host, name, "amount")
        used.add(name)
    if values.keys() - used:
        raise ValueError("Missing morph controls " + str(values.keys() - used))


def bind(obj, rig, group):
    source = obj.find_armature()
    if not source or not obj.vertex_groups:
        raise ValueError("Missing skin " + obj.name)
    for bone in source.data.bones:
        target = rig.data.bones.get(bone.name)
        if not target or (target.head_local - bone.head_local).length > .002:
            raise ValueError("Incompatible joint " + bone.name + " on " + obj.name)
    for mod in obj.modifiers:
        if mod.type == "ARMATURE":
            mod.object = rig
    obj.parent = rig
    group.objects.link(obj)
    if obj.find_armature() != rig:
        raise ValueError("Unbound garment " + obj.name)


def contacts(rig, group):
    for name, radius in (("Head", .118), ("spine_03", .165), ("pelvis", .15), ("thigh_l", .085), ("thigh_r", .085)):
        bone = rig.data.bones[name]
        shape = bpy.data.objects.new("Hurt " + name, None)
        shape.empty_display_type = "SPHERE"
        shape.empty_display_size = radius
        shape["role"] = "hurt"
        shape["radius"] = radius
        shape.parent, shape.parent_type, shape.parent_bone = rig, "BONE", name
        shape.location.y = -.5 * bone.length
        shape.hide_render = True
        group.objects.link(shape)


def attach(settings, release, rig, nodes, group):
    item = settings["item"]
    desc = descriptor("humanoid-equipment", "frames", "item", item)
    sockets = descriptor(release, "sockets", None)["sockets"]
    socket = next(s for s in sockets if s["id"] == settings["socket"])
    if not set(desc["roles"]).intersection(socket["accepts"]):
        raise ValueError("Item incompatible with socket")
    grip = next(f for f in desc["frames"] if f["name"] == socket["attachFrame"])
    joint = socket["joint"]
    bone = rig.data.bones[joint]
    world = axis @ joint_world(nodes, joint) @ transform(socket) @ transform(grip).inverted() @ axis.inverted()
    mount = bpy.data.objects.new(socket["id"], None)
    group.objects.link(mount)
    mount.empty_display_size = .035
    mount.parent, mount.parent_type, mount.parent_bone = rig, "BONE", joint
    mount.matrix_basis = Matrix.Translation((0, -bone.length, 0)) @ bone.matrix_local.inverted() @ world
    for obj in collection("humanoid-equipment", item, "default").all_objects:
        if obj.type == "EMPTY":
            continue
        if obj.type != "MESH" or obj.parent:
            raise ValueError("Expected rigid hand item "+obj.name+" "+obj.type+" "+str(obj.parent))
        group.objects.link(obj)
        obj.parent = mount
    if "blade" in settings:
        start, end, radius = settings["blade"]
        if not 0 <= start < end or not 0 < radius < .2:
            raise ValueError("Invalid strike bounds")
        shape = bpy.data.objects.new("Hit " + item, None)
        shape.parent = mount
        shape.empty_display_type = "CUBE"
        shape.empty_display_size = 1
        shape.scale = (radius, radius, (end-start)/2)
        shape.location.z = (start+end)/2
        shape["role"] = "hit"
        shape.hide_render = True
        group.objects.link(shape)


def dye(mat, rgb):
    mat.diffuse_color = (*rgb, 1)
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    colour = shader.inputs["Base Color"]
    link = colour.links[0].from_socket
    tint = tree.nodes.new("ShaderNodeMixRGB")
    tint.label = "Dye"
    tint.blend_type = "MULTIPLY"
    tint.location = shader.location + Vector((-225, 160))
    tint.inputs[0].default_value = 1
    tint.inputs[2].default_value = (*rgb, 1)
    tree.links.new(link, tint.inputs[1])
    tree.links.new(tint.outputs[0], colour)


def assemble(row):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    name, fit = row["name"], row["fit"]
    if fit not in ("male", "female") or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9 _-]*", name):
        raise ValueError("Unexpected fit or name")
    release, key = "humanoid-body-" + fit, "humanoid.body." + fit
    body = collection(release, key, "default")
    appearance = descriptor(release, "ages", None)
    wardrobe = descriptor("humanoid-clothing", "meshes", None)
    palette = {t["id"]: t["rgb"] for t in wardrobe["palette"]}
    rig, = [o for o in body.all_objects if o.type == "ARMATURE"]
    group = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(group)
    host = bpy.data.objects.new(name + " controls", None)
    host.empty_display_size = .18
    group.objects.link(host)
    group.objects.link(rig)
    rig.parent = host
    nodes = rig_actions(release, key, rig, row.get("motions", DEFAULT),
                        row.get("attachment", {}).get("grip"))
    control(host, "Height", row["height"], appearance["heights"]["min"], appearance["heights"]["max"])
    for i in range(3):
        drive(host, "scale", host, "Height", "amount", i)
    control(host, "Garment level", 0, 0, 2)
    hidden, slots, skin = set(), set(), []
    zones = {z["material"]: z["family"] for z in wardrobe["zones"]}
    surfaces = {}
    textures = {}
    for family, tile in (("cloth", "wool"), ("leather", "leather"), ("metal", "iron")):
        swatches = collection("humanoid-clothing", "humanoid-clothing.textures." + family, "default")
        textures[family] = next(o.data.materials[0] for o in swatches.all_objects if o.name == tile)

    def painted(zone, tint):
        if (zone, tint) not in surfaces:
            mat = textures[zones[zone]].copy()
            mat.name = zone + " · " + tint
            dye(mat, palette[tint])
            surfaces[zone, tint] = mat
        return surfaces[zone, tint]

    for garment, tint in row["garments"].items():
        mesh = next(m for m in wardrobe["meshes"] if m["id"] == garment)
        if mesh["slot"] in slots or ("hair" in row and "hair" in mesh["forcesOff"]):
            raise ValueError("Conflicting wardrobe choices " + garment)
        slots.add(mesh["slot"])
        variant = next(v for v in mesh["variants"] if v["figure"] == key)
        hidden.update(variant["hides"])
        sources = {}
        for level in range(3):
            detail = level + row.get("firstLevel", {}).get(garment, 0)
            source = fit if not detail else next(l["variant"] for l in variant["lods"] if l["level"] == "lod"+str(detail))
            if source not in sources:
                sources[source] = collection("humanoid-clothing", mesh["entry"], source)
            pieces = sources[source]
            matched = []
            for obj in pieces.all_objects:
                if obj.type != "MESH" or (detail and not re.search(r"\.lod"+str(detail)+r"(\.\d+)?$", obj.name)):
                    continue
                bind(obj, rig, group)
                obj["garmentLevel"] = level
                for field in ("hide_render", "hide_viewport"):
                    drive(obj, field, host, "Garment level", "round(amount)!="+str(level))
                for index, mat in enumerate(obj.data.materials):
                    zone = mat.name.split(".")[0]
                    colour = {"cloth": tint, "trim": "linen", "lining": "ash", "patch": "tan", "sole": "black", "leather": "saddle", "metal": "iron"}[zone]
                    obj.data.materials[index] = painted(zone, colour)
                matched.append(obj)
            if not matched:
                raise ValueError("Missing garment level " + garment)
            skin.extend(matched)
    if not {"body.torso", "body.hips", "body.thighs"} <= hidden:
        raise ValueError("Incomplete outfit")
    for obj in body.all_objects:
        if obj.type == "MESH" and obj.name not in hidden:
            group.objects.link(obj)
            if obj.name == "Eyebrows" and row.get("correctives"):
                # The brow and lash texture is an untinted mask.
                for mat in obj.data.materials:
                    dye(mat, palette[row.get("hairTint", "walnut")])
            skin.append(obj)
    if row.get("hair"):
        for obj in collection("textured-hair-kit", "hair." + row["hair"], fit).all_objects:
            if obj.type == "MESH":
                bind(obj, rig, group)
                for mat in obj.data.materials:
                    dye(mat, palette[row.get("hairTint", "walnut")])
                skin.append(obj)
    morphs(host, appearance, skin, row["controls"])
    resident_expression.author(bpy.context.scene, skin, row.get("correctives", []))
    contacts(rig, group)
    if row.get("attachment"):
        attach(row["attachment"], release, rig, nodes, group)
    selection = list(row.get("motions", DEFAULT))
    for spec in row.get("transitions", []):
        selection.append(transition(bpy.context.scene, rig, spec).name)
    for name, roots in row.get("overlays", {}).items():
        if name not in selection or not roots:
            raise ValueError("Missing overlay action or joints " + name)
        mask = rig.data.collections.new("Overlay " + name)
        for root in roots:
            bone = rig.data.bones[root]
            for member in [bone, *bone.children_recursive]:
                mask.assign(member)
        bpy.data.actions[name]["motionMask"] = mask.name
    for name, binding in row.get("bindings", {}).items():
        if name not in selection:
            raise ValueError("Missing contact action " + name)
        action = bpy.data.actions[name]
        action["motionBinding"] = json.dumps(binding)
        action["reachMeters"] = binding["reach"]
    bpy.context.scene["motionSelection"] = json.dumps(selection)
    bpy.context.scene["motionAttachment"] = json.dumps(row.get("attachment"))
    for name in row.get("motions", DEFAULT):
        if name.startswith(("Walk_", "Jog_", "Run_")) and name.endswith("_Loop"):
            gait = bpy.data.actions[name]
            annotate(bpy.context.scene, rig, gait, json.loads(gait["motionSource"]))
    rig.animation_data_create().action = bpy.data.actions[row["clip"]]
    rig.animation_data.action_slot = rig.animation_data.action.slots[0]
    bpy.context.scene.frame_start = 0
    bpy.context.scene.frame_end = int(rig.animation_data.action.frame_range[1])
    bpy.context.scene.frame_set(0)
    host.select_set(True)
    bpy.context.view_layer.objects.active = host
    group.asset_mark()
    group.asset_data.description = "Fitted wardrobe and rig. Select the controls object to edit face, proportions and garment detail."
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.shading.color_type = "MATERIAL"
                view.overlay.show_overlays = False
                view.region_3d.view_distance = 3.4
                view.region_3d.view_location = (0, 0, .92)
    return group


def verify_character(row):
    scene = bpy.context.scene
    rig, = [o for o in scene.objects if o.type == "ARMATURE"]
    host = rig.parent
    if bpy.data.libraries or not rig.animation_data.action_slot:
        raise ValueError("Nonportable character or inactive action")
    if len(rig.data.bones) != 65:
        raise ValueError("Expected the common 65-joint rig")
    contacts = [o for o in scene.objects if o.get("role")]
    if sum(o["role"] == "hurt" for o in contacts) != 5:
        raise ValueError("Missing hurt volumes")
    attachment = row.get("attachment", {})
    if sum(o["role"] == "hit" for o in contacts) != int("blade" in attachment):
        raise ValueError("Incorrect strike count")
    for o in contacts:
        if not o.hide_render or (o["role"] == "hurt" and o.parent_bone not in rig.pose.bones):
            raise ValueError("Invalid contact " + o.name)
    if attachment:
        mount = scene.objects[attachment["socket"]]
        if not any(o.type == "MESH" for o in mount.children):
            raise ValueError("Empty equipment mount")
        if "blade" in attachment:
            item, = [o for o in mount.children if o.type == "MESH"]
            extent = max((item.matrix_local @ v.co).z for v in item.data.vertices)
            if abs(extent - attachment["blade"][1]) > .01:
                raise ValueError("Strike misses blade tip")
    counts = []
    for level in range(3):
        host["Garment level"] = float(level)
        host.update_tag()
        bpy.context.view_layer.update()
        visible = [o for o in scene.objects if o.type == "MESH" and not o.hide_render]
        clothes = [o for o in visible if "garmentLevel" in o]
        if not clothes or any(o["garmentLevel"] != level or o.find_armature() != rig for o in clothes):
            raise ValueError("Broken wardrobe switch")
        triangles = sum(len(p.vertices)-2 for o in visible for p in o.data.polygons)
        counts.append(triangles)
        for clip in json.loads(scene["motionSelection"]):
            action = bpy.data.actions[clip]
            rig.animation_data.action = action
            rig.animation_data.action_slot = action.slots[0]
            samples, transforms = [], []
            for frame in (0, max(1, int(action.frame_range[1] / 4))):
                scene.frame_set(frame)
                deps = bpy.context.evaluated_depsgraph_get()
                samples.append([o.matrix_world @ v.co for o in clothes for v in o.evaluated_get(deps).data.vertices])
                if any(not all(-4 < x < 4 for x in v) for v in samples[-1]):
                    raise ValueError("Garment deformation escaped the character")
                if attachment:
                    joint = rig.matrix_world @ rig.pose.bones[mount.parent_bone].matrix
                    transforms.append(joint.inverted() @ mount.matrix_world)
            if not any((a-b).length > .0001 for a,b in zip(*samples)):
                raise ValueError("Static garment during " + clip)
            if attachment and max(abs(x) for r in transforms[0]-transforms[1] for x in r) > .0001:
                raise ValueError("Equipment slipped during " + clip)
    if not row["budget"] >= counts[0] > counts[1] > counts[2]:
        raise ValueError("Cost or level regression " + str(counts))
    for value, key in ((.8, "frame.broad"), (.15, "frame.narrow")):
        host["frame"] = value
        host.update_tag()
        bpy.context.view_layer.update()
        keys = [o.data.shape_keys.key_blocks[key] for o in scene.objects if o.type == "MESH"
                and o.data.shape_keys and key in o.data.shape_keys.key_blocks]
        if not keys or any(abs(k.value - abs(value*2-1)) > .0001 for k in keys):
            raise ValueError("Unlinked shape key " + key)
    print("Verified", row["name"], counts, "triangles and", len(contacts), "authored contacts")


output.mkdir(parents=True, exist_ok=True)
for row in json.loads(presets.read_text()):
    group = assemble(row)
    file = output / (row["name"] + ".blend")
    if file.exists():
        raise ValueError("Destination exists " + str(file))
    bpy.ops.file.pack_all()
    with tempfile.TemporaryDirectory(dir=output) as stage:
        fresh = Path(stage) / file.name
        bpy.ops.wm.save_as_mainfile(filepath=str(fresh), compress=True)
        bpy.ops.wm.open_mainfile(filepath=str(fresh), load_ui=False, use_scripts=False)
        verify_character(row)
        fresh.rename(file)
    print("Saved", file)
