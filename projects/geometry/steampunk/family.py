"""Versioned authoring settings shared by stock assemblies. All distances in metres."""
import hashlib
import json
from pathlib import Path


def settings(path):
    if not path:
        return {}
    spec = path if isinstance(path, dict) else json.loads(Path(path).read_text())
    if spec.get('version') != 1 or spec.keys() - {'version','defaults','overrides'}:
        raise ValueError('Expected family version 1 with defaults and overrides')
    for row in [spec.get('defaults',{}), *spec.get('overrides',{}).values()]:
        ranges = {'width':(4,6), 'depth':(4,6), 'floors':(2,5), 'seed':(0,2147483647),
                  'weather':(0,1), 'detail':(0,1), 'triangles':(12,50000)}
        for key, value in row.items():
            if key in ranges:
                lo, hi = ranges[key]
                if type(value) not in (float,int) or not lo <= value <= hi or (
                        key in ('floors','seed','triangles') and type(value) != int):
                    raise ValueError(f'Invalid {key}')
            elif key == 'layers' and isinstance(value, dict):
                for layer, strength in value.items():
                    if layer not in ('rain', 'soot', 'wear', 'oxidation', 'scratches', 'trim', 'warning') or (
                            type(strength) not in (int, float) or not 0 <= strength <= 1):
                        raise ValueError(f'Invalid finish layer {layer}')
            elif key in ('interior', 'cellar') and type(value) == bool:
                continue
            elif key == 'wing' and value in ('loft','rooms'):
                continue
            elif key == 'condition' and value in ('occupied','abandoned'):
                continue
            elif key == 'style' and value in ('workshop','observatory','merchant'):
                continue
            elif key == 'palette' and value in ('brick','plaster','soot'):
                continue
            elif key == 'window' and value in ('smoked','lit','mixed'):
                continue
            else:
                raise ValueError('Unknown setting or value: '+key)
    for key in ('townhouse','emporium','beacon'):
        values = option(spec,key)
        if values.get('cellar') and (not values.get('wing') or values.get('interior') is False):
            raise ValueError('A cellar needs an enterable wing')
    return spec


def option(spec, key):
    defaults = spec.get('defaults', {})
    local = spec.get('overrides', {}).get(key, {})
    result = {**defaults, **local}
    if 'layers' in result:
        result['layers'] = {**defaults.get('layers', {}), **local.get('layers', {})}
    return result


def lit_window(options, default, index):
    mode = options.get('window')
    if mode in ('lit','smoked'):
        return mode == 'lit'
    if 'seed' not in options:
        return default
    return hashlib.sha256(f"{options['seed']}/{index}".encode()).digest()[0] < 128


if __name__ == '__main__':
    import sys
    if sys.argv[1] == '--linked':
        settings(json.load(sys.stdin))
        sys.exit(0)
    spec = settings(sys.argv[1])
    for row in [spec.get('defaults', {}), *spec.get('overrides', {}).values()]:
        if row.keys() - {'weather', 'layers', 'triangles'}:
            raise ValueError('Linked assemblies already contain their geometry. Apply layout settings before linking.')
