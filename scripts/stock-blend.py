"""Open the same stock assemblies as live modifier graphs, using the producer's trees and finished materials."""
import json
from pathlib import Path
import sys

import bpy

producer, models, target = map(lambda value: Path(value).resolve(), sys.argv[sys.argv.index("--") + 1:])
sys.path.insert(0, str(producer / "adapters/blender/geometry_nodes"))
import core
import stock
import radial

bpy.ops.wm.read_factory_settings(use_empty=True)
groups = stock.build(core) | radial.build(core)
library = {name.lower().replace(" ", "-"): tree for name, tree in groups.items()}
roles = ("display", "collision", "hit", "hurt")
graphs = Path(__file__).resolve().parents[1] / "projects/geometry/game-parts"


def assembly(file):
    graph = json.loads(file.read_text())
    tree = core.tree(graph["documentName"], "Edit a part here to change every connected output.")
    nodes = {}
    for part in graph["document"]["nodes"]:
        node = core.node(tree, "GeometryNodeGroup", (part["x"], -part["y"]), part["label"])
        node.node_tree = library[part["kind"].removeprefix("geometry-nodes.group.")]
        node.width = 230
        nodes[part["id"]] = node
        for key, value in part["data"].items():
            if key != "$library":
                node.inputs[key.title()].default_value = value
    for edge in graph["document"]["edges"]:
        output = nodes[edge["sourceNodeId"]].outputs[edge["sourcePortId"].title()]
        socket = nodes[edge["targetNodeId"]].inputs[edge["targetPortId"].replace("_", " ").title()]
        core.link(tree, output, socket)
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
used = set()
offset = 0
for file in sorted(graphs.glob("*.workflow.json")):
    folder = models / file.name.split(".")[0]
    entries = json.loads((folder / "parts.json").read_text())["files"]
    before = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=str(folder / "display.glb"))
    for material in set(bpy.data.materials) - before:
        name = material.name.split(".")[0]
        if name not in used:
            original = bpy.data.materials[name]
            original.user_remap(material)
            bpy.data.materials.remove(original)
            material.name = name
            used.add(name)
    for obj in list(bpy.context.selected_objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    tree = assembly(file)
    collection = bpy.data.collections.new(tree.name)
    bpy.context.scene.collection.children.link(collection)
    display = entries[0]
    offset -= display["min"][0]
    # Cancel the review arrangement when dragging a collection into another scene.
    collection.instance_offset = (offset, 0, -display["min"][1])
    collection.asset_mark()
    collection.asset_data.description = f"{tree.name} · {display['triangles']} triangles · {folder.name}"
    for tag in [folder.name, *(entry["role"] for entry in entries)]:
        collection.asset_data.tags.new(tag)
    preview = folder / "preview.png"
    if preview.is_file():
        with bpy.context.temp_override(id=collection):
            bpy.ops.ed.lib_id_load_custom_preview(filepath=str(preview))
    for entry in entries:
        obj = attach(collection, tree, entry, collection.instance_offset)
        if entry["role"] == "display":
            active = obj
    offset += display["max"][0] + 1

active.select_set(True)
bpy.context.view_layer.objects.active = active
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == "OUTLINER" and area.spaces.active.display_mode == "VIEW_LAYER":
            area.spaces.active.show_restrict_column_viewport = True
        if area.type == "VIEW_3D":
            view = area.spaces.active
            view.region_3d.view_distance = offset * .89
            view.region_3d.view_location = (offset / 2, 0, 2.8)
            view.shading.color_type = "MATERIAL"
bpy.data.orphans_purge(do_recursive=True)
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
