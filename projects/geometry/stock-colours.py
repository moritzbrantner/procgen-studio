"""Extract the pinned stock palette without loading Blender or executing producer code."""
import ast
import json
from pathlib import Path
import sys


def channel(linear):
    value = 12.92 * linear if linear <= .0031308 else 1.055 * linear ** (1 / 2.4) - .055
    return round(min(1, max(0, value)) * 255)


tree = ast.parse(Path(sys.argv[1]).read_text(encoding="utf-8"))
for statement in tree.body:
    if isinstance(statement, ast.Assign) and any(
            isinstance(name, ast.Name) and name.id == "FINISHES" for name in statement.targets):
        palette = ast.literal_eval(statement.value)
        print(json.dumps([{"name": name, "colour": "#%02x%02x%02x" % tuple(map(channel, rgb))}
                          for name, rgb in palette.items()]))
        break
