import type { DataId, LayerDef, Variant } from '../contract';
import { palettes as p } from './palettes';

const chlorophyll = (id: string, data: DataId, es: string, en: string): Variant => ({
  id,
  label: { es, en },
  data,
  band: 'chl',
  range: [0.1, 20],
  scale: 'log',
  palette: [...p.bloom],
  unit: 'mg/m³',
  unitGroup: 'none',
  digits: 2,
  ticks: [0.1, 0.3, 1, 3, 10, 20],
});

const satellite = (id: 'pace' | 'viirs' | 'olci', name: string, sensor: string, es: string, en: string): LayerDef => ({
  id,
  group: 'satellite',
  name: { es: name, en: name },
  hint: { es: `Clorofila vista por ${sensor}. Las nubes dejan huecos.`, en: `Chlorophyll seen by ${sensor}. Clouds leave gaps.` },
  about: { es, en },
  source: 'NASA Ocean Biology Processing Group',
  maxAge: 3,
  variants: [
    chlorophyll('d3', `${id}3` as DataId, '3 días', '3 days'),
    chlorophyll('d1', id, 'Del día', 'Single day'),
  ],
});

export const layers: LayerDef[] = [
  {
    id: 'cur',
    group: 'now',
    name: { es: 'Corrientes', en: 'Currents' },
    hint: { es: 'Velocidad y dirección del agua en superficie.', en: 'Speed and direction of the surface water.' },
    about: {
      es: 'Corriente geostrófica calculada con la altura del mar que miden los satélites. No incluye marea, viento ni oleaje: cerca de la costa y sobre la plataforma la corriente real puede ser muy distinta.',
      en: 'Geostrophic current derived from satellite sea level. It leaves out tides, wind and waves: near the coast and over the shelf the real current can be very different.',
    },
    source: 'Copernicus Marine · DUACS',
    maxAge: 3,
    variants: [
      {
        id: 'speed', label: { es: 'Velocidad', en: 'Speed' }, data: 'cur', band: 'speed', range: [0, 1.2], scale: 'lin',
        palette: [...p.stream], unit: 'm/s', unitGroup: 'speed', digits: 2, ticks: [0, 0.3, 0.6, 0.9, 1.2],
      },
    ],
  },
  {
    id: 'adt',
    group: 'now',
    name: { es: 'Altura del mar', en: 'Sea level' },
    hint: { es: 'Lomas y valles del océano: ordenan las corrientes y los remolinos.', en: 'Hills and valleys of the ocean: they shape currents and eddies.' },
    about: {
      es: 'Topografía dinámica absoluta de los altímetros. La topografía media es la CNES-CLS18, porque la que trae el producto tiene un escalón artificial sobre la plataforma cerca de 40°S 58°O.',
      en: 'Absolute dynamic topography from altimeters. The mean topography is CNES-CLS18, because the one shipped with the product has an artificial step on the shelf near 40°S 58°W.',
    },
    source: 'Copernicus Marine · DUACS + CNES-CLS18',
    maxAge: 3,
    variants: [
      {
        id: 'adt', label: { es: 'Altura', en: 'Height' }, data: 'adt', band: 'adt', range: [-0.6, 0.9], scale: 'lin',
        palette: [...p.balance], unit: 'm', unitGroup: 'height', digits: 2, ticks: [-0.6, -0.3, 0, 0.3, 0.6, 0.9],
      },
    ],
  },
  {
    id: 'sst',
    group: 'now',
    name: { es: 'Temperatura', en: 'Temperature' },
    hint: { es: 'Temperatura del agua en superficie, sin huecos por nubes.', en: 'Sea surface temperature, with no cloud gaps.' },
    about: {
      es: 'Análisis diario OSTIA, que combina satélites y mediciones en el mar. Donde hubo nubes el valor es una estimación.',
      en: 'Daily OSTIA analysis, combining satellites and measurements at sea. Under clouds the value is an estimate.',
    },
    source: 'Copernicus Marine · OSTIA (Met Office)',
    maxAge: 4,
    variants: [
      {
        id: 'sst', label: { es: 'Temperatura', en: 'Temperature' }, data: 'sst', band: 'sst', range: [0, 26], scale: 'lin',
        palette: [...p.thermal], unit: '°C', unitGroup: 'temp', digits: 1, ticks: [0, 5, 10, 15, 20, 25],
      },
    ],
  },
  {
    id: 'sss',
    group: 'now',
    name: { es: 'Salinidad', en: 'Salinity' },
    hint: { es: 'Agua más dulce o más salada en superficie.', en: 'Fresher or saltier water at the surface.' },
    about: {
      es: 'Combina satélites y mediciones en el mar con resolución baja. Se publica con cerca de una semana de atraso.',
      en: 'Combines satellites and measurements at sea at coarse resolution. It is published about a week late.',
    },
    source: 'Copernicus Marine · Multiobs',
    maxAge: 12,
    variants: [
      {
        id: 'sss', label: { es: 'Salinidad', en: 'Salinity' }, data: 'sss', band: 'sss', range: [32, 36.5], scale: 'lin',
        palette: [...p.haline], unit: 'PSU', unitGroup: 'none', digits: 2, ticks: [32, 33, 34, 35, 36],
      },
    ],
  },
  {
    id: 'chl',
    group: 'now',
    name: { es: 'Clorofila', en: 'Chlorophyll' },
    hint: { es: 'Cuánto fitoplancton hay. Mapa completo, con huecos rellenados.', en: 'How much phytoplankton there is. Complete map, gaps filled in.' },
    about: {
      es: 'Combina varios satélites y rellena las nubes con un método estadístico. Para ver solo lo medido, usá las capas satelitales.',
      en: 'Merges several satellites and fills clouds statistically. To see only what was measured, use the satellite layers.',
    },
    source: 'Copernicus Marine · GlobColour',
    maxAge: 4,
    variants: [chlorophyll('chl', 'chl', 'Clorofila', 'Chlorophyll')],
  },
  satellite(
    'pace', 'PACE', 'PACE',
    'Sensor OCI del satélite PACE de la NASA, a 1 km. El mapa de 3 días promedia lo que se vio entre nubes. Las floraciones de cocolitofóridos, frecuentes en la plataforma en verano, quedan sin dato porque alteran la medición.',
    "OCI sensor on NASA's PACE satellite, at 1 km. The 3-day map averages what was seen between clouds. Coccolithophore blooms, common on the shelf in summer, are left blank because they distort the reading.",
  ),
  satellite(
    'viirs', 'VIIRS', 'VIIRS (NOAA-20 y 21)',
    'Sensores VIIRS de los satélites NOAA-20 y NOAA-21, a 750 m. Son los que pasan más veces por día. El mapa de 3 días promedia lo que se vio entre nubes.',
    'VIIRS sensors on the NOAA-20 and NOAA-21 satellites, at 750 m. They pass over most often. The 3-day map averages what was seen between clouds.',
  ),
  satellite(
    'olci', 'Sentinel-3', 'Sentinel-3 A y B',
    'Sensores OLCI de los satélites europeos Sentinel-3A y 3B, a 1 km, procesados por la NASA. El mapa de 3 días promedia lo que se vio entre nubes.',
    'OLCI sensors on the European Sentinel-3A and 3B satellites, at 1 km, processed by NASA. The 3-day map averages what was seen between clouds.',
  ),
  {
    id: 'intr',
    group: 'transport',
    name: { es: 'Ingreso a plataforma', en: 'Shelf intrusions' },
    hint: { es: 'Agua que hoy está en la plataforma y vino de mar abierto.', en: 'Water now on the shelf that came from the open ocean.' },
    about: {
      es: 'Seguimos el agua 15 días hacia atrás con las corrientes. Se colorea la que hoy está a menos de 200 m de profundidad y antes estuvo del otro lado de la isobata: hace cuántos días cruzó y por dónde. Es agua de mar abierto entrando a la plataforma; al sur de unos 38°S viene sobre todo de la corriente de Malvinas.',
      en: 'We trace the water back 15 days with the currents. Coloured water is now shallower than 200 m and was earlier beyond that isobath: how many days ago it crossed, and where. It is open-ocean water entering the shelf; south of about 38°S it mostly comes from the Malvinas Current.',
    },
    source: 'SPASSO · CIMA',
    maxAge: 3,
    variants: [
      {
        id: 't', label: { es: 'Hace cuánto', en: 'How long ago' }, data: 'intr', band: 't', range: [0, 15], scale: 'lin',
        palette: [...p.age], unit: 'd', unitGroup: 'none', digits: 0, ticks: [0, 5, 10, 15],
      },
      {
        id: 'lat', label: { es: 'Latitud de cruce', en: 'Crossing latitude' }, data: 'intr', band: 'lat', range: [-57, -35], scale: 'lin',
        palette: [...p.haline], unit: '°', unitGroup: 'none', digits: 1, ticks: [-55, -50, -45, -40, -35],
      },
      {
        id: 'lon', label: { es: 'Longitud de cruce', en: 'Crossing longitude' }, data: 'intr', band: 'lon', range: [-68, -52], scale: 'lin',
        palette: [...p.haline], unit: '°', unitGroup: 'none', digits: 1, ticks: [-68, -64, -60, -56, -52],
      },
    ],
  },
  {
    id: 'adv',
    group: 'transport',
    name: { es: 'Origen del agua', en: 'Water origin' },
    hint: { es: 'Cuántos grados se movió el agua en 15 días.', en: 'How many degrees the water moved in 15 days.' },
    about: {
      es: 'Diferencia entre la posición de hoy y la de hace 15 días. Norte–sur: positivo si el agua avanzó hacia el norte. Este–oeste: positivo si avanzó hacia el este. Los bordes nítidos marcan aguas de origen distinto.',
      en: 'Difference between today’s position and the one 15 days ago. North–south: positive if the water moved north. East–west: positive if it moved east. Sharp edges separate waters of different origin.',
    },
    source: 'SPASSO · CIMA',
    maxAge: 3,
    variants: [
      {
        id: 'lat', label: { es: 'Norte–sur', en: 'North–south' }, data: 'adv', band: 'lat', range: [-5, 5], scale: 'lin',
        palette: [...p.balance], unit: '°', unitGroup: 'none', digits: 1, ticks: [-5, -2.5, 0, 2.5, 5],
      },
      {
        id: 'lon', label: { es: 'Este–oeste', en: 'East–west' }, data: 'adv', band: 'lon', range: [-5, 5], scale: 'lin',
        palette: [...p.balance], unit: '°', unitGroup: 'none', digits: 1, ticks: [-5, -2.5, 0, 2.5, 5],
      },
    ],
  },
  {
    id: 'ftle',
    group: 'transport',
    name: { es: 'Frentes de transporte', en: 'Transport fronts' },
    hint: { es: 'Líneas donde se junta agua de lugares distintos.', en: 'Lines where water from different places meets.' },
    about: {
      es: 'Exponente de Lyapunov a 15 días (FTLE). Las crestas marcan dónde convergen aguas que estaban separadas: suelen coincidir con frentes y filamentos.',
      en: '15-day Lyapunov exponent (FTLE). Ridges show where once-separate waters converge: they often match fronts and filaments.',
    },
    source: 'SPASSO · CIMA',
    maxAge: 3,
    variants: [
      {
        id: 'ftle', label: { es: 'FTLE', en: 'FTLE' }, data: 'ftle', band: 'ftle', range: [0, 0.25], scale: 'lin',
        palette: [...p.ridge], unit: '1/d', unitGroup: 'none', digits: 2, ticks: [0, 0.05, 0.1, 0.15, 0.2, 0.25],
      },
    ],
  },
  {
    id: 'ret',
    group: 'eddies',
    name: { es: 'Retención', en: 'Retention' },
    hint: { es: 'Días que el agua lleva atrapada en un remolino.', en: 'Days the water has been trapped in an eddy.' },
    about: {
      es: 'Días seguidos, hacia atrás, en que el agua se mantuvo en una zona dominada por la rotación. Los núcleos altos son remolinos que retienen agua.',
      en: 'Consecutive days, going back, that the water stayed where rotation dominates. High cores are eddies holding their water.',
    },
    source: 'SPASSO · CIMA',
    maxAge: 3,
    variants: [
      {
        id: 'ret', label: { es: 'Retención', en: 'Retention' }, data: 'ret', band: 'ret', range: [0, 15], scale: 'lin',
        palette: [...p.ridge], unit: 'd', unitGroup: 'none', digits: 0, ticks: [0, 5, 10, 15],
      },
    ],
  },
  {
    id: 'ow',
    group: 'eddies',
    name: { es: 'Rotación', en: 'Rotation' },
    hint: { es: 'Azul: el agua gira. Rojo: se estira.', en: 'Blue: water spins. Red: it stretches.' },
    about: {
      es: 'Parámetro de Okubo-Weiss. Negativo en el centro de los remolinos, positivo en los bordes y frentes.',
      en: 'Okubo-Weiss parameter. Negative in eddy cores, positive along edges and fronts.',
    },
    source: 'SPASSO · CIMA',
    maxAge: 3,
    variants: [
      {
        id: 'ow', label: { es: 'Okubo-Weiss', en: 'Okubo-Weiss' }, data: 'ow', band: 'ow', range: [-0.4, 0.4], scale: 'lin',
        palette: [...p.balance], unit: '1/d²', unitGroup: 'none', digits: 2, ticks: [-0.4, -0.2, 0, 0.2, 0.4],
      },
    ],
  },
  {
    id: 'ke',
    group: 'eddies',
    name: { es: 'Energía', en: 'Energy' },
    hint: { es: 'Dónde está la corriente más intensa.', en: 'Where the flow is most energetic.' },
    about: {
      es: 'Suma de los cuadrados de las dos componentes de la corriente, como la calcula SPASSO.',
      en: 'Sum of the squares of both current components, as computed by SPASSO.',
    },
    source: 'SPASSO · CIMA',
    maxAge: 3,
    variants: [
      {
        id: 'ke', label: { es: 'Energía', en: 'Energy' }, data: 'ke', band: 'ke', range: [0, 4000], scale: 'lin',
        palette: [...p.ridge], unit: 'cm²/s²', unitGroup: 'none', digits: 0, ticks: [0, 1000, 2000, 3000, 4000],
      },
    ],
  },
  {
    id: 'depth',
    group: 'bottom',
    name: { es: 'Profundidad', en: 'Depth' },
    hint: { es: 'Relieve del fondo. No sirve para navegar.', en: 'Sea floor relief. Not for navigation.' },
    about: {
      es: 'Grilla GEBCO 2026 reducida a unos 5 km. No muestra bajos, restingas ni peligros: para navegar usá la carta náutica oficial.',
      en: 'GEBCO 2026 grid reduced to about 5 km. It does not show shoals, reefs or hazards: use the official nautical chart to navigate.',
    },
    source: 'GEBCO 2026',
    maxAge: 0,
    variants: [
      {
        id: 'depth', label: { es: 'Profundidad', en: 'Depth' }, data: 'bathy', band: 'depth', range: [0, 6500], scale: 'l20',
        palette: [...p.deep], unit: 'm', unitGroup: 'depth', digits: 0, ticks: [0, 50, 200, 1000, 6000],
      },
    ],
  },
];

export const layerById = (id: string): LayerDef | undefined => layers.find((l) => l.id === id);
