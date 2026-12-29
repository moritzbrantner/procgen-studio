// The shared fittings of the stock kit: parts, how they repeat, and the pieces that no family setting changes.
// All distances in metres. Doors and windows face -Y.
import type { Settings } from '../family-document.ts';

export type Vec3 = [x: number, y: number, z: number];
const { PI } = Math;
/** Turns that lay a part's own Z axis along X or Y, and none. */
export const X: Vec3 = [0, PI / 2, 0], Y: Vec3 = [PI / 2, 0, 0], Z: Vec3 = [0, 0, 0];
/** Places in Asset Tooling's stock palette (`FINISHES` in its stock.py). */
export const LEATHER = 6, COPPER = 10, BRICK = 11, LAMP = 12, SLATE = 13, OXIDE = 14, CREAM = 15, WINE = 16, GLASS = 17,
  OAK = 18, IRON = 19, BRASS = 20, STONE = 21, STEEL = 22, TEAL = 23, SMUT = 24, AMBER = 25, PLASTER = 26;

/** One node of a stock graph: its library group, the settings that differ and the parts it takes in. */
export class Part {
  constructor(readonly label: string, readonly group: string, readonly settings: Settings, readonly inputs: Record<string, Part> = {}) {}

  at(x = 0, y = 0, z = 0, rot = Z, scale: number | Vec3 = 1): Part {
    const size = typeof scale === 'number' ? [scale, scale, scale] : scale;
    return new Part(this.label + ' placement', 'Place Part', { offset: [x, y, z], rotation: rot, scale: size }, { part: this });
  }

  row(count: number, x = 0, y = 0, z = 0): Part {
    return new Part(this.label + ' row', 'Repeat Part', { count, pitch: [x, y, z] }, { part: this });
  }

  ring(count: number, axis = 2, phase = 0): Part {
    return new Part(this.label + ' array', 'Radial Repeat', { count, axis, phase }, { part: this });
  }
}

type BoxOptions = { rot?: Vec3; taper?: number; tile?: number };
export function box(name: string, size: Vec3, centre: Vec3, finish: number, { rot = Z, taper = 1, tile = 1 }: BoxOptions = {}): Part {
  return new Part(name, 'Cut Stock', { size, centre, finish, rotation: rot, taper, tile });
}

/** A turned solid, or a bored one when `bore` gives the hole's share of the diameter. */
export function drum(name: string, diameter: number, length: number, centre: Vec3, finish: number, sides = 12,
  { rot = Z, taper = 1, tile = 1, bore }: BoxOptions & { bore?: number } = {}): Part {
  const settings: Settings = { size: [diameter, diameter, length], centre, finish, rotation: rot, taper, sides };
  if (tile !== 1) settings.tile = tile;
  if (bore !== undefined) settings.bore = bore;
  return new Part(name, bore === undefined ? 'Turned Stock' : 'Bored Stock', settings);
}

export function fit(name: string, ...pieces: Part[]): Part {
  if (!pieces.length || pieces.length > 12) throw new Error(`${name} fits ${pieces.length} pieces, not 1 to 12`);
  return new Part(name, 'Fit Parts', {}, Object.fromEntries(pieces.map((piece, i) => [`piece_${i + 1}`, piece])));
}

export function cog(n: number, diameter: number, metal = BRASS): Part {
  const height = diameter * .105;
  const rim = drum('Pitch rim', diameter, height, [0, 0, 0], metal, Math.max(12, n), { bore: .77 });
  const teeth = box('Tooth', [.61 * PI * diameter / n, diameter * .112, height * .96], [0, diameter * .52, 0], metal).ring(n);
  const spokes = box('Spoke', [diameter * .074, diameter * .303, height * .68], [0, diameter * .25, 0], metal).ring(n >= 16 ? 6 : 4);
  const hub = drum('Axle bush', diameter * .271, height * 1.52, [0, 0, 0], IRON, 10, { bore: .54 });
  const collar = drum('Key collar', diameter * .236, height * 1.63, [0, 0, 0], metal, 10, { bore: .635 });
  return fit('Gear', rim, teeth, spokes, hub, collar);
}

export function bolt(d = .04, length = .14): Part {
  return fit('Hex bolt', drum('Shank', d, length, [0, 0, -length / 2], STEEL, 12, { tile: .126 }),
    drum('Head', d * 1.8, d * .68, [0, 0, d * .34], BRASS, 6, { taper: .93, tile: .11 }),
    drum('Washer', d * 2.2, d * .15, [0, 0, 0], IRON, 10, { tile: .105 }));
}

export function dial(d = .48): Part {
  return fit('Pressure dial', drum('Gauge case', d, .2 * d, [0, 0, 0], BRASS, 20),
    drum('Enamel face', d * .87, .036 * d, [0, 0, d * .108], CREAM, 20),
    box('Graduation', [.023 * d, .084 * d, .015 * d], [0, .35 * d, .132 * d], IRON).ring(12),
    box('Needle', [.035 * d, .38 * d, .024 * d], [d * .083, d * .103, d * .154], WINE, { rot: [0, 0, -.68] }),
    drum('Needle cap', d * .105, d * .058, [0, 0, .153 * d], IRON, 8));
}

export function valve(d = .58, nut = STEEL): Part {
  return fit('Hand wheel', drum('Hand rim', d, d * .081, [0, 0, 0], WINE, 16, { bore: .82 }),
    box('Arm', [d * .055, d * .39, d * .061], [0, d * .236, 0], WINE).ring(5),
    drum('Stem', d * .19, d * .32, [0, 0, -d * .074], BRASS, 8),
    drum('Stem nut', d * .124, d * .069, [0, 0, d * .104], nut, 6));
}

export function flange(d = .36): Part {
  return fit('Flanged joint', drum('Flange', d, .056, [0, 0, 0], BRASS, 16, { bore: .49 }),
    drum('Flange nut', d * .096, .077, [0, d * .368, 0], IRON, 6).ring(8));
}

export function pipe(length = 1, d = .19): Part {
  return fit('Pipe run', drum('Copper tube', d, length, [0, 0, length / 2], COPPER, 12, { bore: .81 }),
    drum('Coupling', d * 1.31, .079, [0, 0, .04], BRASS, 12, { bore: .62 }).row(2, 0, 0, length - .08));
}

export function bullseye(d = 1.15): Part {
  return fit('Porthole', drum('Brass frame', d, .176, [0, 0, 0], BRASS, 16, { rot: Y }),
    drum('Glass', d * .817, .042, [0, -.099, 0], GLASS, 16, { rot: Y }),
    box('Vertical bar', [.062, .04, d * .83], [0, -.133, 0], IRON),
    box('Crossbar', [d * .83, .04, .063], [0, -.134, 0], IRON),
    drum('Frame stud', .044, .028, [0, -.099, d * .452], IRON, 6, { rot: Y }).ring(8, 1, PI / 8));
}

export function entry(): Part {
  return fit('Doorway', box('Oak door', [1.22, .184, 2.483], [0, 0, 1.2415], OAK),
    box('Surround', [.122, .298, 2.491], [-.669, 0, 1.246], TEAL).row(2, 1.338),
    box('Glass panel', [.921, .043, .847], [0, -.106, 1.75], AMBER),
    box('Grille', [.04, .045, .858], [-.24, -.14, 1.75], BRASS).row(3, .24),
    box('Kick panel', [.969, .06, .826], [0, -.101, .603], OAK),
    box('Threshold', [1.51, .521, .096], [0, -.07, .048], STONE),
    box('Door cap', [1.584, .421, .164], [0, -.082, 2.514], COPPER),
    drum('Knob', .103, .127, [.43, -.167, 1.127], BRASS, 8, { rot: Y }));
}

export function stack(h = 2.8): Part {
  return fit('Smokestack', drum('Firebrick base', .845, .53, [0, 0, .265], BRICK, 8),
    drum('Flue', .631, h, [0, 0, h / 2], IRON, 10, { taper: .69, bore: .76 }),
    drum('Chimney pot', .568, .318, [0, 0, h - .107], COPPER, 10, { bore: .641 }),
    drum('Band', .641, .113, [0, 0, .695], BRASS, 10),
    drum('Upper band', .511, .114, [0, 0, h - .464], BRASS, 10));
}

export function vent(): Part {
  return fit('Turbine vent', drum('Housing', 1, .86, [0, 0, .43], TEAL, 12),
    drum('Rib', 1.078, .06, [0, 0, .127], BRASS, 12).row(4, 0, 0, .205),
    drum('Lid', 1.194, .362, [0, 0, .983], COPPER, 12, { taper: .21 }),
    drum('Button', .247, .182, [0, 0, 1.207], BRASS, 8));
}

export function lantern(): Part {
  return fit('Lantern', drum('Mantle', .359, .571, [0, 0, 0], LAMP, 8, { taper: .851 }),
    drum('Foot', .45, .105, [0, 0, -.318], IRON, 8),
    box('Stay', [.035, .035, .583], [0, .169, 0], BRASS).ring(4, 2, PI / 4),
    drum('Hood', .531, .199, [0, 0, .373], COPPER, 8, { taper: .28 }),
    drum('Stud', .111, .113, [0, 0, .512], BRASS, 8));
}

export function awning(bracket = 1.563): Part {
  return fit('Shop canopy', box('Tarred canvas', [3.626, 1.114, .062], [0, -.485, .006], OXIDE, { rot: [.256, 0, 0] }),
    box('Seam', [.022, 1.123, .067], [-1.51, -.486, .011], TEAL, { rot: [.256, 0, 0] }).row(6, .604),
    box('Valance', [3.629, .061, .159], [0, -1.007, -.211], TEAL),
    box('Welt', [3.63, .068, .018], [0, -1.009, -.275], BRASS),
    box('Knee', [.047, .046, 1.081], [-bracket, -.417, -.383], IRON, { rot: [.97, 0, 0] }).row(2, 2 * bracket));
}

export function bay(material = BRICK): Part {
  const body = box('Wall', [4, .204, 3], [0, 0, 1.5], material, { tile: 1.42 });
  return fit('Wall bay', body, box('Pier', [.239, .298, 2.985], [-1.875, 0, 1.491], material, { tile: 1.42 }).row(2, 3.75),
    box('Belt', [4, .288, .137], [0, -.03, 2.893], STONE),
    box('Drip', [4, .349, .052], [0, -.031, 2.974], IRON));
}

export function roof(): Part {
  return fit('Mansard', box('Standing seam roof', [4.37, 4.37, 1.469], [0, 0, .743], SLATE, { taper: .68, tile: 1.4 }),
    box('Eaves', [4.435, 4.435, .198], [0, 0, .066], TEAL),
    box('Copper trim', [4.486, 4.486, .071], [0, 0, .15], COPPER),
    box('Roof walk', [3.147, 3.147, .169], [0, 0, 1.48], OXIDE),
    box('Dormer', [1.408, .785, .951], [0, -1.781, .659], SLATE),
    box('Dormer cap', [1.625, .97, .185], [0, -1.803, 1.18], COPPER, { taper: .849 }),
    bullseye(.832).at(0, -2.163, .686));
}

export function tank(): Part {
  return fit('Pressure vessel', drum('Barrel', 1.71, 2.45, [0, 0, 1.48], TEAL, 16),
    drum('Bottom', 1.89, .31, [0, 0, .161], IRON, 16),
    drum('Hoop', 1.816, .121, [0, 0, .369], BRASS, 16).row(3, 0, 0, 1.132),
    drum('Dome', 1.725, .494, [0, 0, 2.925], COPPER, 16, { taper: .472 }),
    drum('Hatch', .881, .173, [0, 0, 3.231], BRASS, 12),
    drum('Clamp', .092, .27, [0, .38, 3.23], IRON, 6).ring(8),
    dial(.63).at(0, -.858, 1.868, Y), valve().at(0, -.973, .972, Y),
    drum('Branch', .217, .39, [0, -.89, .972], COPPER, 10, { rot: Y }));
}

export function turret(): Part {
  return fit('Lantern turret', drum('Tower', 2.338, 2.397, [0, 0, 1.193], TEAL, 16),
    drum('Lantern windows', 2.365, 1.371, [0, 0, 1.346], AMBER, 16),
    box('Pillar', [.07, .105, 1.49], [0, 1.16, 1.35], IRON).ring(16),
    drum('Gallery', 2.64, .173, [0, 0, .589], IRON, 16),
    drum('Glazing rail', 2.419, .052, [0, 0, 1.024], IRON, 16).row(2, 0, 0, .601),
    drum('Cap', 2.88, .716, [0, 0, 2.661], OXIDE, 16, { taper: .238 }),
    drum('Finial', .106, 1.26, [0, 0, 3.546], BRASS, 8, { taper: .14 }));
}

/** A street light and the column that is solid for a walker. */
export function lampstand(): { stand: Part; post: Part } {
  const post = fit('Column', drum('Plinth', .519, .29, [0, 0, .145], IRON, 8, { taper: .77 }),
    drum('Post', .208, 2.88, [0, 0, 1.614], TEAL, 8, { taper: .64 }),
    drum('Socket', .31, .453, [0, 0, .536], BRASS, 8, { taper: .657 }),
    drum('Finial', .245, .346, [0, 0, 3.126], BRASS, 8, { taper: .13 }));
  const arm = fit('Lampholder', box('Bracket', [1.66, .114, .116], [0, 0, 2.927], IRON),
    box('Knee', [.083, .084, .813], [.321, 0, 2.66], COPPER, { rot: [0, .864, 0] }),
    box('Knee', [.083, .084, .813], [-.321, 0, 2.66], COPPER, { rot: [0, -.864, 0] }),
    lantern().at(-.763, 0, 3.219, Z, .862).row(2, 1.526));
  return { stand: fit('Twin standard', post, arm), post };
}

export function railing(): Part {
  return fit('Balustrade', box('Foot rail', [2, .076, .085], [0, 0, .186], IRON),
    box('Handrail', [2, .118, .074], [0, 0, 1.018], BRASS),
    box('Picket', [.038, .038, .851], [-.875, 0, .586], TEAL).row(8, .25),
    drum('Post', .112, 1.12, [-.95, 0, .56], IRON, 6).row(2, 1.9),
    drum('Cap', .151, .153, [-.95, 0, 1.167], BRASS, 6, { taper: .2 }).row(2, 1.9));
}

export function flywheel(): Part {
  return fit('Flywheel', drum('Tyre', 1.731, .184, [0, 0, 0], IRON, 24, { bore: .846 }),
    drum('Bright rim', 1.746, .079, [0, 0, 0], COPPER, 24, { bore: .968 }),
    box('Spoke', [.096, .681, .09], [0, .43, 0], WINE).ring(8),
    drum('Hub', .35, .351, [0, 0, 0], BRASS, 12, { bore: .422 }));
}

export function crate(): Part {
  return fit('Packing case', box('Boards', [1.204, .914, .897], [0, 0, .473], OAK, { tile: .78 }),
    box('Strap', [.096, .961, .961], [-.451, 0, .481], IRON).row(2, .902),
    box('Plate', [.276, .031, .157], [0, -.468, .492], BRASS),
    box('Batten', [1.245, .982, .087], [0, 0, .089], TEAL).row(2, 0, 0, .781));
}

export function factoryChimney(): Part {
  return fit('Factory chimney', drum('Foot', 2.24, 1.41, [0, 0, .705], STONE, 8),
    drum('Stack', 1.938, 9.43, [0, 0, 5.801], BRICK, 14, { taper: .583, bore: .674 }),
    drum('Iron crown', 1.333, .427, [0, 0, 10.371], IRON, 14, { bore: .694 }),
    drum('Cap band', 1.438, .189, [0, 0, 10.54], BRASS, 14, { bore: .658 }),
    box('Ladder stile', [.063, .074, 9.331], [-.28, -.922, 5.86], IRON, { rot: [-.079, 0, 0] }).row(2, .56),
    box('Rung', [.524, .062, .059], [0, -1.23, 1.85], STEEL).row(19, 0, .036, .454));
}

export function clock(): Part {
  return fit('Station clock', drum('Bezel', 2.52, .243, [0, 0, 0], BRASS, 24),
    drum('Enamel', 2.256, .065, [0, 0, .131], CREAM, 24),
    box('Minute', [.018, .089, .023], [0, 1.015, .169], IRON).ring(12, 2, PI / 12),
    box('Hour', [.047, .221, .032], [0, .95, .171], TEAL).ring(12),
    box('Hour hand', [.057, .752, .055], [0, .273, .207], IRON).at(0, 0, 0, [0, 0, 1.09]),
    box('Minute hand', [.033, 1.041, .051], [0, .384, .267], WINE).at(0, 0, 0, [0, 0, -.851]),
    drum('Boss', .197, .141, [0, 0, .261], BRASS, 10));
}
