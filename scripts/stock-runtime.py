"""Export selected levels from resident and shoreline assemblies without changing the source files."""
import hashlib
import json
from pathlib import Path
import struct
import sys
import tempfile
import bpy
sys.path.insert(0, str(Path(__file__).parent))
import resident_expression
from resident_motion import DEFAULT, annotations
from mathutils import Vector


def selection(scene):
    if "motionSelection" not in scene:
        return DEFAULT
    return json.loads(scene["motionSelection"])


def role(scene, doc):
    if "motionSelection" not in scene:
        return None
    rig, = [obj for obj in scene.objects if obj.type == "ARMATURE"]
    fps = scene.render.fps / scene.render.fps_base
    body = scene["motionBody"]
    joints = {doc["nodes"][i]["name"] for i in doc["skins"][0]["joints"]}
    if joints != set(rig.data.bones.keys()):
        raise ValueError("Joint identity changed during export")
    clips = []
    for track in doc["animations"]:
        action = bpy.data.actions[track["name"]]
        desc = json.loads(action["motionSource"])
        duration = max(doc["accessors"][s["input"]]["max"][0] for s in track["samplers"])
        if (action["motionBody"] != body or desc["name"] != track["name"] or
                abs(desc["durationSeconds"]-duration) > .0001 or
                any(doc["nodes"][c["target"]["node"]]["name"] not in joints for c in track["channels"])):
            raise ValueError(f'Incompatible {body} clip {action.name} ({duration}s)')
        clip = {**desc, **annotations(action, fps)}
        if "motionMask" in action:
            mask = rig.data.collections_all[action["motionMask"]]
            allowed = rig.data.bones["spine_01"].children_recursive
            names = sorted(b.name for b in mask.bones)
            if (not names or not set(names) <= {b.name for b in allowed} or
                    desc.get("role") not in {"carry.hang.walk", "sword.ready"}):
                raise ValueError("Unsafe motion mask " + action.name)
            clip["overlay"] = names
        if "motionBinding" in action:
            binding = json.loads(action["motionBinding"])
            binding["reach"] = action["reachMeters"]
            if not 0 < binding["reach"] <= 0.3:
                raise ValueError("Invalid alignment reach")
            if "marker" in binding and not 0 < clip.get("markers", {}).get(binding["marker"], -1) <= duration+.0001:
                raise ValueError("Invalid handoff marker")
            clip["binding"] = binding
        clips.append(clip)
    return {"body":body, "bundle":scene["motionBundle"], "fit":body.rsplit("-",1)[1],
            "height":rig.parent["Height"], "attachment":json.loads(scene["motionAttachment"]),
            "units":"m", "up":"+Y", "facing":"+Z", "clips":clips}


def resident(scene, level):
    rig, = [obj for obj in scene.objects if obj.type == "ARMATURE"]
    host = rig.parent
    host["Garment level"] = float(level)
    host.update_tag()
    scene.frame_set(0)
    # Keep one fitted silhouette and one set of clothes. Drivers and alternative
    # shape keys stay in the source file, out of the game buffers.
    keep = [obj for obj in scene.objects if obj.type != "MESH" or not obj.hide_render]
    for obj in keep:
        if obj.type == "MESH" and obj.data.shape_keys:
            resident_expression.fit(obj, json.loads(scene.get("motionCorrectives", "[]")) if level == 0 else [])
        if obj.get("role"):
            obj["shape"] = "sphere" if obj["role"] == "hurt" else "box"
            obj["units"] = "m"
            if obj["role"] == "hit":
                obj["halfExtents"] = [1.,1.,1.]
            obj.hide_render = False
        obj.select_set(True)
    rig.animation_data.action = None
    for name in selection(scene):
        track = rig.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name,0,bpy.data.actions[name])
    bpy.context.view_layer.objects.active = rig
    return sum(len(o.data.loop_triangles) for o in keep if o.type=="MESH")


def habitat(scene, level, name):
    host = scene.objects[name+" habitat"]
    control = scene.objects[name+" growth"]
    # Preserve unbent positions. The local wind inputs travel as vertex attributes.
    control["Wind"] = 0.
    control.update_tag()
    mod = host.modifiers[0]
    for key, enabled in (("Reduced",level==1),("Impostors",level==2)):
        socket = mod.node_group.interface.items_tree[key]
        getattr(mod.properties.inputs,socket.identifier).value = enabled
    host.update_tag()
    scene.frame_set(0)
    deps = bpy.context.evaluated_depsgraph_get()
    catalog, placements = {}, []
    total = 0
    for item in deps.object_instances:
        if not item.is_instance or item.object.type!="MESH":
            continue
        proto = item.object
        key = proto.original.name
        if key not in catalog:
            mesh = bpy.data.meshes.new_from_object(proto, preserve_all_data_layers=True, depsgraph=deps)
            for attr in ("bend","flutter","gust_phase"):
                mesh.attributes[attr].name = "_"+attr.upper()
            catalog[key] = mesh
        placements.append((key,item.matrix_world.copy()))
        total += len(catalog[key].loop_triangles)
    if not placements:
        raise ValueError("No plant instances")
    for key, matrix in placements:
        obj = bpy.data.objects.new(key,catalog[key])
        scene.collection.objects.link(obj)
        obj.matrix_world = matrix
        obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    return total


def portable_glb(target):
    # The exporter follows the image link through a MixRGB node but omits its
    # multiply factor. Preserve the authored dye without duplicating textures.
    data = target.read_bytes()
    end = 20 + struct.unpack_from("<I",data,12)[0]
    doc = json.loads(data[20:end])
    for entry in doc["materials"]:
        mat = bpy.data.materials[entry["name"]]
        for node in mat.node_tree.nodes:
            if node.label not in ("Dye","Autumn pigment"):
                continue
            strength = node.inputs[0].default_value
            tint = node.inputs[2].default_value
            pbr = entry["pbrMetallicRoughness"]
            base = pbr.get("baseColorFactor",[1.]*4)
            pbr["baseColorFactor"] = [min(1.,base[i]*(1+strength*(tint[i]-1))) for i in range(3)] + [base[3]]
    # glTF applies joint matrices in world space. Keep the rig under its height
    # control and the identity skin nodes at the root for portable binding.
    nodes = doc["nodes"]
    roots = doc["scenes"][doc.get("scene",0)]["nodes"]
    for parent in nodes:
        for index in list(parent.get("children",[])):
            child = nodes[index]
            if "skin" not in child:
                continue
            if child.keys() & {"matrix","translation","rotation","scale","children"}:
                raise ValueError("Unexpected local skin transform")
            parent["children"].remove(index)
            roots.append(index)
        if parent.get("children")==[]:
            del parent["children"]
    # Blender emits zero tangents on some degenerate UV corners. Keep the
    # normal and handedness, using a local orthogonal axis only on those corners.
    binary = bytearray(data[end:])
    def vectors(index, size):
        accessor = doc["accessors"][index]
        view = doc["bufferViews"][accessor["bufferView"]]
        if accessor["componentType"] != 5126 or accessor["type"] != "VEC"+str(size) or "sparse" in accessor:
            raise ValueError("Expected dense float vectors")
        start = 8 + view.get("byteOffset",0) + accessor.get("byteOffset",0)
        step = view.get("byteStride",4*size)
        for i in range(accessor["count"]):
            offset = start + i*step
            yield offset,Vector(struct.unpack_from("<3f",binary,offset))
    fixed = 0
    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            attributes = primitive["attributes"]
            if "TANGENT" not in attributes:
                continue
            for (offset,tangent),(_,normal) in zip(vectors(attributes["TANGENT"],4),vectors(attributes["NORMAL"],3),strict=True):
                if tangent.length_squared < 1e-10:
                    struct.pack_into("<3f",binary,offset,*normal.orthogonal().normalized())
                    fixed += 1
    if fixed:
        print("Recovered",fixed,"degenerate tangents")
    content = json.dumps(doc,separators=(",",":"),allow_nan=False).encode()
    content += b" "*(-len(content)%4)
    chunk = struct.pack("<I4s",len(content),b"JSON") + content + binary
    data = struct.pack("<4sII",b"glTF",2,12+len(chunk)) + chunk
    target.write_bytes(data)
    return data,doc


def export(src, folder, kind, level):
    bpy.ops.wm.open_mainfile(filepath=str(src),load_ui=False,use_scripts=False)
    scene = bpy.context.scene
    bpy.ops.object.select_all(action="DESELECT")
    character = kind=="resident"
    expected = resident(scene,level) if character else habitat(scene,level,src.stem)
    name = "lod"+str(level)+".glb"
    target = folder/name
    bpy.ops.export_scene.gltf(filepath=str(target),export_format="GLB",use_selection=True,
        export_animations=character,export_animation_mode="NLA_TRACKS",export_force_sampling=True,
        export_frame_range=False,export_morph=character and level==0,export_extras=True,export_attributes=True,
        export_skins=character,export_yup=True,export_tangents=True)
    data,doc = portable_glb(target)
    nodes, meshes = doc["nodes"],doc["meshes"]
    instances = [node for node in nodes if "mesh" in node]
    tris = sum(doc["accessors"][p["indices"]]["count"]//3 for node in instances
               for p in meshes[node["mesh"]]["primitives"])
    if tris != expected:
        raise ValueError(f"{name} has {tris} triangles, expected {expected}")
    if any("uri" in entry for entry in doc.get("images",[])):
        raise ValueError("External textures")
    summary = {"path":name,"sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data),
               "triangles":tris,"meshes":len(meshes),"instances":len(instances)}
    if character:
        wanted = set(json.loads(scene.get("motionCorrectives", "[]"))) if level == 0 else set()
        found = {key for m in meshes for key in m.get("extras", {}).get("targetNames", [])}
        if wanted != found:
            raise ValueError(f"Incorrect facial channels {found} expected {wanted}")
        clips = sorted(a["name"] for a in doc.get("animations",[]))
        guides = [n for n in nodes if n.get("extras",{}).get("role")]
        print("Skin and clips", [len(s["joints"]) for s in doc.get("skins",[])],clips,len(guides))
        if clips != sorted(selection(scene)) or len(doc["skins"])!=1 or len(doc["skins"][0]["joints"])!=65:
            raise ValueError("Incomplete animated skin")
        if len(guides)!=sum(bool(o.get("role")) for o in scene.objects):
            raise ValueError("Lost joint contacts")
        summary.update(clips=clips,contacts=[n["name"] for n in guides])
    else:
        if len(meshes) >= len(instances):
            raise ValueError("Lost shared plants")
        for mesh in meshes:
            for prim in mesh["primitives"]:
                if not {"_BEND","_FLUTTER","_GUST_PHASE"} <= prim["attributes"].keys():
                    raise ValueError("Missing wind inputs")
    print("Verified",src.stem,summary,flush=True)
    return summary, role(scene,doc) if character else None


root,output = [Path(p).resolve() for p in sys.argv[sys.argv.index("--")+1:]]
output.parent.mkdir(parents=True,exist_ok=True)
if output.exists():
    raise ValueError("Destination exists")
with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
    stage = Path(tmp)/"models"
    stage.mkdir()
    entries = []
    for kind in ("resident","habitat"):
        for src in sorted((root/(kind+"s")).glob("*.blend")):
            folder = stage/src.stem
            folder.mkdir()
            levels, roles = zip(*(export(src,folder,kind,i) for i in range(3)))
            levels = list(levels)
            if roles[1:] != (roles[0], roles[0]):
                raise ValueError("Detail levels disagree about motion")
            metadata = {"role":roles[0]} if roles[0] else {}
            if levels[2]["sha256"] == levels[1]["sha256"] and kind=="habitat":
                (folder/levels.pop()["path"]).unlink()
            if any(a["triangles"]<=b["triangles"] for a,b in zip(levels,levels[1:])):
                raise ValueError("Levels must reduce geometry")
            entries.append({"name":src.stem,"kind":kind,"levels":levels,**metadata})
    if not entries:
        raise ValueError("No models")
    (stage/"index.json").write_text(json.dumps({"version":1,"units":"m","up":"Y","models":entries},indent=2)+"\n")
    stage.rename(output)
