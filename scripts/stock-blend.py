"""Open the same stock assemblies as live modifier graphs, using the producer's trees and finished materials."""
from hashlib import sha256
import json
from pathlib import Path
import sys

import bpy

producer, models, target, *sources = map(lambda value: Path(value).resolve(), sys.argv[sys.argv.index("--") + 1:])
sys.path.insert(0, str(producer / "adapters/blender/geometry_nodes"))
import core
import stock
import radial
import techniques

bpy.ops.wm.read_factory_settings(use_empty=True)
groups = stock.build(core) | radial.build(core) | techniques.build(core)
library = {name.lower().replace(" ", "-"): tree for name, tree in groups.items()}
roles = ("display", "collision", "hit", "hurt")
graphs = sources[0] if sources else Path(__file__).resolve().parents[1] / "projects/geometry/game-parts"


def assembly(file, materials):
    graph = json.loads(file.read_text())
    tree = core.tree(graph.get("documentName") or "Model", "Edit a part here to change every connected output.")
    tree["studio_id"] = graph.get("documentId") or "model"
    tree["studio_name"] = graph.get("documentName") or "Model"
    nodes = {}
    local = {}
    for part in graph["document"]["nodes"]:
        node = core.node(tree, "GeometryNodeGroup", (part["x"], -part["y"]), part["label"])
        kind = part["kind"].removeprefix("geometry-nodes.group.")
        if kind not in local:
            source = library[kind]
            canonical = next(key for key, group in groups.items() if group == source)
            surface = source
            if any(n.bl_idname == "GeometryNodeSetMaterial" for n in source.nodes):
                identity = (kind, tuple(sorted((name, mat.name) for name, mat in materials.items())))
                if identity not in painted:
                    surface = source.copy()
                    surface.name = canonical + " · " + tree.name
                    for paint in surface.nodes:
                        if paint.bl_idname == "GeometryNodeSetMaterial":
                            socket = paint.inputs["Material"]
                            socket.default_value = materials.get(socket.default_value.name, socket.default_value)
                    painted[identity] = surface
                surface = painted[identity]
            surface["studio_group"] = canonical
            local[kind] = surface
        node.node_tree = local[kind]
        node["studio_id"] = part["id"]
        node.width = 230
        nodes[part["id"]] = node
        for key, value in part["data"].items():
            if key != "$library":
                node.inputs[key.title()].default_value = value
    for edge in graph["document"]["edges"]:
        output = nodes[edge["sourceNodeId"]].outputs[edge["sourcePortId"].title()]
        socket = nodes[edge["targetNodeId"]].inputs[edge["targetPortId"].replace("_", " ").title()]
        core.link(tree, output, socket)
    # Show each assembly as a frame. Shared branches stay in the first frame that owns them.
    framed = set()
    def frame_branch(node, parent=None):
        if node.name in framed:
            return
        framed.add(node.name)
        if node.node_tree.get("studio_group") == "Fit Parts":
            frame = tree.nodes.new("NodeFrame")
            frame.label = node.label
            frame.label_size = 24
            frame.parent = parent
            parent = frame
        node.parent = parent
        for socket in node.inputs:
            for link in socket.links:
                frame_branch(link.from_node, parent)
    for role in roles:
        if role in nodes:
            frame_branch(nodes[role])
    result = core.node(tree, "NodeGroupOutput", (max(n.location.x for n in nodes.values()) + 390, -180))
    for role in roles:
        if role in nodes:
            core.socket(tree, role, "OUTPUT", "NodeSocketGeometry", role.title() + " mesh")
            core.link(tree, nodes[role].outputs["Mesh"], result.inputs[role])
    return tree


def attach(collection, tree, entry, offset):
    role = entry["role"]
    name = tree.name + " · " + role
    obj = bpy.data.objects.new(name, bpy.data.meshes.new(name))
    collection.objects.link(obj)
    obj.location = offset
    modifier = obj.modifiers.new("Parts", "NODES")
    if role == "display":
        modifier.node_group = tree
    else:
        wrapper = core.tree(name, "A linked output of the display assembly.")
        core.socket(wrapper, "Mesh", "OUTPUT", "NodeSocketGeometry", role.title())
        node = core.node(wrapper, "GeometryNodeGroup", (0, 0))
        node.node_tree = tree
        core.link(wrapper, node.outputs[role], core.node(wrapper, "NodeGroupOutput", (320, 0)).inputs["Mesh"])
        modifier.node_group = wrapper
        obj.display_type = "WIRE"
        obj.hide_render = True
        obj.show_in_front = True
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.data
    if len(mesh.loop_triangles) != entry["triangles"]:
        raise ValueError(f"{name}: {len(mesh.loop_triangles)} triangles, expected {entry['triangles']}")
    for key, bound in (("min", min), ("max", max)):
        for axis, expected in enumerate(entry[key]):
            actual = bound((v.co.x, v.co.z, -v.co.y)[axis] for v in mesh.vertices)
            if abs(expected - actual) > .0001:
                raise ValueError(f"{name}: {key} axis {axis} is {actual}, expected {expected}")
    if role != "display":
        obj.hide_viewport = True
    return obj


# Reuse the embedded PNGs in each GLB. The importer's material uses glTF UVs converted back to Blender coordinates.
index = models.parent / "inventory.json"
categories = {entry["id"]: entry["category"] for entry in json.loads(index.read_text())} if sources and index.exists() else {}
# Keep separate paint recipes for the same named finish, while sharing
# byte-identical textures and the material-independent construction groups.
painted = {}
surfaces = {}
offset = 0
files = sorted(graphs.glob("*.workflow.json"))
single = len(files) == 1
for file in files:
    folder = models / file.name.split(".")[0]
    entries = json.loads((folder / "parts.json").read_text())["files"]
    before = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=str(folder / "display.glb"))
    materials = {}
    for material in set(bpy.data.materials) - before:
        name = material.name.split(".")[0]
        images = [node.image for node in material.node_tree.nodes if node.type == "TEX_IMAGE"]
        signature = tuple(sorted(sha256(image.packed_file.data).hexdigest() for image in images))
        original = surfaces.setdefault((name, signature), material)
        if original == material:
            original.name = name + " · " + folder.name
        materials[name] = original
    for obj in list(bpy.context.selected_objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    tree = assembly(file, materials)
    collection = bpy.data.collections.new(tree.name)
    bpy.context.scene.collection.children.link(collection)
    display = entries[0]
    offset -= display["min"][0]
    # Cancel the review arrangement when dragging a collection into another scene.
    collection.instance_offset = (0, 0, 0) if single else (offset, 0, -display["min"][1])
    collection.asset_mark()
    collection.asset_data.description = f"{tree.name} · {display['triangles']} triangles · {folder.name}"
    for tag in [folder.name, *(entry["role"] for entry in entries)]:
        collection.asset_data.tags.new(tag)
    if folder.name in categories:
        collection.asset_data.tags.new(categories[folder.name])
    preview = folder / "preview.png"
    if preview.is_file():
        with bpy.context.temp_override(id=collection):
            bpy.ops.ed.lib_id_load_custom_preview(filepath=str(preview))
    for entry in entries:
        obj = attach(collection, tree, entry, collection.instance_offset)
        if entry["role"] == "display":
            active = obj
    offset += display["max"][0] + 1

centre, distance = (offset / 2, 0, 2.8), offset * .89
if single:
    axes = list(zip(display["min"], display["max"]))
    x, y, z = ((low + high) / 2 for low, high in axes)
    centre = (x, -z, y)
    distance = 2.1 * max(high - low for low, high in axes)
active.select_set(True)
bpy.context.view_layer.objects.active = active
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == "OUTLINER" and area.spaces.active.display_mode == "VIEW_LAYER":
            area.spaces.active.show_restrict_column_viewport = True
        if area.type == "VIEW_3D":
            view = area.spaces.active
            view.region_3d.view_distance = distance
            view.region_3d.view_location = centre
            view.shading.color_type = "MATERIAL"
bpy.data.orphans_purge(do_recursive=True)
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
