"""Read live Studio group sockets or exchange evaluated scene meshes with a local Blender."""
import json
from pathlib import Path
import sys
import bpy

mode, folder = sys.argv[sys.argv.index("--")+1:]
root = Path(folder)


def key(socket):
    return socket.name.lower().replace(" ", "_")


def value(socket):
    raw = socket.default_value
    return raw if isinstance(raw, (int, float, str)) else list(raw)


def assembly(tree):
    nodes, connections = [], []
    for node in tree.nodes:
        if node.type in ('GROUP_OUTPUT','FRAME'):
            continue
        if node.type != 'GROUP' or not node.get('studio_id') or node.mute:
            raise ValueError(f"{tree.name}: unsupported or untagged node {node.name}")
        settings = {key(s): value(s) for s in node.inputs if s.type != 'GEOMETRY'}
        nodes.append(dict(id=node['studio_id'], group=node.node_tree['studio_group'], label=node.label,
                          x=node.location_absolute.x, y=-node.location_absolute.y, settings=settings))
    output = next((node for node in tree.nodes if node.type == 'GROUP_OUTPUT' and node.is_active_output), None)
    if output is None or any(not socket.is_linked for socket in output.inputs if socket.type == 'GEOMETRY'):
        raise ValueError(f"{tree.name}: reconnect the Studio output roles before import")
    for link in tree.links:
        source = link.from_node['studio_id']
        if not link.is_valid or link.is_muted:
            raise ValueError("Invalid or muted link")
        if link.to_node.type == 'GROUP_OUTPUT':
            if source != key(link.to_socket):
                raise ValueError("Keep the Studio output roles connected to their namesakes")
            continue
        connections.append([source+'.'+key(link.from_socket), link.to_node['studio_id']+'.'+key(link.to_socket)])
    return dict(id=tree['studio_id'], name=tree['studio_name'], nodes=nodes, connections=connections)


def read_scene():
    bpy.ops.wm.open_mainfile(filepath=str(root/'input.blend'), load_ui=False, use_scripts=False)
    graphs = [assembly(tree) for tree in bpy.data.node_groups if tree.get('studio_id')]
    if not graphs:
        deps = bpy.context.evaluated_depsgraph_get()
        meshes = []
        for obj in bpy.context.visible_objects:
            if obj.type != 'MESH' or obj.hide_render:
                continue
            evaluated = obj.evaluated_get(deps)
            mesh = bpy.data.meshes.new_from_object(evaluated)
            if mesh.polygons:
                mesh.materials.clear()
                meshes.append((mesh, evaluated.matrix_world.copy()))
        if not meshes:
            raise ValueError("No visible mesh faces or Studio assemblies")
        scene = bpy.data.scenes.new("Imported geometry")
        bpy.context.window.scene = scene
        for mesh, matrix in meshes:
            obj = bpy.data.objects.new('Part', mesh)
            scene.collection.objects.link(obj)
            obj.matrix_world = matrix
        bpy.ops.export_scene.gltf(filepath=str(root/'mesh.glb'), use_active_scene=True, export_materials='NONE',
                                  export_animations=False, export_skins=False, export_morph=False)
    (root/'graphs.json').write_text(json.dumps(graphs))


def pack():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for item in json.loads((root/'outputs.json').read_text()):
        bpy.ops.import_scene.gltf(filepath=item['path'])
        for obj in bpy.context.selected_objects:
            obj.name = item['name']
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(root/'result.blend'), compress=True)


if mode == 'read':
    read_scene()
else:
    pack()
