"""Populate the collection modifier with whole models, including rigs, from a preset."""
import json
from pathlib import Path
import sys
import re
import bpy

placement, folder, spec, out = map(Path, sys.argv[sys.argv.index("--") + 1:])
for preset in json.loads(spec.read_text()):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    name = preset["name"]
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9 _-]*", name) or not re.fullmatch(r"[a-z0-9_-]+", preset["release"]):
        raise ValueError("Invalid preset name or release")
    if len(set(preset["models"])) < 2:
        raise ValueError("Expected multiple models")
    if (out / (name + ".blend")).exists():
        raise ValueError("Destination exists for " + name)
    with bpy.data.libraries.load(str(placement)) as (_, data):
        data.node_groups = ["Place a collection"]
    tree = data.node_groups[0]
    bpy.ops.mesh.primitive_plane_add(size=5)
    host = bpy.context.object
    host.name = name
    modifier = host.modifiers.new(name, "NODES")
    modifier.node_group = tree

    def assign(key, value):
        control = tree.interface.items_tree[key]
        getattr(modifier.properties.inputs, control.identifier).value = value
        host.update_tag()

    def palette(variant):
        group = bpy.data.collections.new(name + " " + variant)
        names = [key + " · " + variant for key in preset["models"]]
        with bpy.data.libraries.load(str(folder / (preset["release"] + ".blend"))) as (src, dest):
            if not set(names) <= set(src.collections):
                raise ValueError("Missing models for " + name)
            dest.collections = names
        for collection in dest.collections:
            group.children.link(collection)
        return group

    primary = palette("default")
    for item in primary.children:
        contents = set(item.all_objects)
        if any(bone.custom_shape in contents for obj in contents if obj.type == "ARMATURE"
               for bone in obj.pose.bones):
            raise ValueError("Visible rig helper in " + item.name)
    assign("Asset", primary)
    assign("Distant", palette(preset["low"]) if "low" in preset else primary)
    assign("Mix Children", True)
    for key, value in preset["settings"].items():
        assign(key, value)

    def evaluated():
        bpy.context.view_layer.update()
        return sorted((entry.object.original.name, tuple(round(v,5) for row in entry.matrix_world for v in row))
                      for entry in bpy.context.evaluated_depsgraph_get().object_instances
                      if entry.is_instance and entry.object.type in ("MESH", "ARMATURE"))

    seed = preset["settings"]["Variation Seed"]
    original = evaluated()
    if not original:
        raise ValueError("No instances")
    def check_members(rows):
        counts = dict.fromkeys((obj for obj, _ in rows), 0)
        for obj, _ in rows:
            counts[obj] += 1
        used = 0
        for item in primary.children:
            copies = {counts.get(obj.name, 0) for obj in item.all_objects if obj.type in ("ARMATURE", "MESH")}
            if len(copies) != 1:
                raise ValueError("Split hierarchy " + item.name)
            used += int(copies.pop() > 0)
        if used < 2:
            raise ValueError("Expected multiple models")
    check_members(original)
    assign("Variation Seed", seed + 1)
    if evaluated() == original:
        raise ValueError("Variation has no effect")
    assign("Variation Seed", seed)
    if evaluated() != original:
        raise ValueError("Unstable seed")
    if "low" in preset:
        assign("Use Distant", True)
        if not evaluated() or evaluated() == original:
            raise ValueError("No alternate detail")
        assign("Use Distant", False)
    host.asset_mark()
    host.asset_data.description = "Edit the placement modifier to change whole models, scale, spacing and direction."
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.shading.color_type = "MATERIAL"
                view.region_3d.view_distance = 13
                view.region_3d.view_location = (0 if preset["settings"].get("Scatter") else 4.7, 0, .8)
    path = out / (name + ".blend")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(path), load_ui=False, use_scripts=False)
    if bpy.data.libraries or evaluated() != original:
        raise ValueError("Changed or non-portable placement")
    print("Verified", name, len(original), "mesh and rig instances")
