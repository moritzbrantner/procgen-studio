"""Portable bounded plant studies. Keep the streamed ecology in Worldgen."""
import json
import math
from pathlib import Path
import re
import sys
import tempfile

import bpy

producer, placement, folder, spec, out = map(lambda value: Path(value).resolve(), sys.argv[sys.argv.index("--") + 1:])
sys.path.insert(0, str(producer / "adapters/blender/geometry_nodes"))
import core
sys.path.insert(0, str(producer / "adapters/blender"))
from seeded import seeded_unit


def arrange(tree):
    depths = {}
    parents = {n: [] for n in tree.nodes}
    for wire in tree.links:
        parents[wire.to_node].append(wire.from_node)

    def column(n):
        if n not in depths:
            depths[n] = 1 + max((column(p) for p in parents[n]), default=-1)
        return depths[n]

    rows = {}
    for n in tree.nodes:
        x = column(n)
        n.location = (x*255, rows.get(x, 0))
        rows[x] = n.location.y - 115 - 31*(len(n.inputs)+len(n.outputs))


def group(name, description, fields):
    tree = core.tree(name, description)
    core.socket(tree, "Geometry", "OUTPUT", "NodeSocketGeometry", description)
    core.socket(tree, "Geometry", "INPUT", "NodeSocketGeometry", description)
    for field, (default, low, high) in fields.items():
        core.socket(tree, field, "INPUT", "NodeSocketFloat", field, default, low, high)
    b = core.Builder(tree)
    src = b.add("NodeGroupInput").outputs
    args = {k: core.F(b, src[k]) for k in fields}
    return b, src["Geometry"], args


def finish(b, geo):
    b.feed(b.add("NodeGroupOutput").inputs["Geometry"], geo)
    arrange(b.t)
    return b.t


habitat = {"Water level": (0, -100, 100), "Max altitude": (1, -100, 100), "Wetness": (.25, 0, 1),
           "Sun": (.1, 0, 1), "Max slope": (30, 0, 90), "Bank reach": (2, 0, 100)}
growth = {"Maturity": (1, 0, 1), "Autumn": (0, 0, 1), "Damage": (0, 0, 1), "Wind": (.3, 0, 1),
          "Root depth": (.05, 0, 1)}


def site():
    b, mesh, control = group("Shoreline habitat", "Keep suitable terrain faces before scattering.", habitat)
    z = b.split(b.position())[2]
    up = b.split(b.normal())[2]
    eligible = b.gt(z, control["Water level"]) * b.gt(control["Max altitude"], z)
    eligible *= b.gt(up, b.cos(control["Max slope"] * (math.pi/180)))
    eligible *= b.gt(b.attribute("moisture"), control["Wetness"]) * b.gt(b.attribute("sunlight"), control["Sun"])
    eligible *= b.gt(control["Bank reach"], b.attribute("water_distance"))
    keep = b.add("GeometryNodeSeparateGeometry", domain="FACE")
    b.feed(keep.inputs["Geometry"], mesh)
    b.feed(keep.inputs["Selection"], eligible)
    return finish(b, keep.outputs["Selection"])


def grow():
    fields = {k:growth[k] for k in ("Maturity", "Root depth")}
    b, mesh, control = group("Age and root flare", "Scale crowns and stems and embed roots in the ground.", fields)
    x, y, z = b.split(b.position())
    age = control["Maturity"]
    flare = (1-b.smoothstep(0, .24, z))*.18*age
    width = (.34 + .66*age) * (1+flare)
    height = z*(.28+.72*age) - control["Root depth"]
    return finish(b, b.set_position(mesh, b.xyz(x*width, y*width, height)))


def damage():
    fields = {k:growth[k] for k in ("Damage", "Autumn")}
    b, mesh, control = group("Season and storm damage", "Shed entire leaf cards while leaving the trunk intact.", fields)
    loss = b.clamp01(control["Damage"] + b.smoothstep(.72, 1, control["Autumn"])*.8)
    remove = b.add("GeometryNodeDeleteGeometry", domain="FACE", mode="ALL")
    b.feed(remove.inputs["Geometry"], mesh)
    b.feed(remove.inputs["Selection"], b.gt(loss, b.attribute("shed_order")))
    return finish(b, remove.outputs["Geometry"])


def breeze():
    b, mesh, control = group("Gust and leaf flutter", "Use the authored branch weights or blade height.", {"Wind":growth["Wind"]})
    time = core.F(b, b.add("GeometryNodeInputSceneTime").outputs["Seconds"])
    phase = b.attribute("gust_phase") * (2*math.pi)
    gust = b.sin(time*1.73+phase) + .32*b.sin(time*3.71+phase)
    flutter = b.sin(time*8.3+phase) * b.attribute("flutter")
    displacement = (b.attribute("bend")*.19*gust+.025*flutter)*control["Wind"]
    return finish(b, b.set_position(mesh, b.position()+b.xyz(displacement, displacement*.31, 0)))


def link_control(socket, host, key):
    driver = socket.driver_add("default_value").driver
    var = driver.variables.new()
    var.type = "SINGLE_PROP"
    var.targets[0].id = host
    var.targets[0].data_path = '["' + key + '"]'
    driver.type = "AVERAGE"


def prototype(host):
    b, current, _ = group("Plant development", "Edit the linked growth controls on the patch.", {})
    for stage in (grow(), damage(), breeze()):
        node = b.add("GeometryNodeGroup")
        node.node_tree = stage
        b.feed(node.inputs["Geometry"], current)
        for socket in list(node.inputs)[1:]:
            link_control(socket, host, socket.name)
        current = node.outputs[0]
    return finish(b, current)


def tint(material, host):
    tree = material.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    colour = shader.inputs["Base Color"]
    mix = tree.nodes.new("ShaderNodeMixRGB")
    mix.label = "Autumn pigment"
    mix.blend_type = "MULTIPLY"
    mix.inputs[2].default_value = (1.75, .48, .16, 1)
    mix.location = (shader.location.x-240, shader.location.y+180)
    link_control(mix.inputs[0], host, "Autumn")
    if colour.links:
        tree.links.new(colour.links[0].from_socket, mix.inputs[1])
    else:
        mix.inputs[1].default_value = colour.default_value
    tree.links.new(mix.outputs[0], colour)


def plant(obj, tree, seed, billboard):
    mesh = obj.data
    wind = mesh.attributes.get("_WIND")
    height = max(v.co.z for v in mesh.vertices)
    weights = []
    for v in mesh.vertices:
        z = max(0, v.co.z/height)
        if wind and not billboard:
            branch, leaf, phase, _ = wind.data[v.index].color_srgb
            weights.append((branch, leaf, phase))
        else:
            weights.append((z*z, .25*z, (seed*.127)%1))
    for index, name in enumerate(("bend","flutter","gust_phase")):
        field = mesh.attributes.new(name, "FLOAT", "POINT")
        field.data.foreach_set("value", [w[index] for w in weights])
    # Adjacent triangles of a card share the same shed threshold. Never remove bark.
    order = []
    for face in mesh.polygons:
        leaf = not wind or any(weights[i][1] > .5 for i in face.vertices)
        key = round(sum(weights[i][2] for i in face.vertices)/len(face.vertices)*255) if wind else face.index//2
        order.append(seeded_unit(seed, 0, key) if leaf and not billboard else 2.)
    mesh.attributes.new("shed_order", "FLOAT", "FACE").data.foreach_set("value", order)
    obj.modifiers.new(tree.name, "NODES").node_group = tree


def layer_tree():
    b, surface, controls = group("Plant a bank", "Filter a bank, then pick and place whole plants.", habitat)
    for name in ("Plants", "Distant", "Cards"):
        core.socket(b.t, name, "INPUT", "NodeSocketCollection", "Species variants at a common detail.")
    for name in ("Reduced", "Impostors"):
        core.socket(b.t, name, "INPUT", "NodeSocketBool", "Preview this detail.", False)
    core.socket(b.t, "Density", "INPUT", "NodeSocketFloat", "Plants per square metre.", 1, 0, 100)
    core.socket(b.t, "Seed", "INPUT", "NodeSocketInt", "Placement seed.", 71, 0, 2147483647)
    src = next(n.outputs for n in b.t.nodes if n.type == "GROUP_INPUT")
    filtered = b.add("GeometryNodeGroup")
    filtered.node_tree = site()
    b.feed(filtered.inputs["Geometry"], surface)
    for name, value in controls.items():
        b.feed(filtered.inputs[name], value)
    distant = b.add("GeometryNodeSwitch", input_type="COLLECTION")
    for key, name in (("Switch","Impostors"),("False","Distant"),("True","Cards")):
        b.feed(distant.inputs[key], src[name])
    scatter = b.add("GeometryNodeGroup")
    scatter.node_tree = bpy.data.node_groups["Place a collection"]
    for name, value in {"Asset":src["Plants"], "Distant":distant.outputs[0], "Use Distant":b.max(src["Reduced"], src["Impostors"]),
                        "Surface":filtered.outputs[0], "Scatter":True, "Density":src["Density"], "Seed":src["Seed"],
                        "Variation Seed":src["Seed"], "Mix Children":True, "Size Spread":.19, "Yaw Spread":math.pi}.items():
        b.feed(scatter.inputs[name], value)
    result = finish(b, scatter.outputs["Instances"])
    result.asset_mark()
    return result


def substrate(name, low, high, roughness, frequency, relief):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*low, 1)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = roughness
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = frequency
    noise.inputs["Detail"].default_value = 5
    noise.location = (-990, 180)
    blend = tree.nodes.new("ShaderNodeMixRGB")
    blend.inputs[1].default_value = (*low, 1)
    blend.inputs[2].default_value = (*high, 1)
    blend.location = (-560, 240)
    bump = tree.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = relief
    bump.inputs["Distance"].default_value = .035
    bump.location = (-540, -180)
    tree.links.new(noise.outputs["Fac"], blend.inputs[0])
    tree.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    tree.links.new(blend.outputs[0], bsdf.inputs["Base Color"])
    tree.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return material


def bank(row):
    size = row["size"]
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=48, y_subdivisions=48, size=size)
    patch = bpy.context.object
    patch.name = row["name"] + " habitat"
    fields = {k: [] for k in ("sunlight", "moisture", "water_distance")}
    for v in patch.data.vertices:
        x, y = v.co.x/size, v.co.y/size
        shore = y+.23+.047*math.sin(9*x)
        v.co.z = size*(.125*shore+.008*math.sin(18*x+1)*math.sin(19*y))
        fields["water_distance"].append(max(0, shore*size))
        fields["sunlight"].append(.6+.31*math.sin(8*x+1.4)*math.cos(5*y))
        fields["moisture"].append(max(.05, min(1., .98-1.6*shore+.14*math.cos(12*x))))
    for field, values in fields.items():
        patch.data.attributes.new(field, "FLOAT", "POINT").data.foreach_set("value", values)
    patch.data.update()
    ground = patch.copy()
    ground.name = "Bank surface"
    bpy.context.scene.collection.objects.link(ground)
    soil = substrate("Wet earth", (.028,.021,.015), (.24,.19,.075), .89, 15, .55)
    ground.data.materials.append(soil)
    bpy.ops.mesh.primitive_plane_add(size=size,location=(0,0,row["habitat"]["Water level"]))
    water = bpy.context.object
    water.name = "Water line"
    mat = substrate("Channel", (.012,.057,.058), (.069,.14,.15), .22, 38, .14)
    water.data.materials.append(mat)
    return patch


def build(row):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with bpy.data.libraries.load(str(placement)) as (_, data):
        data.node_groups = ["Place a collection"]
    host = bank(row)
    control = bpy.data.objects.new(row["name"] + " growth", None)
    bpy.context.scene.collection.objects.link(control)
    for name, (initial, lo, hi) in growth.items():
        value = row["growth"].get(name, initial)
        if not lo <= value <= hi:
            raise ValueError("Invalid plant control " + name)
        control[name] = float(value)
        control.id_properties_ui(name).update(min=lo, max=hi, default=float(value))
    stages = prototype(control)
    seen = set()

    def palette(variant):
        result = bpy.data.collections.new(row["name"] + " " + variant)
        names = [name + " · " + variant for name in row["models"]]
        with bpy.data.libraries.load(str(folder / (row["release"]+".blend"))) as (src, dest):
            if not set(names) <= set(src.collections):
                raise ValueError("Missing models for " + row["name"])
            dest.collections = names
        for index, item in enumerate(dest.collections):
            result.children.link(item)
            for obj in item.all_objects:
                if obj.type != "MESH":
                    raise ValueError("Only static plants are supported")
                plant(obj, stages, row["seed"]+index, variant == row.get("impostor"))
                for mat in obj.data.materials:
                    if mat not in seen and "Bark" not in mat.name:
                        seen.add(mat)
                        tint(mat, control)
        return result

    layer = layer_tree()
    mod = host.modifiers.new(layer.name, "NODES")
    mod.node_group = layer
    low = palette(row["low"])
    for key, value in {"Plants":palette("default"), "Distant":low, "Seed":row["seed"], "Density":row["density"],
                       "Cards":palette(row["impostor"]) if "impostor" in row else low, **row["habitat"]}.items():
        socket = layer.interface.items_tree[key]
        getattr(mod.properties.inputs, socket.identifier).value = value
    host.update_tag()
    bpy.context.view_layer.objects.active = host
    host.select_set(True)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.shading.color_type = "MATERIAL"
                view.overlay.show_overlays = False
                view.region_3d.view_distance = row["size"]*1.6
    bpy.ops.file.pack_all()


def verify(row):
    host = bpy.data.objects[row["name"]+" habitat"]
    control = bpy.data.objects[row["name"]+" growth"]
    mod = host.modifiers[0]

    def assign(key, value):
        socket = mod.node_group.interface.items_tree[key]
        getattr(mod.properties.inputs, socket.identifier).value = value
        host.update_tag()

    def snapshot(frame=1):
        bpy.context.scene.frame_set(frame)
        points = []
        tris = 0
        signature = 0.
        for item in bpy.context.evaluated_depsgraph_get().object_instances:
            if item.is_instance and item.object.type == "MESH":
                points.append(tuple(round(v,5) for v in item.matrix_world.translation))
                mesh = item.object.data
                tris += len(mesh.loop_triangles)
                signature += sum(v.co.x + v.co.z for v in mesh.vertices)
        return sorted(points), tris, round(signature,4)

    baseline = snapshot()
    for image in bpy.data.images:
        if image.source == "FILE" and not image.packed_file:
            raise ValueError("Unpacked habitat image " + image.name)
    if bpy.data.libraries or not baseline[0] or not baseline[1]:
        raise ValueError("Empty or linked habitat")
    if snapshot(19)[2] == baseline[2]:
        raise ValueError("Wind is static")
    for mode in ("Reduced", "Impostors"):
        assign(mode, True)
        low = snapshot()
        if snapshot(19)[2] == low[2]:
            raise ValueError("Wind is static at " + mode)
        if low[0] != baseline[0] or not 0 < low[1] < baseline[1]:
            raise ValueError("Plant detail changed layout or did not reduce geometry")
        assign(mode, False)
    for name, value in (("Max altitude", -20.), ("Bank reach", 0.), ("Sun", 1.), ("Wetness", 1.), ("Max slope", 0.)):
        assign(name,value)
        if snapshot()[0]:
            raise ValueError("Filter ignored " + name)
        assign(name, row["habitat"][name])
    for name, value, index in (("Maturity",.25,2),("Root depth",.3,2),("Damage",.75,1),("Autumn",1.,1)):
        control[name] = value
        control.update_tag()
        if snapshot()[index] == baseline[index]:
            raise ValueError("Inactive control " + name)
        control[name] = row["growth"][name]
        control.update_tag()
    assign("Seed", row["seed"]+1)
    if snapshot()[0] == baseline[0]:
        raise ValueError("Seed ignored")
    assign("Seed", row["seed"])
    if snapshot() != baseline:
        raise ValueError("Habitat replay mismatch")
    print("Verified",row["name"],len(baseline[0]),"plants",baseline[1],"triangles, distant",low[1])


out.mkdir(parents=True, exist_ok=True)
for row in json.loads(spec.read_text()):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9 _-]*", row["name"]) or not re.fullmatch(r"[a-z0-9_-]+", row["release"]):
        raise ValueError("Invalid habitat name")
    path = out / (row["name"]+".blend")
    if path.exists():
        raise ValueError("Destination exists")
    with tempfile.TemporaryDirectory(dir=out) as stage:
        fresh = Path(stage) / path.name
        build(row)
        bpy.ops.wm.save_as_mainfile(filepath=str(fresh), compress=True)
        bpy.ops.wm.open_mainfile(filepath=str(fresh), load_ui=False, use_scripts=False)
        verify(row)
        fresh.rename(path)
