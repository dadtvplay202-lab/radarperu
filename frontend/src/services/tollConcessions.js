/**
 * Catálogo oficial de centrales de emergencia, auxilio vial y grúa 24h
 * de las principales concesionarias de carreteras y peajes del Perú.
 */

export const TOLL_CONCESSIONS = [
  {
    id: 'norvial',
    name: 'NORVIAL (Red Vial N°5)',
    corridor: 'Panamericana Norte: Ancón – Huacho – Pativilca',
    patterns: [/norvial/i, /red vial\s*n?[°º]?\s*5/i, /serpent[ií]n/i, /variante.*pasamayo/i, /el para[ií]so/i, /fortaleza/i, /huacho/i, /chancay/i, /anc[oó]n/i],
    phones: [
      { label: '(01) 552-0229', tel: '+5115520229' },
      { label: '997-543-792', tel: '+51997543792' },
      { label: '998-358-632', tel: '+51998358632' },
    ],
    freeTow: true,
  },
  {
    id: 'lima_expresa',
    name: 'LIMA EXPRESA',
    corridor: 'Vía de Evitamiento y Vía Expresa Línea Amarilla',
    patterns: [/lima\s*expresa/i, /l[ií]nea\s*amarilla/i, /evitamiento/i, /monterrico/i, /separadora/i, /santa anita/i, /rami[r]o prial/i, /hu[aá]nuco/i, /estadio/i, /palmeras/i],
    phones: [{ label: '0800-20080', tel: '080020080' }],
    freeTow: true,
  },
  {
    id: 'rutas_de_lima',
    name: 'Rutas de Lima',
    corridor: 'Panamericana Sur (Lima – Pucusana) y Norte urbano',
    patterns: [/rutas\s*de\s*lima/i, /villa\b/i, /punta negra/i, /san bartolo/i, /pucusana/i, /chill[oó]n/i, /arambur/i, /huaylas/i, /conch[aá]n/i, /arica/i],
    phones: [
      { label: '0800-44192', tel: '080044192' },
      { label: '(01) 217-4290', tel: '+5112174290' },
    ],
    freeTow: true,
  },
  {
    id: 'coviperu',
    name: 'COVIPERÚ (Red Vial N°6)',
    corridor: 'Panamericana Sur: Pucusana – Cañete – Chincha – Ica',
    patterns: [/coviper[uú]/i, /red vial\s*n?[°º]?\s*6/i, /chilca/i, /jahuay/i, /ica\b/i, /villacur[ií]/i, /chincha/i, /ca[nñ]ete/i],
    phones: [
      { label: '0800-00588', tel: '080000588' },
      { label: '993-566-666', tel: '+51993566666' },
    ],
    whatsapp: '51993566666',
    freeTow: true,
  },
  {
    id: 'deviandes',
    name: 'Deviandes (Carretera Central)',
    corridor: 'Ñaña – Corcona – Ticlio – La Oroya – Huancayo / Pasco',
    patterns: [/deviandes/i, /carretera central/i, /corcona/i, /casaracra/i, /quiulla/i, /ticlio/i, /oroya/i, /huancayo/i],
    phones: [
      { label: '(01) 719-9911', tel: '+5117199911' },
      { label: '951-504-911', tel: '+51951504911' },
      { label: '965-401-911', tel: '+51965401911' },
    ],
    freeTow: true,
  },
  {
    id: 'aunor',
    name: 'Autopista del Norte (AUNOR)',
    corridor: 'Red Vial N°4: Pativilca – Huarmey – Casma – Chimbote – Trujillo',
    patterns: [/aunor/i, /autopista del norte/i, /red vial\s*n?[°º]?\s*4/i, /huarmey/i, /vesique/i, /vir[uú]/i, /pativilca/i, /casma/i, /chimbote/i],
    phones: [
      { label: '(043) 604-014', tel: '+5143604014' },
      { label: '999-216-057', tel: '+51999216057' },
      { label: '987-947-810', tel: '+51987947810' },
    ],
    freeTow: true,
  },
  {
    id: 'covisol',
    name: 'COVISOL (Autopista del Sol)',
    corridor: 'Trujillo – Chicama – Pacanguilla – Chiclayo – Sullana',
    patterns: [/covisol/i, /autopista del sol/i, /chicama/i, /pacanguilla/i, /m[oó]rrope/i, /bay[oó]var/i, /sullana/i, /chiclayo/i],
    phones: [{ label: '950-259-000', tel: '+51950259000' }],
    freeTow: true,
  },
  {
    id: 'iirsa_norte',
    name: 'IIRSA Norte',
    corridor: 'Paita – Piura – Olmos – Bagua – Tarapoto – Yurimaguas',
    patterns: [/iirsa\s*norte/i, /paita/i, /olmos/i, /pomahuaca/i, /aguas claras/i, /moyobamba/i, /tarapoto/i, /yurimaguas/i],
    phones: [
      { label: '0800-00369', tel: '080000369' },
      { label: '989-008-811', tel: '+51989008811' },
      { label: '(073) 323-204', tel: '+5173323204' },
    ],
    freeTow: true,
  },
  {
    id: 'covisur',
    name: 'COVISUR',
    corridor: 'Arequipa – Matarani – Juliaca – Puno – Desaguadero',
    patterns: [/covisur/i, /matarani/i, /patahuasi/i, /santa luc[ií]a/i, /ilave/i, /caracoto/i, /puno\b/i],
    phones: [
      { label: '(054) 493-111', tel: '+5154493111' },
      { label: '(054) 493-039', tel: '+5154493039' },
    ],
    freeTow: true,
  },
  {
    id: 'covinca',
    name: 'COVINCA',
    corridor: 'Panamericana Sur: Arequipa – Moquegua – Tacna',
    patterns: [/covinca/i, /montalvo/i, /tomasiri/i, /camana/i, /caman[aá]/i, /at[ií]co/i, /moquegua/i, /tacna\b/i],
    phones: [
      { label: '932-122-660', tel: '+51932122660' },
      { label: '(01) 519-1111', tel: '+5115191111' },
    ],
    freeTow: true,
  },
  {
    id: 'survial',
    name: 'SURVIAL (IIRSA Sur Tramo 1)',
    corridor: 'San Juan de Marcona – Nazca – Chalhuanca – Abancay – Cusco',
    patterns: [/survial/i, /tramo\s*1/i, /marcona/i, /pampamarca/i, /pichirhua/i, /casinchihua/i, /abancay/i, /nazca/i],
    phones: [
      { label: '(01) 719-9875', tel: '+5117199875' },
      { label: '984-102-700', tel: '+51984102700' },
      { label: '959-969-055', tel: '+51959969055' },
    ],
    freeTow: true,
  },
  {
    id: 'iirsa_sur',
    name: 'IIRSA Sur (Tramos 2, 3 y 4)',
    corridor: 'Urcos – Inambari – Puerto Maldonado – Azángaro',
    patterns: [/iirsa\s*sur/i, /urcos/i, /inambari/i, /puerto maldonado/i, /madre de dios/i, /macusani/i, /az[aá]ngaro/i],
    phones: [
      { label: '(01) 221-2141', tel: '+5112212141' },
      { label: '989-159-513', tel: '+51989159513' },
    ],
    freeTow: true,
  },
  {
    id: 'sierra_norte',
    name: 'Convial Sierra Norte',
    corridor: 'Ciudad de Dios – Cajamarca – Chota – Chiple',
    patterns: [/sierra\s*norte/i, /convial/i, /ciudad de dios/i, /cajamarca/i, /chota/i, /chiple/i, /tembladera/i],
    phones: [
      { label: '(076) 480-102', tel: '+5176480102' },
      { label: '977-195-033', tel: '+51977195033' },
    ],
    freeTow: true,
  },
];

const DEFAULT_HIGHWAY_AID = {
  id: 'provias_pnp',
  name: 'Policía de Carreteras / Provías',
  corridor: 'Red Vial Nacional del Perú',
  phones: [{ label: '110 Carreteras', tel: '110' }],
  freeTow: false,
};

/**
 * Identifica la concesionaria y teléfonos de auxilio vial / grúa 24h de un peaje.
 */
export function resolveTollAssistance(radar) {
  if (!radar) return DEFAULT_HIGHWAY_AID;
  const text = `${radar.title || ''} ${radar.description || ''} ${radar.road_name || ''} ${radar.department || ''}`;
  for (const c of TOLL_CONCESSIONS) {
    if (c.patterns.some((rx) => rx.test(text))) {
      return c;
    }
  }
  return DEFAULT_HIGHWAY_AID;
}
