"""Brasswater. Compose short Studio lists from shared fittings, bays and machines in metres."""
import json
import math
import sys
from family import settings, option, lit_window

spec = settings(sys.argv[1] if len(sys.argv)>1 else None)
active = option(spec,'sash')
window_index = 0
from collections import defaultdict

PI = math.pi
X, Y, Z = (0, PI/2, 0), (PI/2, 0, 0), (0, 0, 0)
LEATHER = 6
COPPER, BRICK, LAMP, SLATE, OXIDE, CREAM, WINE, GLASS = range(10,18)
OAK, IRON, BRASS, STONE, STEEL, TEAL, SMUT, AMBER, PLASTER = range(18,27)
RED = WINE
kit = []


class Part:
    def __init__(self, label, group, args=None, **inputs):
        self.label, self.group, self.args, self.inputs = label, group, args or {}, inputs

    def at(self, x=0, y=0, z=0, rot=Z, scale=1, name=None):
        size = scale if isinstance(scale, tuple) else (scale,)*3
        return Part(name or self.label + ' placement', 'Place Part', dict(offset=(x,y,z), rotation=rot, scale=size), part=self)

    def row(self, n, x=0, y=0, z=0):
        return Part(self.label + ' row', 'Repeat Part', dict(count=n, pitch=(x,y,z)), part=self)

    def ring(self, n, axis=2, phase=0):
        return Part(self.label + ' array', 'Radial Repeat', dict(count=n, axis=axis, phase=phase), part=self)


def box(name, size, pos, finish, rot=Z, taper=1, tile=1):
    return Part(name, 'Cut Stock', dict(size=size, centre=pos, finish=finish, rotation=rot, taper=taper, tile=tile))


def drum(name, diameter, length, pos, finish, sides=12, rot=Z, taper=1, bore=None, tile=1):
    args = dict(size=(diameter, diameter, length), centre=pos, finish=finish, rotation=rot, taper=taper, sides=sides)
    if tile != 1:
        args['tile'] = tile
    if bore is not None:
        args['bore'] = bore
    return Part(name, 'Bored Stock' if bore is not None else 'Turned Stock', args)


def fit(name, *pieces):
    assert 0 < len(pieces) <= 12, name
    return Part(name, 'Fit Parts', **{'piece_'+str(i):p for i,p in enumerate(pieces, 1)})


def asset(key, name, model, collision=(), hurt=None, hit=None):
    if key.removesuffix('-inside') in ('townhouse','emporium','beacon'):
        scale = (active.get('width',4)/4,active.get('depth',4)/4,1)
        if scale != (1,1,1):
            model = model.at(scale=scale)
            collision = [part.at(scale=scale) for part in collision]
    nodes, edges, known, levels = [], [], {}, defaultdict(int)

    def add(part, role=None):
        if part in known:
            return known[part]
        inputs = [(port, *add(child)) for port,child in part.inputs.items()]
        depth = max((d+1 for _,_,d in inputs), default=0)
        slug = part.label.lower().replace(' ', '-')
        ident = role or f'{slug}-{len(nodes)+1}'
        nodes.append(dict(id=ident, label=part.label, group=part.group, settings=part.args,
                          x=40+depth*390, y=40+levels[depth]*430))
        levels[depth] += 1
        for port,child,_ in inputs:
            edges.append([child+'.mesh',ident+'.'+port])
        known[part] = (ident,depth)
        return ident,depth

    add(model,'display')
    for role, parts in [('collision',collision),('hurt',[hurt] if hurt else []),('hit',[hit] if hit else [])]:
        if not parts:
            continue
        boxes = [Part(p.label+' bounds','Part Bounds',part=p) for p in parts]
        while len(boxes) > 12:
            boxes = [fit(role.title()+' section',*boxes[i:i+12]) for i in range(0,len(boxes),12)]
        add(boxes[0] if len(boxes)==1 else fit(role.title(),*boxes),role)
    kit.append(dict(id=key, name=name, exportedAt='2026-12-26T00:00:00.000Z', nodes=nodes, connections=edges))


def cog(n, diameter, metal=BRASS):
    height = diameter*.105
    rim = drum('Pitch rim',diameter,height,(0,0,0),metal,max(12,n),bore=.77)
    teeth = box('Tooth',(.61*PI*diameter/n,diameter*.112,height*.96),(0,diameter*.52,0),metal).ring(n)
    spokes = box('Spoke',(diameter*.074,diameter*.303,height*.68),(0,diameter*.25,0),metal).ring(6 if n>=16 else 4)
    hub = drum('Axle bush',diameter*.271,height*1.52,(0,0,0),IRON,10,bore=.54)
    collar = drum('Key collar',diameter*.236,height*1.63,(0,0,0),metal,10,bore=.635)
    return fit('Gear',rim,teeth,spokes,hub,collar)


def bolt(d=.04, length=.14):
    return fit('Hex bolt',drum('Shank',d,length,(0,0,-length/2),STEEL,12,tile=.126),
               drum('Head',d*1.8,d*.68,(0,0,d*.34),BRASS,6,taper=.93,tile=.11),
               drum('Washer',d*2.2,d*.15,(0,0,0),IRON,10,tile=.105))


def dial(d=.48):
    return fit('Pressure dial',drum('Gauge case',d,.2*d,(0,0,0),BRASS,20),
               drum('Enamel face',d*.87,.036*d,(0,0,d*.108),CREAM,20),
               box('Graduation',(.023*d,.084*d,.015*d),(0,.35*d,.132*d),IRON).ring(12),
               box('Needle',(.035*d,.38*d,.024*d),(d*.083,d*.103,d*.154),RED,(0,0,-.68)),
               drum('Needle cap',d*.105,d*.058,(0,0,.153*d),IRON,8))


def valve(d=.58, nut=STEEL):
    return fit('Hand wheel',drum('Hand rim',d,d*.081,(0,0,0),WINE,16,bore=.82),
               box('Arm',(d*.055,d*.39,d*.061),(0,d*.236,0),RED).ring(5),
               drum('Stem',d*.19,d*.32,(0,0,-d*.074),BRASS,8),
               drum('Stem nut',d*.124,d*.069,(0,0,d*.104),nut,6))


def flange(d=.36):
    return fit('Flanged joint',drum('Flange',d,.056,(0,0,0),BRASS,16,bore=.49),
               drum('Flange nut',d*.096,.077,(0,d*.368,0),IRON,6).ring(8))


def pipe(length=1, d=.19):
    return fit('Pipe run',drum('Copper tube',d,length,(0,0,length/2),COPPER,12,bore=.81),
               drum('Coupling',d*1.31,.079,(0,0,.04),BRASS,12,bore=.62).row(2,z=length-.08))


for n,d,m in [(10,.22,STEEL),(16,.48,BRASS),(24,.88,COPPER),(32,1.42,BRASS)]:
    asset('cog-'+str(n),f'{n} tooth cog',cog(n,d,m))
asset('bolt','Brass hex bolt',bolt())
asset('nut','Locknut',drum('Nut',.082,.04,(0,0,.02),BRASS,6,bore=.60,tile=.096))
asset('washer','Iron washer',drum('Washer',.096,.008,(0,0,.004),STEEL,12,bore=.45,tile=.109))
asset('rivet','Domed rivet',fit('Rivet',drum('Pin',.038,.07,(0,0,-.034),IRON,8,tile=.094),
      drum('Dome',.083,.022,(0,0,.011),COPPER,10,taper=.51,tile=.087)))
asset('dial','Pressure gauge',dial())
asset('valve','Crimson handwheel',valve())
asset('flange','Eight stud flange',flange())
for length in [.5,1,2,4]:
    run = pipe(length)
    asset('pipe-'+str(length).replace('.','-'),f'Copper pipe {length} m',run,[run] if length>=2 else [])
elbow = fit('Elbow',pipe(.5),pipe(.5).at(z=.5,rot=X),drum('Knuckle',.283,.27,(0,0,.5),COPPER,10,rot=Y))
asset('elbow','Pipe elbow',elbow)
tee = fit('Tee',pipe(),pipe(.5).at(z=.5,rot=X),drum('Band',.264,.26,(0,0,.5),BRASS))
asset('tee','Branch pipe',tee)
gearbox = fit('Mechanism',cog(16,.48),cog(10,.3,STEEL).at(.408,0,0,rot=(0,0,PI/10)),
              box('Backplate',(.98,.64,.06),(.142,0,-.092),TEAL),
              bolt().at(-.285,-.253,-.06).row(2,x=.85).row(2,y=.506))
asset('gears','Transmission plate',gearbox,[gearbox],gearbox)

# Four-metre frontages, three-metre stories, all door and window faces looking towards -Y.
def sash(lit=True):
    global window_index
    lit = active.get('condition') != 'abandoned' and lit_window(active, lit, window_index)
    window_index += 1
    return fit('Sash window',box('Recess',(1.138,.118,1.835),(0,0,.914),IRON),
               box('Panes',(1.025,.046,1.604),(0,-.071,.91),AMBER if lit else GLASS),
               box('Mullion',(.026,.036,1.624),(-.172,-.116,.916),TEAL).row(2,x=.344),
               box('Transom',(1.03,.038,.029),(0,-.113,.507),TEAL).row(3,z=.403),
               box('Sill',(1.324,.296,.107),(0,-.079,.066),STONE),
               box('Lintel',(1.328,.197,.193),(0,-.02,1.82),STONE),
               box('Drip mould',(1.402,.268,.056),(0,-.034,1.932),STONE),
               box('Jamb',(.067,.147,1.636),(-.541,-.036,.921),TEAL).row(2,x=1.082))


def bullseye(d=1.15):
    return fit('Porthole',drum('Brass frame',d,.176,(0,0,0),BRASS,16,Y),
               drum('Glass',d*.817,.042,(0,-.099,0),GLASS,16,Y),
               box('Vertical bar',(.062,.04,d*.83),(0,-.133,0),IRON),
               box('Crossbar',(d*.83,.04,.063),(0,-.134,0),IRON),
               drum('Frame stud',.044,.028,(0,-.099,d*.452),IRON,6,Y).ring(8,1,PI/8))


def entry():
    return fit('Doorway',box('Oak door',(1.22,.184,2.483),(0,0,1.2415),OAK),
               box('Surround',(.122,.298,2.491),(-.669,0,1.246),TEAL).row(2,x=1.338),
               box('Glass panel',(.921,.043,.847),(0,-.106,1.75),AMBER),
               box('Grille',(.04,.045,.858),(-.24,-.14,1.75),BRASS).row(3,x=.24),
               box('Kick panel',(.969,.06,.826),(0,-.101,.603),OAK),
               box('Threshold',(1.51,.521,.096),(0,-.07,.048),STONE),
               box('Door cap',(1.584,.421,.164),(0,-.082,2.514),COPPER),
               drum('Knob',.103,.127,(.43,-.167,1.127),BRASS,8,Y))


def stack(h=2.8):
    return fit('Smokestack',drum('Firebrick base',.845,.53,(0,0,.265),BRICK,8),
               drum('Flue',.631,h,(0,0,h/2),IRON,10,taper=.69,bore=.76),
               drum('Chimney pot',.568,.318,(0,0,h-.107),COPPER,10,bore=.641),
               drum('Band',.641,.113,(0,0,.695),BRASS,10),
               drum('Upper band',.511,.114,(0,0,h-.464),BRASS,10))


def vent():
    return fit('Turbine vent',drum('Housing',1,.86,(0,0,.43),TEAL,12),
               drum('Rib',1.078,.06,(0,0,.127),BRASS,12).row(4,z=.205),
               drum('Lid',1.194,.362,(0,0,.983),COPPER,12,taper=.21),
               drum('Button',.247,.182,(0,0,1.207),BRASS,8))


def lantern():
    return fit('Lantern',drum('Mantle',.359,.571,(0,0,0),LAMP,8,taper=.851),
               drum('Foot',.45,.105,(0,0,-.318),IRON,8),
               box('Stay',(.035,.035,.583),(0,.169,0),BRASS).ring(4,phase=PI/4),
               drum('Hood',.531,.199,(0,0,.373),COPPER,8,taper=.28),
               drum('Stud',.111,.113,(0,0,.512),BRASS,8))


def awning(bracket=1.563):
    return fit('Shop canopy',box('Tarred canvas',(3.626,1.114,.062),(0,-.485,.006),OXIDE,(.256,0,0)),
               box('Seam',(.022,1.123,.067),(-1.51,-.486,.011),TEAL,(.256,0,0)).row(6,x=.604),
               box('Valance',(3.629,.061,.159),(0,-1.007,-.211),TEAL),
               box('Welt',(3.63,.068,.018),(0,-1.009,-.275),BRASS),
               box('Knee',(.047,.046,1.081),(-bracket,-.417,-.383),IRON,(.97,0,0)).row(2,x=2*bracket))


def bay(material=BRICK):
    body = box('Wall',(4,.204,3),(0,0,1.5),material,tile=1.42)
    return fit('Wall bay',body,box('Pier',(.239,.298,2.985),(-1.875,0,1.491),material,tile=1.42).row(2,x=3.75),
               box('Belt',(4,.288,.137),(0,-.03,2.893),STONE),
               box('Drip',(4,.349,.052),(0,-.031,2.974),IRON))


def upper(material=BRICK):
    return fit('Upper bay',bay(material),sash(False).at(-.914,-.154,.431),
               sash(material!=SMUT).at(.914,-.154,.431))


def shop():
    return fit('Shopfront',bay(SMUT),entry().at(-1.055,-.113,0),
               sash().at(.21,-.151,.41,scale=(.69,1,1)).row(2,x=.951),awning().at(y=-.16,z=2.55))


def roof():
    return fit('Mansard',box('Standing seam roof',(4.37,4.37,1.469),(0,0,.743),SLATE,taper=.68,tile=1.4),
               box('Eaves',(4.435,4.435,.198),(0,0,.066),TEAL),
               box('Copper trim',(4.486,4.486,.071),(0,0,.15),COPPER),
               box('Roof walk',(3.147,3.147,.169),(0,0,1.48),OXIDE),
               box('Dormer', (1.408,.785,.951),(0,-1.781,.659),SLATE),
               box('Dormer cap',(1.625,.97,.185),(0,-1.803,1.18),COPPER,taper=.849),
               bullseye(.832).at(0,-2.163,.686))


def tank():
    return fit('Pressure vessel',drum('Barrel',1.71,2.45,(0,0,1.48),TEAL,16),
               drum('Bottom',1.89,.31,(0,0,.161),IRON,16),
               drum('Hoop',1.816,.121,(0,0,.369),BRASS,16).row(3,z=1.132),
               drum('Dome',1.725,.494,(0,0,2.925),COPPER,16,taper=.472),
               drum('Hatch',.881,.173,(0,0,3.231),BRASS,12),
               drum('Clamp',.092,.27,(0,.38,3.23),IRON,6).ring(8),
               dial(.63).at(0,-.858,1.868,rot=Y),valve().at(0,-.973,.972,rot=Y),
               drum('Branch',.217,.39,(0,-.89,.972),COPPER,10,Y))


def turret():
    return fit('Lantern turret',drum('Tower',2.338,2.397,(0,0,1.193),TEAL,16),
               drum('Lantern windows',2.365,1.371,(0,0,1.346),AMBER,16),
               box('Pillar',(.07,.105,1.49),(0,1.16,1.35),IRON).ring(16),
               drum('Gallery',2.64,.173,(0,0,.589),IRON,16),
               drum('Glazing rail',2.419,.052,(0,0,1.024),IRON,16).row(2,z=.601),
               drum('Cap',2.88,.716,(0,0,2.661),OXIDE,16,taper=.238),
               drum('Finial',.106,1.26,(0,0,3.546),BRASS,8,taper=.14))


for key,name,part in [('sash','Lit sash',sash()),('dark-sash','Smoked sash',sash(False)),
                      ('porthole','Riveted porthole',bullseye()),('door','Panelled door',entry()),
                      ('awning','Foundry canopy',awning()),('chimney','Boiler flue',stack()),
                      ('vent','Turbine vent',vent()),('lantern','Gas lantern',lantern()),
                      ('wall','Brick wall bay',bay()),('windows','Double window bay',upper()),
                      ('shop','Shop bay',shop()),('mansard','Mansard roof',roof()),
                      ('turret','Lantern turret',turret()),('boiler','Riveted boiler',tank())]:
    asset(key,name,part,[part] if key not in ('lantern','awning','porthole') else [],part if key=='boiler' else None)


def room_contents(level, shopfloor, observatory):
    # Furniture stays along the east and south walls, away from the entrance and stairs.
    if level and not observatory:
        return fit('Berth',box('Bed frame',(.893,1.975,.313),(1.322,-.813,.215),OAK),
                   box('Mattress',(.832,1.868,.178),(1.322,-.813,.458),PLASTER),
                   box('Quilt',(.853,1.224,.096),(1.322,-.482,.587),WINE),
                   box('Pillow',(.675,.396,.148),(1.322,-1.424,.617),CREAM),
                   box('Headboard',(.927,.08,1.021),(1.322,-1.791,.533),OAK))
    work = fit('Counter',box('Worktop',(.797,1.926,.091),(1.356,-.827,.884),OAK),
               box('Apron',(.69,1.822,.122),(1.356,-.827,.787),TEAL),
               box('Trestle',(.082,.08,.778),(1.084,-1.656,.39),IRON).row(2,x=.544).row(2,y=1.658))
    if shopfloor:
        goods = fit('Merchandise',valve().at(1.313,-.364,1.081,scale=.65),
                    dial().at(1.276,-1.197,1.01,scale=.78))
    elif observatory:
        goods = fit('Instrument',cog(16,.453).at(1.29,-.687,.973),
                    lantern().at(1.391,-1.451,1.278,scale=.82))
    else:
        goods = fit('Writing set',box('Ledger',(.393,.312,.067),(1.281,-.685,.968),WINE,(0,0,.227)),
                    lantern().at(1.388,-1.411,1.271,scale=.8))
    return fit('Furnished desk',work,goods)


def wing_walls(floors, material):
    # Keep one operable front shutter per floor. The rear service wall
    # and shared party wall need no duplicated glazing.
    shut = active.get('condition') == 'abandoned'
    panel = fit('Sliding shutter',box('Shutter leaf',(1.18,.06,1.82),(0,0,.91),OAK),
                box('Shutter strap',(1.147,.044,.078),(0,-.045,.23),IRON).row(2,z=1.36))
    hood = fit('Warehouse window',bay(material),sash().at(0,-.154,.431),
               box('Window track',(2.627,.072,.062),(.612,-.424,2.284),IRON),
               panel.at(0 if shut else 1.224,-.419,.431))
    facade = hood.at(4,-1.988).row(floors,z=3)
    rear = bay(material).at(4,1.988,0,(0,0,PI)).row(floors,z=3)
    service = fit('Service bay',bay(material),sash(False).at(-.914,-.154,.431))
    east = service.at(5.988,0,0,(0,0,PI/2)).row(floors,z=3)
    lid = roof().at(4,0,floors*3)
    return [facade,rear,east,lid]


def partition(z, material):
    # A door slides clear into a pocket along the north half of the partition.
    outside = box('Passage south',(.16,1.04,3),(2,-1.48,z+1.5),material)
    inside = box('Passage north',(.16,1.76,3),(2,1.12,z+1.5),material)
    header = box('Passage lintel',(.16,1.2,.7),(2,-.36,z+2.65),OAK)
    panel = fit('Sliding panel',box('Door leaf',(.07,1.18,2.27),(0,0,1.15),OAK),
                box('Door batten',(.103,1.13,.098),(0,0,.24),IRON).row(2,z=1.79),
                box('Recessed pull',(.115,.05,.22),(0,-.441,1.098),BRASS))
    parked = panel.at(2.126,.872,z)
    rail = box('Door track',(.103,2.568,.092),(2.123,.276,z+2.353),IRON)
    threshold = box('Passage threshold',(.24,1.2,.06),(2,-.36,z-.03),OAK)
    return fit('Connecting corridor',outside,inside,header,parked,rail,threshold), [outside,inside,header,parked,threshold]


def cellar(contacts, ground, deck, landing, stairs, flight):
    base = ground.at(4,0,-3)
    lining = [box('Cellar masonry',(4,.193,3),(4,y,-1.5),SMUT) for y in (-1.988,1.988)]
    lining += [box('Cellar pier',(.193,4,3),(x,0,-1.5),SMUT) for x in (2.012,5.988)]
    divider = box('Cellar stair divider',(1.93,.074,2.997),(3.956,.836,-1.5015),IRON)
    guard = fit('Cellar guard',box('Rail',(2.782,.059,.071),(3.549,.765,.981),OAK),
                box('Spindle',(.039,.039,.982),(4.909,.765,.491),IRON).row(12,x=-2.72/11))
    lid = [deck.at(4),landing.at(4),guard]
    pump = fit('Lift pump',drum('Pressure tank',.748,1.52,(0,0,.76),TEAL,12),
               drum('Tank seam',.781,.052,(0,0,.12),COPPER,12).row(3,z=.641),
               drum('Riser',.146,1.388,(0,0,2.18),COPPER,8),
               dial().at(0,-.385,1.122,Y,scale=.65),valve(nut=BRASS).at(0,-.401,.572,Y,scale=.76)).at(5.33,-.94,-3)
    contacts.extend([base,*lining,*lid,divider,pump])
    contacts.extend(step.at(4,0,-3) for step in flight)
    return fit('Pump cellar',base,*lining,*lid,stairs.at(4,0,-3),pump)


def attic():
    # Keep the central walking strip at full standing height.
    rafters = fit('Roof truss',box('Tie',(3.74,.092,.13),(4,0,2.559),OAK),
                  box('Strut',(.12,.092,1.15),(2.573,0,2.146),OAK,(0,-.727,0)),
                  box('Strut',(.12,.092,1.15),(5.427,0,2.146),OAK,(0,.727,0)))
    return rafters.at(y=-1.482).row(3,y=1.482)


def wing_rooms(floors, material, contacts, ground, deck, landing, stairs, flight, lining):
    outer = wing_walls(floors,material)
    contacts.extend(outer)
    pieces = [fit('Wing exterior',*outer)]
    if active.get('cellar'):
        pieces.append(cellar(contacts,ground,deck,landing,stairs,flight))
    for level in range(floors):
        z = level*3
        portal, panels = partition(z,material)
        contacts.extend(panels)
        parts = [portal,lining.at(4,0,z)]
        if level or not active.get('cellar'):
            floor = ground.at(4,0,z)
            contacts.append(floor)
            parts.append(floor)
        if level or active.get('condition') != 'abandoned':
            fixture = room_contents(level,False,False).at(4,0,z)
            if not level and active.get('cellar'):
                fixture = fixture.at(y=-.17)
            contacts.append(fixture)
            parts.append(fixture)
        if level == floors-1 and active['wing'] == 'loft':
            parts.append(attic().at(z=z))
        pieces.append(fit('East room',*parts))
    return fit('Connected wing',*pieces)


def interior(key, name, floors, material, storefront, tower, side, crown, drain):
    front = -1.988
    door = -1.055 if storefront else -.65
    left, right = door-.61, door+.61
    west = box('Left reveal',(left+2,.204,2.38),((left-2)/2,front,1.19),material,tile=1.42)
    east = box('Right reveal',(2-right,.204,2.38),((right+2)/2,front,1.19),material,tile=1.42)
    lintel = box('Header',(4,.204,.62),(0,front,2.69),material,tile=1.42)
    trim = fit('Open portal',box('Door post',(.098,.307,2.38),(left-.049,front,1.19),OAK).row(2,x=1.318),
               box('Overdoor',(1.511,.364,.152),(door,front,2.433),STONE),
               box('Sill',(1.316,.506,.052),(door,front,.026),STONE))
    facade = (fit('Store window',sash().at(.21,front-.151,.41,scale=(.69,1,1)).row(2,x=.951),
                  awning(1.738).at(y=front-.16,z=2.55)) if storefront else sash(False).at(1.014,front-.153,.413))
    upper_front = side.at(0,front,3).row(floors-1,z=3)
    walls = [side.at(x,y,0,(0,0,angle)).row(floors,z=3)
             for x,y,angle in [(1.988,0,PI/2),(-1.988,0,-PI/2),(0,1.988,PI)]]
    if active.get('wing'):
        walls = walls[1:]
    ground = box('Ground boards',(3.81,3.81,.142),(0,0,-.071),OAK)
    shell = fit('Open shell',west,east,lintel,trim,facade,upper_front,*walls,ground)
    contacts = [west,east,lintel,upper_front,*walls,ground,crown]
    # Turn at a full-width landing so the approach never meets a high tread side-on.
    flight = [box('Start tread',(.844,.21,.2),(-1.442,.272+i*.21,.1+i*.2),OAK) for i in range(3)]
    flight.append(box('Half landing',(.844,1.054,.2),(-1.442,1.324,.7),OAK))
    run = 1.96/11
    flight.extend(box('Tread',(run,1.054,.2),(-1.02+(i+.5)*run,1.324,.9+i*.2),OAK) for i in range(11))
    nosing = box('Stair nosing',(.026,1.056,.03),(-1.009,1.324,.99),BRASS).row(11,x=run,z=.2)
    slope = (0,-math.atan2(2.2,1.96),0)
    span = math.hypot(2.2,1.96)
    support = fit('Carriage',box('Stringer',(span+.12,.091,.203),(-.04,.836,1.754),IRON,slope).row(2,y=.975),
                  box('Newel',(.092,.087,1.684),(-1.027,.834,.842),OAK),
                  box('Baluster',(.039,.042,.918),(-.926,.834,1.413),IRON).row(11,x=run,z=.2),
                  box('Handrail',(span,.071,.061),(-.04,.834,2.851),BRASS,slope),
                  box('Landing base',(.844,1.054,.604),(-1.442,1.324,.302),OAK))
    stairs = fit('Staircase',fit('Lower flight',*flight[:4]),fit('Upper flight',*flight[4:]),nosing,support)
    deck = box('Upper boards',(3.81,2.702,.134),(0,-.554,-.067),OAK)
    landing = box('Landing',(.965,1.108,.134),(1.4225,1.351,-.067),OAK)
    lining = fit('Inside sash',box('Glazing',(.042,1.027,1.609),(1.864,-.914,1.362),GLASS if active.get('condition') == 'abandoned' else AMBER),
                 box('Crossbar',(.055,1.052,.049),(1.837,-.914,1.362),OAK),
                 box('Stile',(.059,.046,1.62),(1.838,-.914,1.362),OAK),
                 box('Window board',(.15,1.184,.079),(1.804,-.914,.526),OAK))
    rooms = []
    if active.get('wing'):
        rooms.append(wing_rooms(floors, material, contacts, ground, deck, landing, stairs, flight, lining))
    for level in range(floors):
        z = level*3
        furniture = room_contents(level,storefront and level==0,tower and level==floors-1)
        if level:
            furniture = furniture.at(1.36,-.034,z,(0,0,-PI/2))
        contents = []
        if not active.get('wing'):
            contents.extend([furniture,lining.at(z=z)])
            contacts.append(furniture)
        elif level:
            contents.append(furniture)
            contacts.append(furniture)
        if active.get('condition') != 'abandoned':
            contents.extend([box('Sconce',(.267,.078,.073),(-1.763,-.36,z+1.904),IRON),
                             lantern().at(-1.645,-.36,z+2.189,scale=.758)])
        pieces = [*contents,
                  box('Skirting',(.049,3.74,.146),(-1.864,0,z+.073),OAK).row(2,x=3.728),
                  box('Runner',(1.09,1.184 if level else 2.131,.012),(-.552,-.213 if level else -.514,z+.006),WINE)]
        if level:
            pieces.append(lining.at(z=z,rot=(0,0,-PI/2)).row(2,x=1.828))
            span = 2.782 if level==floors-1 else 1.858
            guard = fit('Stair guard',box('Rail',(span,.059,.071),(.94-span/2,.765,z+.981),OAK),
                        box('Spindle',(.039,.039,.982),(.909,.765,z+.491),IRON).row(12,x=-(span-.062)/11))
            upper_parts = [deck.at(z=z),landing.at(z=z),guard]
            contacts.extend(upper_parts)
            pieces.extend(upper_parts)
        if level < floors-1:
            # Thin barrier follows the inner handrail, leaving the full landing clear.
            contacts.append(box('Stair divider',(1.93,.074,2.997),(-.044,.836,z+1.4985),IRON))
            pieces.append(stairs.at(z=z))
            contacts.extend(t if level==0 else t.at(z=z) for t in flight)
        rooms.append(fit('Storey',*pieces))
    asset(key+'-inside',name+' interior',fit('Enterable house',shell,crown,drain,*rooms),contacts)


def dwelling(key, name, floors, material, storefront=False, tower=False):
    global active, window_index
    active = option(spec,key)
    window_index = 0
    floors = active.get('floors',floors)
    if 'style' in active:
        storefront = active['style']=='merchant'
        tower = active['style']=='observatory'
    material = {'brick':BRICK,'plaster':PLASTER,'soot':SMUT}.get(active.get('palette'),material)
    first = shop() if storefront else fit('Front',bay(material),entry().at(-.65,-.157),sash(False).at(1.014,-.153,.413))
    side = upper(material)
    body = fit('Shell',box('Core',(3.9,3.9,3*floors),(0,0,1.5*floors),material,tile=1.42),
               box('Stone footing',(4.215,4.215,.361),(0,0,.18),STONE),
               first.at(y=-1.988),side.at(0,-1.988,3).row(floors-1,z=3),
               *([] if active.get('wing') else [side.at(1.988,0,0,(0,0,PI/2)).row(floors,z=3)]),
               side.at(-1.988,0,0,(0,0,-PI/2)).row(floors,z=3),
               side.at(0,1.988,0,(0,0,PI)).row(floors,z=3))
    flues = fit('Chimney breast',box('Firebrick',(1.176,.536,2.148),(0,0,1.074),SMUT),
                box('Coping',(1.277,.615,.145),(0,0,2.139),STONE),
                drum('Pot',.265,.694,(-.369,0,2.529),BRICK,10,bore=.73).row(3,x=.369))
    if tower:
        top = fit('Observatory',roof(),flues.at(-1.267,.918,.826),turret().at(z=1.534,scale=.784))
    elif storefront:
        top = fit('Parapet',box('Deck',(4.211,4.211,.419),(0,0,.196),SMUT),
                  box('Coping',(4.415,4.415,.117),(0,0,.433),STONE),
                  box('Cornice',(4.338,4.338,.093),(0,0,.069),IRON),
                  box('Dentil',(.108,.177,.196),(-1.938,-2.131,.222),STONE).row(17,x=.242),
                  flues.at(-1.374,.446,.483),vent().at(.715,1.17,.483))
    else:
        top = fit('Skyline',roof(),flues.at(-1.404,.7,.971),stack(1.981).at(1.211,.783,1.163))


    drain = fit('Rainwater',drum('Downpipe',.113,3*floors,(1.725,-2.267,floors*1.5),COPPER,8),
                drum('Clamp',.155,.067,(1.725,-2.267,.718),BRASS,8).row(floors*2,z=1.5))
    crown = top.at(z=floors*3)
    if active.get('detail',1) < .5:
        crown = roof().at(z=floors*3)
    if active.get('interior') is not True:
        extra = []
        if active.get('wing'):
            extra.append(fit('Closed wing',*wing_walls(floors,material),
                             box('Wing core',(3.9,3.9,3*floors),(4,0,1.5*floors),material)))
        asset(key,name,fit(name,body,crown,drain,*extra),[body,crown,*extra])
    if active.get('interior') is not False:
        interior(key,name,floors,material,storefront,tower,side,crown,drain)
    active = option(spec,'sash')


dwelling('townhouse','Furnace Row',2,BRICK)
dwelling('emporium','Canal Emporium',3,PLASTER,True)
dwelling('beacon','Lamplighter House',3,SMUT,False,True)

# Street fittings and the plant that powers them.
def lampstand():
    base = fit('Column',drum('Plinth',.519,.29,(0,0,.145),IRON,8,taper=.77),
               drum('Post',.208,2.88,(0,0,1.614),TEAL,8,taper=.64),
               drum('Socket',.31,.453,(0,0,.536),BRASS,8,taper=.657),
               drum('Finial',.245,.346,(0,0,3.126),BRASS,8,taper=.13))
    arm = fit('Lampholder',box('Bracket',(1.66,.114,.116),(0,0,2.927),IRON),
              box('Knee',(.083,.084,.813),(.321,0,2.66),COPPER,(0,.864,0)),
              box('Knee',(.083,.084,.813),(-.321,0,2.66),COPPER,(0,-.864,0)),
              lantern().at(-.763,0,3.219,scale=.862).row(2,x=1.526))
    return fit('Twin standard',base,arm),base


def railing():
    return fit('Balustrade',box('Foot rail',(2,.076,.085),(0,0,.186),IRON),
               box('Handrail',(2,.118,.074),(0,0,1.018),BRASS),
               box('Picket',(.038,.038,.851),(-.875,0,.586),TEAL).row(8,x=.25),
               drum('Post',.112,1.12,(-.95,0,.56),IRON,6).row(2,x=1.9),
               drum('Cap',.151,.153,(-.95,0,1.167),BRASS,6,taper=.2).row(2,x=1.9))


def flywheel():
    return fit('Flywheel',drum('Tyre',1.731,.184,(0,0,0),IRON,24,bore=.846),
               drum('Bright rim',1.746,.079,(0,0,0),COPPER,24,bore=.968),
               box('Spoke',(.096,.681,.09),(0,.43,0),WINE).ring(8),
               drum('Hub',.35,.351,(0,0,0),BRASS,12,bore=.422))


def crate():
    return fit('Packing case',box('Boards',(1.204,.914,.897),(0,0,.473),OAK,tile=.78),
               box('Strap',(.096,.961,.961),(-.451,0,.481),IRON).row(2,x=.902),
               box('Plate',(.276,.031,.157),(0,-.468,.492),BRASS),
               box('Batten',(1.245,.982,.087),(0,0,.089),TEAL).row(2,z=.781))


def chimney_works():
    return fit('Factory chimney',drum('Foot',2.24,1.41,(0,0,.705),STONE,8),
               drum('Stack',1.938,9.43,(0,0,5.801),BRICK,14,taper=.583,bore=.674),
               drum('Iron crown',1.333,.427,(0,0,10.371),IRON,14,bore=.694),
               drum('Cap band',1.438,.189,(0,0,10.54),BRASS,14,bore=.658),
               box('Ladder stile',(.063,.074,9.331),(-.28,-.922,5.86),IRON,(-.079,0,0)).row(2,x=.56),
               box('Rung',(.524,.062,.059),(0,-1.23,1.85),STEEL).row(19,y=.036,z=.454))


stand, post = lampstand()
asset('streetlight','Twin gas standard',stand,[post])
rail = railing()
asset('railing','Two metre balustrade',rail,[rail])
wheel = flywheel()
asset('flywheel','Eight spoke flywheel',wheel)
case = crate()
asset('crate','Brass tag packing case',case,[case],case)
chimney = chimney_works()
asset('stack','Foundry chimney',chimney,[chimney])
bench = fit('Bench',box('Seat plank',(1.94,.118,.064),(0,-.234,.514),OAK).row(4,y=.141),
            box('Back plank',(1.94,.051,.131),(0,.207,.741),OAK).row(2,z=.169),
            box('Leg',(.122,.091,.501),(-.754,-.207,.25),TEAL).row(2,x=1.508).row(2,y=.42),
            box('Back post',(.11,.11,.73),(-.753,.248,.696),IRON).row(2,x=1.506),
            box('Trim',(2.002,.097,.052),(0,.223,1.023),BRASS))
asset('bench','Station bench',bench,[bench])
bollard = fit('Mooring post',drum('Foot',.61,.122,(0,0,.061),IRON,8),
              drum('Bollard',.331,.885,(0,0,.498),TEAL,10,taper=.73),
              drum('Cap',.466,.121,(0,0,.954),BRASS,10),
              drum('Pin',.088,.725,(0,0,.698),IRON,8,X))
asset('bollard','Mooring bollard',bollard,[bollard])
deck = fit('Deck',box('Walkway',(6,2,.19),(0,0,-.095),OAK),
           box('Girder',(6,.143,.389),(0,-.896,-.227),TEAL).row(2,y=1.792),
           box('Sleeper',(.136,2.032,.134),(-2.828,0,-.296),IRON).row(9,x=.707))
guards = rail.at(-2,-.941,0).row(3,x=2)
opposite = guards.at(y=1.882)
asset('bridge','Canal footbridge',fit('Bridge',deck,guards,opposite),[deck,guards,opposite])
left = box('Upright',(.23,.44,3.82),(-1.861,0,1.91),TEAL)
right = left.at(x=3.722)
beam = box('Beam',(4,.523,.296),(0,0,3.769),IRON)
frame = fit('Pipe rack',left,right,beam)
piping = pipe(4,.294).at(-2,0,4.114,X).row(2,z=.432)
asset('pipe-rack','Overhead pipe rack',fit('Rack',frame,piping),[left,right,fit('Header',beam,piping)])
sled = fit('Skid',box('Runner',(.211,2.345,.199),(-.682,0,.105),IRON).row(2,x=1.364),
           box('Chassis',(1.958,2.178,.195),(0,0,.259),TEAL))
motor = fit('Motor',drum('Motor body',1.192,1.541,(0,.181,1.276),COPPER,16,Y),
            drum('Cooling fin',1.349,.088,(0,-.372,1.276),IRON,14,Y).row(6,y=.218),
            box('Support',(.896,1.324,.544),(0,.239,.575),IRON),
            drum('Bearing',.429,.991,(0,-.718,1.276),BRASS,10,Y))
asset('dynamo','Flywheel dynamo',fit('Dynamo',sled,motor,wheel.at(0,-.971,1.274,Y)),[sled,motor],motor)
receiver = fit('Horizontal boiler',drum('Pressure drum',1.309,2.676,(0,0,1.127),COPPER,16,X),
               drum('Band',1.412,.106,(-1.217,0,1.127),IRON,16,X).row(4,x=.811),
               box('Saddle',(.285,1.15,.716),(-.98,0,.361),TEAL).row(2,x=1.96),
               drum('Manhole',.942,.168,(1.337,0,1.127),BRASS,12,X),
               dial().at(-.437,-.677,1.209,Y),valve().at(.42,-.811,1.189,Y),
               drum('Stem',.163,.298,(.42,-.67,1.189),IRON,8,Y))
asset('receiver','Air receiver',receiver,[receiver],receiver)
engine = fit('Engine',box('Crankcase',(1.764,1.224,1.483),(0,0,1.053),WINE),
             drum('Stack',.385,1.071,(.46,0,2.273),IRON,10,taper=1.213),
             drum('Lip',.543,.146,(.46,0,2.81),BRASS,10),
             drum('Shaft',.23,.777,(0,-.647,1.042),STEEL,8,Y),
             cog(16,1.35).at(0,-.796,1.042,Y),pipe(1.37).at(-.489,0,1.775))
asset('compressor','Steam compressor',fit('Compressor',sled,engine),[sled,engine],engine)
# A single moving tool. The striking face follows the head, not the handle.
grip = fit('Sledge shaft',drum('Hickory',.063,1.088,(0,0,.371),OAK,10),
           drum('Grip',.074,.34,(0,0,0),LEATHER,10),
           drum('Grip ferrule',.086,.034,(0,0,-.163),BRASS,8).row(2,z=.326))
head = fit('Head',box('Hammer block',(.429,.211,.207),(0,0,.881),IRON),
           drum('Collar',.211,.117,(0,0,1.008),COPPER,8),
           box('Binding',(.066,.22,.216),(-.125,0,.881),BRASS).row(2,x=.25))
face = box('Striking face',(.065,.236,.227),(.239,0,.881),STEEL)
asset('hammer','Boilermaker hammer',fit('Hammer',grip,head,face),[grip,head],hit=face)

def clock():
    return fit('Station clock',drum('Bezel',2.52,.243,(0,0,0),BRASS,24),
               drum('Enamel',2.256,.065,(0,0,.131),CREAM,24),
               box('Minute',(.018,.089,.023),(0,1.015,.169),IRON).ring(12,phase=PI/12),
               box('Hour',(.047,.221,.032),(0,.95,.171),TEAL).ring(12),
               box('Hour hand',(.057,.752,.055),(0,.273,.207),IRON).at(rot=(0,0,1.09)),
               box('Minute hand',(.033,1.041,.051),(0,.384,.267),WINE).at(rot=(0,0,-.851)),
               drum('Boss',.197,.141,(0,0,.261),BRASS,10))


timepiece = clock()
asset('clock','Regulator clock',timepiece)
louvres = fit('Sound opening',box('Shadow',(1.971,.184,1.934),(0,0,0),IRON),
              box('Blade',(1.891,.165,.075),(0,-.093,-.772),OXIDE,(.38,0,0)).row(11,z=.151),
              box('Mullion',(.091,.118,1.931),(0,-.194,0),STONE))
shaft = fit('Clock tower',box('Masonry',(3.53,3.53,9),(0,0,4.5),SMUT,tile=1.42),
            box('Pier',(.399,.399,9.21),(1.72,1.72,4.605),BRICK,tile=1.42).ring(4),
            box('Course',(3.99,3.99,.186),(0,0,.203),STONE).row(4,z=2.92),
            entry().at(y=-1.821),louvres.at(0,-1.765,7.372).ring(4),
            drum('Inset',2.152,.125,(0,-1.772,4.571),IRON,24,Y).ring(4),
            cog(16,1.614).at(0,-1.838,4.571,Y).ring(4))
belfry = fit('Time gallery',box('Clock housing',(4,4,3.22),(0,0,10.631),BRICK,tile=1.42),
             timepiece.at(0,-2.083,10.68,Y).ring(4),
             box('Cornice',(4.323,4.323,.212),(0,0,9.113),STONE).row(2,z=3.107),
             box('Casing',(.312,.312,3.08),(1.911,1.911,10.684),STONE).ring(4),
             box('Steeple',(4.461,4.461,3.287),(0,0,13.964),SLATE,taper=.196,tile=1.3),
             drum('Lightning rod',.11,2.114,(0,0,16.498),BRASS,8,taper=.09),
             drum('Finial',.451,.398,(0,0,15.731),COPPER,10,taper=.68),
             box('Pinnacle',(.457,.457,1.186),(1.926,1.926,12.875),OXIDE,taper=.154).ring(4))


asset('clocktower','Brasswater Exchange',fit('Exchange',shaft,belfry),[shaft,belfry])
hall = fit('Engine hall',box('Wall',(8,4,5.891),(0,0,2.946),BRICK,tile=1.94),
           upper().at(-2,-2.012,3).row(2,x=4),shop().at(-2,-2.012),bay().at(2,-2.012),
           box('Loading shutter',(3.19,.176,2.619),(2,-2.175,1.313),TEAL),
           box('Shutter ribs',(3.23,.084,.063),(2,-2.28,.218),IRON).row(9,z=.279),
           upper().at(4,0,0,(0,0,PI/2)).row(2,z=3),
           upper().at(-4,0,0,(0,0,-PI/2)).row(2,z=3),
           upper().at(-2,2,0,(0,0,PI)).row(2,z=3).row(2,x=4))
ridge = fit('Sawtooth roof',box('Eaves',(8.409,4.437,.224),(0,0,6.046),TEAL),
            box('Skylight',(.143,4.157,1.179),(-3.865,0,6.691),LAMP).row(4,x=2),
            box('Pitch',(2.328,4.29,.168),(-2.906,0,6.697),OXIDE,(0,.532,0)).row(4,x=2),
            box('Ridge cap',(.196,4.362,.154),(-3.873,0,7.268),COPPER).row(4,x=2))
flue = chimney.at(2.612,3.26)
asset('works','Canal engine works',fit('Works',hall,ridge,flue),[hall,ridge,flue])
unknown = set(spec.get('overrides',{})) - {'townhouse','emporium','beacon','sash'}
if unknown:
    raise ValueError('Unknown family: '+str(unknown))
print(json.dumps(kit))
