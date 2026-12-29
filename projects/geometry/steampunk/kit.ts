// Brasswater. Composes short Studio lists from shared fittings, bays and machines, in metres.
//   bun projects/geometry/steampunk/kit.ts [FAMILY.json]     prints every list as JSON
// Windows are numbered in the order they are built, and a family's seed lights them by that number. Building one more
// window, or building them in another order, therefore changes which of the later ones are lit.
import type { Connection, PartList, PartNode } from '../family-document.ts';
import { checkFamily, familyOptions, isLit, type FamilyOptions, type FamilySpec } from './family.ts';
import {
  AMBER, BRASS, BRICK, COPPER, CREAM, GLASS, IRON, LAMP, LEATHER, OAK, OXIDE, PLASTER, Part, SLATE, SMUT, STEEL, STONE, TEAL, WINE, X, Y, Z,
  awning, bay, bolt, box, bullseye, clock, cog, crate, dial, drum, entry, factoryChimney, fit, flange, flywheel, lampstand, lantern, pipe, railing, roof,
  stack, tank, turret, valve, vent, type Vec3,
} from './fittings.ts';

const { PI } = Math;
const houses = ['townhouse', 'emporium', 'beacon'];
const palette = { brick: BRICK, plaster: PLASTER, soot: SMUT };
const range = (count: number) => Array.from({ length: count }, (_, i) => i);

/** The solids of an assembly: what blocks a walker, what can be hurt and what strikes. */
type Solids = { collision?: Part[]; hurt?: Part; hit?: Part };

/** An assembly's list: every part once, in columns by how many parts feed it. */
function listParts(id: string, name: string, model: Part, { collision = [], hurt, hit }: Solids): PartList {
  const nodes: PartNode[] = [], connections: Connection[] = [];
  const known = new Map<Part, { id: string; depth: number }>(), rows = new Map<number, number>();
  const add = (part: Part, role?: string): { id: string; depth: number } => {
    const earlier = known.get(part);
    if (earlier) return earlier;
    const inputs = Object.entries(part.inputs).map(([port, child]) => ({ port, ...add(child) }));
    const depth = Math.max(0, ...inputs.map(input => input.depth + 1)), row = rows.get(depth) ?? 0;
    const placed = { id: role ?? `${part.label.toLowerCase().replaceAll(' ', '-')}-${nodes.length + 1}`, depth };
    nodes.push({ id: placed.id, label: part.label, group: part.group, settings: structuredClone(part.settings), x: 40 + depth * 390, y: 40 + row * 430 });
    rows.set(depth, row + 1);
    for (const input of inputs) connections.push([input.id + '.mesh', placed.id + '.' + input.port]);
    known.set(part, placed);
    return placed;
  };
  add(model, 'display');
  for (const [role, title, parts] of [['collision', 'Collision', collision], ['hurt', 'Hurt', hurt ? [hurt] : []], ['hit', 'Hit', hit ? [hit] : []]] as const) {
    let boxes = parts.map(part => new Part(part.label + ' bounds', 'Part Bounds', {}, { part }));
    while (boxes.length > 12) {
      const all = boxes;
      boxes = range(Math.ceil(all.length / 12)).map(i => fit(title + ' section', ...all.slice(i * 12, i * 12 + 12)));
    }
    const [only, ...others] = boxes;
    if (only) add(others.length ? fit(title, ...boxes) : only, role);
  }
  return { id, name, exportedAt: '2026-12-26T00:00:00.000Z', nodes, connections };
}

/** The furniture of one floor. It stays along the east and south walls, away from the entrance and stairs. */
function roomContents(level: number, shopfloor: boolean, observatory: boolean): Part {
  if (level && !observatory) {
    return fit('Berth', box('Bed frame', [.893, 1.975, .313], [1.322, -.813, .215], OAK),
      box('Mattress', [.832, 1.868, .178], [1.322, -.813, .458], PLASTER),
      box('Quilt', [.853, 1.224, .096], [1.322, -.482, .587], WINE),
      box('Pillow', [.675, .396, .148], [1.322, -1.424, .617], CREAM),
      box('Headboard', [.927, .08, 1.021], [1.322, -1.791, .533], OAK));
  }
  const work = fit('Counter', box('Worktop', [.797, 1.926, .091], [1.356, -.827, .884], OAK),
    box('Apron', [.69, 1.822, .122], [1.356, -.827, .787], TEAL),
    box('Trestle', [.082, .08, .778], [1.084, -1.656, .39], IRON).row(2, .544).row(2, 0, 1.658));
  const goods = () => {
    if (shopfloor) return fit('Merchandise', valve().at(1.313, -.364, 1.081, Z, .65), dial().at(1.276, -1.197, 1.01, Z, .78));
    if (observatory) return fit('Instrument', cog(16, .453).at(1.29, -.687, .973), lantern().at(1.391, -1.451, 1.278, Z, .82));
    return fit('Writing set', box('Ledger', [.393, .312, .067], [1.281, -.685, .968], WINE, { rot: [0, 0, .227] }), lantern().at(1.388, -1.411, 1.271, Z, .8));
  };
  return fit('Furnished desk', work, goods());
}

/** A doorway between house and wing. Its door slides clear into a pocket along the north half of the partition. */
function partition(z: number, material: number): { portal: Part; solids: Part[] } {
  const outside = box('Passage south', [.16, 1.04, 3], [2, -1.48, z + 1.5], material);
  const inside = box('Passage north', [.16, 1.76, 3], [2, 1.12, z + 1.5], material);
  const header = box('Passage lintel', [.16, 1.2, .7], [2, -.36, z + 2.65], OAK);
  const panel = fit('Sliding panel', box('Door leaf', [.07, 1.18, 2.27], [0, 0, 1.15], OAK),
    box('Door batten', [.103, 1.13, .098], [0, 0, .24], IRON).row(2, 0, 0, 1.79),
    box('Recessed pull', [.115, .05, .22], [0, -.441, 1.098], BRASS));
  const parked = panel.at(2.126, .872, z);
  const rail = box('Door track', [.103, 2.568, .092], [2.123, .276, z + 2.353], IRON);
  const threshold = box('Passage threshold', [.24, 1.2, .06], [2, -.36, z - .03], OAK);
  return { portal: fit('Connecting corridor', outside, inside, header, parked, rail, threshold), solids: [outside, inside, header, parked, threshold] };
}

/** The roof trusses of a loft. The central walking strip keeps its full standing height. */
function attic(): Part {
  const rafters = fit('Roof truss', box('Tie', [3.74, .092, .13], [4, 0, 2.559], OAK),
    box('Strut', [.12, .092, 1.15], [2.573, 0, 2.146], OAK, { rot: [0, -.727, 0] }),
    box('Strut', [.12, .092, 1.15], [5.427, 0, 2.146], OAK, { rot: [0, .727, 0] }));
  return rafters.at(0, -1.482).row(3, 0, 1.482);
}

/** The floors and stairs that a house shares with its wing. `flight` is each step on its own, for collision. */
type Storeys = { ground: Part; deck: Part; landing: Part; stairs: Part; flight: Part[]; lining: Part };
type House = { key: string; name: string; floors: number; material: number; storefront: boolean; tower: boolean };

function cellar(contacts: Part[], { ground, deck, landing, stairs, flight }: Storeys): Part {
  const base = ground.at(4, 0, -3);
  const lining = [-1.988, 1.988].map(y => box('Cellar masonry', [4, .193, 3], [4, y, -1.5], SMUT));
  lining.push(...[2.012, 5.988].map(x => box('Cellar pier', [.193, 4, 3], [x, 0, -1.5], SMUT)));
  const divider = box('Cellar stair divider', [1.93, .074, 2.997], [3.956, .836, -1.5015], IRON);
  const guard = fit('Cellar guard', box('Rail', [2.782, .059, .071], [3.549, .765, .981], OAK),
    box('Spindle', [.039, .039, .982], [4.909, .765, .491], IRON).row(12, -2.72 / 11));
  const lid = [deck.at(4), landing.at(4), guard];
  const pump = fit('Lift pump', drum('Pressure tank', .748, 1.52, [0, 0, .76], TEAL, 12),
    drum('Tank seam', .781, .052, [0, 0, .12], COPPER, 12).row(3, 0, 0, .641),
    drum('Riser', .146, 1.388, [0, 0, 2.18], COPPER, 8),
    dial().at(0, -.385, 1.122, Y, .65), valve(undefined, BRASS).at(0, -.401, .572, Y, .76)).at(5.33, -.94, -3);
  contacts.push(base, ...lining, ...lid, divider, pump, ...flight.map(step => step.at(4, 0, -3)));
  return fit('Pump cellar', base, ...lining, ...lid, stairs.at(4, 0, -3), pump);
}

/** Builds every list for one family profile. */
class KitBuilder {
  readonly lists: PartList[] = [];
  private options: FamilyOptions;
  private windows = 0;

  constructor(private readonly spec: FamilySpec) {
    this.options = familyOptions(spec, 'sash');
  }

  asset(key: string, name: string, model: Part, solids: Solids = {}) {
    const { width = 4, depth = 4 } = this.options;
    const resized = houses.includes(key.replace(/-inside$/, '')) && (width !== 4 || depth !== 4);
    if (!resized) {
      this.lists.push(listParts(key, name, model, solids));
      return;
    }
    const scale: Vec3 = [width / 4, depth / 4, 1], resize = (part: Part) => part.at(0, 0, 0, Z, scale);
    this.lists.push(listParts(key, name, resize(model), { ...solids, ...(solids.collision ? { collision: solids.collision.map(resize) } : {}) }));
  }

  sash(otherwise = true): Part {
    const chosen = isLit(this.options, otherwise, this.windows);
    const lit = this.options.condition !== 'abandoned' && chosen;
    this.windows += 1;
    return fit('Sash window', box('Recess', [1.138, .118, 1.835], [0, 0, .914], IRON),
      box('Panes', [1.025, .046, 1.604], [0, -.071, .91], lit ? AMBER : GLASS),
      box('Mullion', [.026, .036, 1.624], [-.172, -.116, .916], TEAL).row(2, .344),
      box('Transom', [1.03, .038, .029], [0, -.113, .507], TEAL).row(3, 0, 0, .403),
      box('Sill', [1.324, .296, .107], [0, -.079, .066], STONE),
      box('Lintel', [1.328, .197, .193], [0, -.02, 1.82], STONE),
      box('Drip mould', [1.402, .268, .056], [0, -.034, 1.932], STONE),
      box('Jamb', [.067, .147, 1.636], [-.541, -.036, .921], TEAL).row(2, 1.082));
  }

  upper(material = BRICK): Part {
    return fit('Upper bay', bay(material), this.sash(false).at(-.914, -.154, .431), this.sash(material !== SMUT).at(.914, -.154, .431));
  }

  shop(): Part {
    return fit('Shopfront', bay(SMUT), entry().at(-1.055, -.113, 0),
      this.sash().at(.21, -.151, .41, Z, [.69, 1, 1]).row(2, .951), awning().at(0, -.16, 2.55));
  }

  /** One operable front shutter per floor. The rear service wall and shared party wall need no duplicated glazing. */
  private wingWalls(floors: number, material: number): Part[] {
    const shut = this.options.condition === 'abandoned';
    const panel = fit('Sliding shutter', box('Shutter leaf', [1.18, .06, 1.82], [0, 0, .91], OAK),
      box('Shutter strap', [1.147, .044, .078], [0, -.045, .23], IRON).row(2, 0, 0, 1.36));
    const hood = fit('Warehouse window', bay(material), this.sash().at(0, -.154, .431),
      box('Window track', [2.627, .072, .062], [.612, -.424, 2.284], IRON),
      panel.at(shut ? 0 : 1.224, -.419, .431));
    const facade = hood.at(4, -1.988).row(floors, 0, 0, 3);
    const rear = bay(material).at(4, 1.988, 0, [0, 0, PI]).row(floors, 0, 0, 3);
    const service = fit('Service bay', bay(material), this.sash(false).at(-.914, -.154, .431));
    const east = service.at(5.988, 0, 0, [0, 0, PI / 2]).row(floors, 0, 0, 3);
    return [facade, rear, east, roof().at(4, 0, floors * 3)];
  }

  private wingRooms({ floors, material }: House, contacts: Part[], storeys: Storeys): Part {
    const { options } = this, { ground, lining } = storeys;
    const outer = this.wingWalls(floors, material);
    contacts.push(...outer);
    const pieces = [fit('Wing exterior', ...outer)];
    if (options.cellar) pieces.push(cellar(contacts, storeys));
    for (const level of range(floors)) {
      const z = level * 3;
      const { portal, solids } = partition(z, material);
      contacts.push(...solids);
      const parts = [portal, lining.at(4, 0, z)];
      if (level || !options.cellar) {
        const floor = ground.at(4, 0, z);
        contacts.push(floor);
        parts.push(floor);
      }
      if (level || options.condition !== 'abandoned') {
        let fixture = roomContents(level, false, false).at(4, 0, z);
        if (!level && options.cellar) fixture = fixture.at(0, -.17);
        contacts.push(fixture);
        parts.push(fixture);
      }
      if (level === floors - 1 && options.wing === 'loft') parts.push(attic().at(0, 0, z));
      pieces.push(fit('East room', ...parts));
    }
    return fit('Connected wing', ...pieces);
  }

  private interior(house: House, side: Part, crown: Part, drain: Part) {
    const { key, name, floors, material, storefront, tower } = house, { options } = this;
    const front = -1.988;
    const door = storefront ? -1.055 : -.65;
    const left = door - .61, right = door + .61;
    const west = box('Left reveal', [left + 2, .204, 2.38], [(left - 2) / 2, front, 1.19], material, { tile: 1.42 });
    const east = box('Right reveal', [2 - right, .204, 2.38], [(right + 2) / 2, front, 1.19], material, { tile: 1.42 });
    const lintel = box('Header', [4, .204, .62], [0, front, 2.69], material, { tile: 1.42 });
    const trim = fit('Open portal', box('Door post', [.098, .307, 2.38], [left - .049, front, 1.19], OAK).row(2, 1.318),
      box('Overdoor', [1.511, .364, .152], [door, front, 2.433], STONE),
      box('Sill', [1.316, .506, .052], [door, front, .026], STONE));
    const facade = storefront
      ? fit('Store window', this.sash().at(.21, front - .151, .41, Z, [.69, 1, 1]).row(2, .951), awning(1.738).at(0, front - .16, 2.55))
      : this.sash(false).at(1.014, front - .153, .413);
    const upperFront = side.at(0, front, 3).row(floors - 1, 0, 0, 3);
    const [eastWall, ...otherWalls] = ([[1.988, 0, PI / 2], [-1.988, 0, -PI / 2], [0, 1.988, PI]] as const)
      .map(([x, y, angle]) => side.at(x, y, 0, [0, 0, angle]).row(floors, 0, 0, 3));
    // A wing takes the place of the east wall.
    const walls = eastWall && !options.wing ? [eastWall, ...otherWalls] : otherWalls;
    const ground = box('Ground boards', [3.81, 3.81, .142], [0, 0, -.071], OAK);
    const shell = fit('Open shell', west, east, lintel, trim, facade, upperFront, ...walls, ground);
    const contacts = [west, east, lintel, upperFront, ...walls, ground, crown];
    // Turn at a full-width landing so the approach never meets a high tread side-on.
    const run = 1.96 / 11;
    const lower = range(3).map(i => box('Start tread', [.844, .21, .2], [-1.442, .272 + i * .21, .1 + i * .2], OAK));
    lower.push(box('Half landing', [.844, 1.054, .2], [-1.442, 1.324, .7], OAK));
    const higher = range(11).map(i => box('Tread', [run, 1.054, .2], [-1.02 + (i + .5) * run, 1.324, .9 + i * .2], OAK));
    const nosing = box('Stair nosing', [.026, 1.056, .03], [-1.009, 1.324, .99], BRASS).row(11, run, 0, .2);
    const slope: Vec3 = [0, -Math.atan2(2.2, 1.96), 0];
    const span = Math.hypot(2.2, 1.96);
    const support = fit('Carriage', box('Stringer', [span + .12, .091, .203], [-.04, .836, 1.754], IRON, { rot: slope }).row(2, 0, .975),
      box('Newel', [.092, .087, 1.684], [-1.027, .834, .842], OAK),
      box('Baluster', [.039, .042, .918], [-.926, .834, 1.413], IRON).row(11, run, 0, .2),
      box('Handrail', [span, .071, .061], [-.04, .834, 2.851], BRASS, { rot: slope }),
      box('Landing base', [.844, 1.054, .604], [-1.442, 1.324, .302], OAK));
    const stairs = fit('Staircase', fit('Lower flight', ...lower), fit('Upper flight', ...higher), nosing, support);
    const deck = box('Upper boards', [3.81, 2.702, .134], [0, -.554, -.067], OAK);
    const landing = box('Landing', [.965, 1.108, .134], [1.4225, 1.351, -.067], OAK);
    const lining = fit('Inside sash', box('Glazing', [.042, 1.027, 1.609], [1.864, -.914, 1.362], options.condition === 'abandoned' ? GLASS : AMBER),
      box('Crossbar', [.055, 1.052, .049], [1.837, -.914, 1.362], OAK),
      box('Stile', [.059, .046, 1.62], [1.838, -.914, 1.362], OAK),
      box('Window board', [.15, 1.184, .079], [1.804, -.914, .526], OAK));
    const flight = [...lower, ...higher];
    const rooms: Part[] = [];
    if (options.wing) rooms.push(this.wingRooms(house, contacts, { ground, deck, landing, stairs, flight, lining }));
    for (const level of range(floors)) {
      const z = level * 3, top = level === floors - 1;
      let furniture = roomContents(level, storefront && level === 0, tower && top);
      if (level) furniture = furniture.at(1.36, -.034, z, [0, 0, -PI / 2]);
      const pieces: Part[] = [];
      if (!options.wing) pieces.push(furniture, lining.at(0, 0, z));
      else if (level) pieces.push(furniture);
      if (!options.wing || level) contacts.push(furniture);
      if (options.condition !== 'abandoned') {
        pieces.push(box('Sconce', [.267, .078, .073], [-1.763, -.36, z + 1.904], IRON), lantern().at(-1.645, -.36, z + 2.189, Z, .758));
      }
      pieces.push(box('Skirting', [.049, 3.74, .146], [-1.864, 0, z + .073], OAK).row(2, 3.728),
        box('Runner', [1.09, level ? 1.184 : 2.131, .012], [-.552, level ? -.213 : -.514, z + .006], WINE));
      if (level) {
        pieces.push(lining.at(0, 0, z, [0, 0, -PI / 2]).row(2, 1.828));
        const width = top ? 2.782 : 1.858;
        const guard = fit('Stair guard', box('Rail', [width, .059, .071], [.94 - width / 2, .765, z + .981], OAK),
          box('Spindle', [.039, .039, .982], [.909, .765, z + .491], IRON).row(12, -(width - .062) / 11));
        const boards = [deck.at(0, 0, z), landing.at(0, 0, z), guard];
        contacts.push(...boards);
        pieces.push(...boards);
      }
      if (!top) {
        // Thin barrier follows the inner handrail, leaving the full landing clear.
        contacts.push(box('Stair divider', [1.93, .074, 2.997], [-.044, .836, z + 1.4985], IRON));
        pieces.push(stairs.at(0, 0, z));
        contacts.push(...flight.map(step => level === 0 ? step : step.at(0, 0, z)));
      }
      rooms.push(fit('Storey', ...pieces));
    }
    this.asset(key + '-inside', name + ' interior', fit('Enterable house', shell, crown, drain, ...rooms), { collision: contacts });
  }

  /** A house as its profile wants it: closed, enterable or both. */
  dwelling(key: string, name: string, storeys: number, wall: number, { storefront = false, tower = false } = {}) {
    const options = this.options = familyOptions(this.spec, key);
    this.windows = 0;
    const floors = options.floors ?? storeys;
    if (options.style) {
      storefront = options.style === 'merchant';
      tower = options.style === 'observatory';
    }
    const material = options.palette ? palette[options.palette] : wall;
    const first = storefront ? this.shop() : fit('Front', bay(material), entry().at(-.65, -.157), this.sash(false).at(1.014, -.153, .413));
    const side = this.upper(material);
    const body = fit('Shell', box('Core', [3.9, 3.9, 3 * floors], [0, 0, 1.5 * floors], material, { tile: 1.42 }),
      box('Stone footing', [4.215, 4.215, .361], [0, 0, .18], STONE),
      first.at(0, -1.988), side.at(0, -1.988, 3).row(floors - 1, 0, 0, 3),
      ...(options.wing ? [] : [side.at(1.988, 0, 0, [0, 0, PI / 2]).row(floors, 0, 0, 3)]),
      side.at(-1.988, 0, 0, [0, 0, -PI / 2]).row(floors, 0, 0, 3),
      side.at(0, 1.988, 0, [0, 0, PI]).row(floors, 0, 0, 3));
    const flues = fit('Chimney breast', box('Firebrick', [1.176, .536, 2.148], [0, 0, 1.074], SMUT),
      box('Coping', [1.277, .615, .145], [0, 0, 2.139], STONE),
      drum('Pot', .265, .694, [-.369, 0, 2.529], BRICK, 10, { bore: .73 }).row(3, .369));
    const skyline = () => {
      if (tower) return fit('Observatory', roof(), flues.at(-1.267, .918, .826), turret().at(0, 0, 1.534, Z, .784));
      if (!storefront) return fit('Skyline', roof(), flues.at(-1.404, .7, .971), stack(1.981).at(1.211, .783, 1.163));
      return fit('Parapet', box('Deck', [4.211, 4.211, .419], [0, 0, .196], SMUT),
        box('Coping', [4.415, 4.415, .117], [0, 0, .433], STONE),
        box('Cornice', [4.338, 4.338, .093], [0, 0, .069], IRON),
        box('Dentil', [.108, .177, .196], [-1.938, -2.131, .222], STONE).row(17, .242),
        flues.at(-1.374, .446, .483), vent().at(.715, 1.17, .483));
    };
    const drain = fit('Rainwater', drum('Downpipe', .113, 3 * floors, [1.725, -2.267, floors * 1.5], COPPER, 8),
      drum('Clamp', .155, .067, [1.725, -2.267, .718], BRASS, 8).row(floors * 2, 0, 0, 1.5));
    const crown = ((options.detail ?? 1) < .5 ? roof() : skyline()).at(0, 0, floors * 3);
    if (options.interior !== true) {
      const extra = options.wing ? [fit('Closed wing', ...this.wingWalls(floors, material), box('Wing core', [3.9, 3.9, 3 * floors], [4, 0, 1.5 * floors], material))] : [];
      this.asset(key, name, fit(name, body, crown, drain, ...extra), { collision: [body, crown, ...extra] });
    }
    if (options.interior !== false) this.interior({ key, name, floors, material, storefront, tower }, side, crown, drain);
    this.options = familyOptions(this.spec, 'sash');
  }

  hardware() {
    for (const [n, diameter, metal] of [[10, .22, STEEL], [16, .48, BRASS], [24, .88, COPPER], [32, 1.42, BRASS]] as const) {
      this.asset('cog-' + n, `${n} tooth cog`, cog(n, diameter, metal));
    }
    this.asset('bolt', 'Brass hex bolt', bolt());
    this.asset('nut', 'Locknut', drum('Nut', .082, .04, [0, 0, .02], BRASS, 6, { bore: .60, tile: .096 }));
    this.asset('washer', 'Iron washer', drum('Washer', .096, .008, [0, 0, .004], STEEL, 12, { bore: .45, tile: .109 }));
    this.asset('rivet', 'Domed rivet', fit('Rivet', drum('Pin', .038, .07, [0, 0, -.034], IRON, 8, { tile: .094 }),
      drum('Dome', .083, .022, [0, 0, .011], COPPER, 10, { taper: .51, tile: .087 })));
    this.asset('dial', 'Pressure gauge', dial());
    this.asset('valve', 'Crimson handwheel', valve());
    this.asset('flange', 'Eight stud flange', flange());
    for (const length of [.5, 1, 2, 4]) {
      const run = pipe(length);
      this.asset('pipe-' + String(length).replace('.', '-'), `Copper pipe ${length} m`, run, { collision: length >= 2 ? [run] : [] });
    }
    this.asset('elbow', 'Pipe elbow', fit('Elbow', pipe(.5), pipe(.5).at(0, 0, .5, X), drum('Knuckle', .283, .27, [0, 0, .5], COPPER, 10, { rot: Y })));
    this.asset('tee', 'Branch pipe', fit('Tee', pipe(), pipe(.5).at(0, 0, .5, X), drum('Band', .264, .26, [0, 0, .5], BRASS)));
    const gearbox = fit('Mechanism', cog(16, .48), cog(10, .3, STEEL).at(.408, 0, 0, [0, 0, PI / 10]),
      box('Backplate', [.98, .64, .06], [.142, 0, -.092], TEAL),
      bolt().at(-.285, -.253, -.06).row(2, .85).row(2, 0, .506));
    this.asset('gears', 'Transmission plate', gearbox, { collision: [gearbox], hurt: gearbox });
  }

  facades() {
    const parts: [key: string, name: string, part: Part][] = [['sash', 'Lit sash', this.sash()], ['dark-sash', 'Smoked sash', this.sash(false)],
      ['porthole', 'Riveted porthole', bullseye()], ['door', 'Panelled door', entry()], ['awning', 'Foundry canopy', awning()],
      ['chimney', 'Boiler flue', stack()], ['vent', 'Turbine vent', vent()], ['lantern', 'Gas lantern', lantern()],
      ['wall', 'Brick wall bay', bay()], ['windows', 'Double window bay', this.upper()], ['shop', 'Shop bay', this.shop()],
      ['mansard', 'Mansard roof', roof()], ['turret', 'Lantern turret', turret()], ['boiler', 'Riveted boiler', tank()]];
    for (const [key, name, part] of parts) {
      this.asset(key, name, part, { collision: ['lantern', 'awning', 'porthole'].includes(key) ? [] : [part], ...(key === 'boiler' ? { hurt: part } : {}) });
    }
  }

  /** Street fittings, and the plant that powers them. */
  street() {
    const { stand, post } = lampstand();
    this.asset('streetlight', 'Twin gas standard', stand, { collision: [post] });
    const rail = railing();
    this.asset('railing', 'Two metre balustrade', rail, { collision: [rail] });
    const wheel = flywheel();
    this.asset('flywheel', 'Eight spoke flywheel', wheel);
    const packing = crate();
    this.asset('crate', 'Brass tag packing case', packing, { collision: [packing], hurt: packing });
    const chimney = factoryChimney();
    this.asset('stack', 'Foundry chimney', chimney, { collision: [chimney] });
    const bench = fit('Bench', box('Seat plank', [1.94, .118, .064], [0, -.234, .514], OAK).row(4, 0, .141),
      box('Back plank', [1.94, .051, .131], [0, .207, .741], OAK).row(2, 0, 0, .169),
      box('Leg', [.122, .091, .501], [-.754, -.207, .25], TEAL).row(2, 1.508).row(2, 0, .42),
      box('Back post', [.11, .11, .73], [-.753, .248, .696], IRON).row(2, 1.506),
      box('Trim', [2.002, .097, .052], [0, .223, 1.023], BRASS));
    this.asset('bench', 'Station bench', bench, { collision: [bench] });
    const bollard = fit('Mooring post', drum('Foot', .61, .122, [0, 0, .061], IRON, 8),
      drum('Bollard', .331, .885, [0, 0, .498], TEAL, 10, { taper: .73 }),
      drum('Cap', .466, .121, [0, 0, .954], BRASS, 10),
      drum('Pin', .088, .725, [0, 0, .698], IRON, 8, { rot: X }));
    this.asset('bollard', 'Mooring bollard', bollard, { collision: [bollard] });
    const deck = fit('Deck', box('Walkway', [6, 2, .19], [0, 0, -.095], OAK),
      box('Girder', [6, .143, .389], [0, -.896, -.227], TEAL).row(2, 0, 1.792),
      box('Sleeper', [.136, 2.032, .134], [-2.828, 0, -.296], IRON).row(9, .707));
    const guards = rail.at(-2, -.941, 0).row(3, 2), opposite = guards.at(0, 1.882);
    this.asset('bridge', 'Canal footbridge', fit('Bridge', deck, guards, opposite), { collision: [deck, guards, opposite] });
    const left = box('Upright', [.23, .44, 3.82], [-1.861, 0, 1.91], TEAL), right = left.at(3.722);
    const beam = box('Beam', [4, .523, .296], [0, 0, 3.769], IRON);
    const frame = fit('Pipe rack', left, right, beam);
    const piping = pipe(4, .294).at(-2, 0, 4.114, X).row(2, 0, 0, .432);
    this.asset('pipe-rack', 'Overhead pipe rack', fit('Rack', frame, piping), { collision: [left, right, fit('Header', beam, piping)] });
    this.machines(wheel);
    return chimney;
  }

  private machines(wheel: Part) {
    const sled = fit('Skid', box('Runner', [.211, 2.345, .199], [-.682, 0, .105], IRON).row(2, 1.364),
      box('Chassis', [1.958, 2.178, .195], [0, 0, .259], TEAL));
    const motor = fit('Motor', drum('Motor body', 1.192, 1.541, [0, .181, 1.276], COPPER, 16, { rot: Y }),
      drum('Cooling fin', 1.349, .088, [0, -.372, 1.276], IRON, 14, { rot: Y }).row(6, 0, .218),
      box('Support', [.896, 1.324, .544], [0, .239, .575], IRON),
      drum('Bearing', .429, .991, [0, -.718, 1.276], BRASS, 10, { rot: Y }));
    this.asset('dynamo', 'Flywheel dynamo', fit('Dynamo', sled, motor, wheel.at(0, -.971, 1.274, Y)), { collision: [sled, motor], hurt: motor });
    const receiver = fit('Horizontal boiler', drum('Pressure drum', 1.309, 2.676, [0, 0, 1.127], COPPER, 16, { rot: X }),
      drum('Band', 1.412, .106, [-1.217, 0, 1.127], IRON, 16, { rot: X }).row(4, .811),
      box('Saddle', [.285, 1.15, .716], [-.98, 0, .361], TEAL).row(2, 1.96),
      drum('Manhole', .942, .168, [1.337, 0, 1.127], BRASS, 12, { rot: X }),
      dial().at(-.437, -.677, 1.209, Y), valve().at(.42, -.811, 1.189, Y),
      drum('Stem', .163, .298, [.42, -.67, 1.189], IRON, 8, { rot: Y }));
    this.asset('receiver', 'Air receiver', receiver, { collision: [receiver], hurt: receiver });
    const engine = fit('Engine', box('Crankcase', [1.764, 1.224, 1.483], [0, 0, 1.053], WINE),
      drum('Stack', .385, 1.071, [.46, 0, 2.273], IRON, 10, { taper: 1.213 }),
      drum('Lip', .543, .146, [.46, 0, 2.81], BRASS, 10),
      drum('Shaft', .23, .777, [0, -.647, 1.042], STEEL, 8, { rot: Y }),
      cog(16, 1.35).at(0, -.796, 1.042, Y), pipe(1.37).at(-.489, 0, 1.775));
    this.asset('compressor', 'Steam compressor', fit('Compressor', sled, engine), { collision: [sled, engine], hurt: engine });
    // A single moving tool. The striking face follows the head, not the handle.
    const grip = fit('Sledge shaft', drum('Hickory', .063, 1.088, [0, 0, .371], OAK, 10),
      drum('Grip', .074, .34, [0, 0, 0], LEATHER, 10),
      drum('Grip ferrule', .086, .034, [0, 0, -.163], BRASS, 8).row(2, 0, 0, .326));
    const head = fit('Head', box('Hammer block', [.429, .211, .207], [0, 0, .881], IRON),
      drum('Collar', .211, .117, [0, 0, 1.008], COPPER, 8),
      box('Binding', [.066, .22, .216], [-.125, 0, .881], BRASS).row(2, .25));
    const face = box('Striking face', [.065, .236, .227], [.239, 0, .881], STEEL);
    this.asset('hammer', 'Boilermaker hammer', fit('Hammer', grip, head, face), { collision: [grip, head], hit: face });
  }

  landmarks(chimney: Part) {
    const timepiece = clock();
    this.asset('clock', 'Regulator clock', timepiece);
    const louvres = fit('Sound opening', box('Shadow', [1.971, .184, 1.934], [0, 0, 0], IRON),
      box('Blade', [1.891, .165, .075], [0, -.093, -.772], OXIDE, { rot: [.38, 0, 0] }).row(11, 0, 0, .151),
      box('Mullion', [.091, .118, 1.931], [0, -.194, 0], STONE));
    const shaft = fit('Clock tower', box('Masonry', [3.53, 3.53, 9], [0, 0, 4.5], SMUT, { tile: 1.42 }),
      box('Pier', [.399, .399, 9.21], [1.72, 1.72, 4.605], BRICK, { tile: 1.42 }).ring(4),
      box('Course', [3.99, 3.99, .186], [0, 0, .203], STONE).row(4, 0, 0, 2.92),
      entry().at(0, -1.821), louvres.at(0, -1.765, 7.372).ring(4),
      drum('Inset', 2.152, .125, [0, -1.772, 4.571], IRON, 24, { rot: Y }).ring(4),
      cog(16, 1.614).at(0, -1.838, 4.571, Y).ring(4));
    const belfry = fit('Time gallery', box('Clock housing', [4, 4, 3.22], [0, 0, 10.631], BRICK, { tile: 1.42 }),
      timepiece.at(0, -2.083, 10.68, Y).ring(4),
      box('Cornice', [4.323, 4.323, .212], [0, 0, 9.113], STONE).row(2, 0, 0, 3.107),
      box('Casing', [.312, .312, 3.08], [1.911, 1.911, 10.684], STONE).ring(4),
      box('Steeple', [4.461, 4.461, 3.287], [0, 0, 13.964], SLATE, { taper: .196, tile: 1.3 }),
      drum('Lightning rod', .11, 2.114, [0, 0, 16.498], BRASS, 8, { taper: .09 }),
      drum('Finial', .451, .398, [0, 0, 15.731], COPPER, 10, { taper: .68 }),
      box('Pinnacle', [.457, .457, 1.186], [1.926, 1.926, 12.875], OXIDE, { taper: .154 }).ring(4));
    this.asset('clocktower', 'Brasswater Exchange', fit('Exchange', shaft, belfry), { collision: [shaft, belfry] });
    const hall = fit('Engine hall', box('Wall', [8, 4, 5.891], [0, 0, 2.946], BRICK, { tile: 1.94 }),
      this.upper().at(-2, -2.012, 3).row(2, 4), this.shop().at(-2, -2.012), bay().at(2, -2.012),
      box('Loading shutter', [3.19, .176, 2.619], [2, -2.175, 1.313], TEAL),
      box('Shutter ribs', [3.23, .084, .063], [2, -2.28, .218], IRON).row(9, 0, 0, .279),
      this.upper().at(4, 0, 0, [0, 0, PI / 2]).row(2, 0, 0, 3),
      this.upper().at(-4, 0, 0, [0, 0, -PI / 2]).row(2, 0, 0, 3),
      this.upper().at(-2, 2, 0, [0, 0, PI]).row(2, 0, 0, 3).row(2, 4));
    const ridge = fit('Sawtooth roof', box('Eaves', [8.409, 4.437, .224], [0, 0, 6.046], TEAL),
      box('Skylight', [.143, 4.157, 1.179], [-3.865, 0, 6.691], LAMP).row(4, 2),
      box('Pitch', [2.328, 4.29, .168], [-2.906, 0, 6.697], OXIDE, { rot: [0, .532, 0] }).row(4, 2),
      box('Ridge cap', [.196, 4.362, .154], [-3.873, 0, 7.268], COPPER).row(4, 2));
    const flue = chimney.at(2.612, 3.26);
    this.asset('works', 'Canal engine works', fit('Works', hall, ridge, flue), { collision: [hall, ridge, flue] });
  }
}

/** Every assembly of the stock kit as a list, with the houses and windows as the family profile sets them. */
export function stockKit(family?: unknown): PartList[] {
  const spec = family === undefined ? {} : checkFamily(family);
  const unknown = Object.keys(spec.overrides ?? {}).filter(key => ![...houses, 'sash'].includes(key));
  if (unknown.length) throw new Error('Unknown family: ' + unknown.join(', '));
  const kit = new KitBuilder(spec);
  kit.hardware();
  kit.facades();
  kit.dwelling('townhouse', 'Furnace Row', 2, BRICK);
  kit.dwelling('emporium', 'Canal Emporium', 3, PLASTER, { storefront: true });
  kit.dwelling('beacon', 'Lamplighter House', 3, SMUT, { tower: true });
  kit.landmarks(kit.street());
  return kit.lists;
}

if (import.meta.main) {
  const [, , family] = process.argv;
  console.log(JSON.stringify(stockKit(family ? await Bun.file(family).json() : undefined)));
}
