export type CropCategory =
  | 'Hojas verdes'
  | 'Aromáticas y hierbas'
  | 'Frutos'
  | 'Brotes y microgreens';

export interface CropCatalogItem {
  nombre: string;
  categoria: CropCategory;
  diasCosechaMin: number;
  diasCosechaMax: number;
  fotoperiodoSugerido: string;
  temperaturaSugerida: string;
}

export const CROP_CATEGORIES: readonly CropCategory[] = [
  'Hojas verdes',
  'Aromáticas y hierbas',
  'Frutos',
  'Brotes y microgreens',
] as const;

export const CROP_CATALOG: readonly CropCatalogItem[] = [
  // Hojas verdes
  {
    nombre: 'Lechuga hidropónica',
    categoria: 'Hojas verdes',
    diasCosechaMin: 35,
    diasCosechaMax: 45,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–22 °C',
  },
  {
    nombre: 'Espinaca',
    categoria: 'Hojas verdes',
    diasCosechaMin: 30,
    diasCosechaMax: 42,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–20 °C',
  },
  {
    nombre: 'Rúcula',
    categoria: 'Hojas verdes',
    diasCosechaMin: 25,
    diasCosechaMax: 35,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
  },
  {
    nombre: 'Acelga',
    categoria: 'Hojas verdes',
    diasCosechaMin: 45,
    diasCosechaMax: 60,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
  },
  {
    nombre: 'Kale',
    categoria: 'Hojas verdes',
    diasCosechaMin: 50,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '15–21 °C',
  },
  {
    nombre: 'Berro',
    categoria: 'Hojas verdes',
    diasCosechaMin: 25,
    diasCosechaMax: 35,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '15–20 °C',
  },

  // Aromáticas y hierbas
  {
    nombre: 'Albahaca',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 30,
    diasCosechaMax: 45,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '20–26 °C',
  },
  {
    nombre: 'Cilantro',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 35,
    diasCosechaMax: 50,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '17–22 °C',
  },
  {
    nombre: 'Perejil',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 55,
    diasCosechaMax: 75,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '18–23 °C',
  },
  {
    nombre: 'Menta',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 40,
    diasCosechaMax: 55,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–24 °C',
  },
  {
    nombre: 'Romero',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 70,
    diasCosechaMax: 90,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–25 °C',
  },
  {
    nombre: 'Orégano',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 45,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–25 °C',
  },
  {
    nombre: 'Ciboulette',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 45,
    diasCosechaMax: 60,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
  },

  // Frutos
  {
    nombre: 'Tomate cherry',
    categoria: 'Frutos',
    diasCosechaMin: 65,
    diasCosechaMax: 80,
    fotoperiodoSugerido: '14–18 h/día',
    temperaturaSugerida: '20–26 °C',
  },
  {
    nombre: 'Tomate bola',
    categoria: 'Frutos',
    diasCosechaMin: 75,
    diasCosechaMax: 95,
    fotoperiodoSugerido: '14–18 h/día',
    temperaturaSugerida: '20–26 °C',
  },
  {
    nombre: 'Frutilla',
    categoria: 'Frutos',
    diasCosechaMin: 60,
    diasCosechaMax: 85,
    fotoperiodoSugerido: '12–16 h/día',
    temperaturaSugerida: '16–22 °C',
  },
  {
    nombre: 'Pimiento',
    categoria: 'Frutos',
    diasCosechaMin: 70,
    diasCosechaMax: 90,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '21–27 °C',
  },
  {
    nombre: 'Pepino',
    categoria: 'Frutos',
    diasCosechaMin: 50,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '21–26 °C',
  },

  // Brotes y microgreens
  {
    nombre: 'Microgreens de rábano',
    categoria: 'Brotes y microgreens',
    diasCosechaMin: 7,
    diasCosechaMax: 12,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '18–22 °C',
  },
  {
    nombre: 'Brotes de brócoli',
    categoria: 'Brotes y microgreens',
    diasCosechaMin: 8,
    diasCosechaMax: 14,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '18–22 °C',
  },
  {
    nombre: 'Brotes de girasol',
    categoria: 'Brotes y microgreens',
    diasCosechaMin: 8,
    diasCosechaMax: 12,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '19–23 °C',
  },
];

export function findCropByName(nombre: string): CropCatalogItem | undefined {
  const normalized = nombre.trim().toLowerCase();
  if (!normalized) return undefined;
  return CROP_CATALOG.find((item) => item.nombre.toLowerCase() === normalized);
}

function parseIsoDateUtc(dateStr: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return null;
  const ms = Date.parse(`${dateStr.trim()}T00:00:00.000Z`);
  return Number.isNaN(ms) ? null : ms;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function computeHarvestEstimate(
  crop: CropCatalogItem,
  fechaSiembra: string,
): { minDateLabel: string; maxDateLabel: string } | null {
  const startMs = parseIsoDateUtc(fechaSiembra);
  if (startMs === null) return null;

  const formatter = new Intl.DateTimeFormat('es-CL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const minDateLabel = formatter.format(new Date(startMs + crop.diasCosechaMin * DAY_MS));
  const maxDateLabel = formatter.format(new Date(startMs + crop.diasCosechaMax * DAY_MS));
  return { minDateLabel, maxDateLabel };
}

export function computeCropProgress(
  nombrePlanta: string,
  fechaSiembra: string,
  estado: string,
  nowMs = Date.now(),
): { label: string; isNearHarvest: boolean } | null {
  if (estado === 'Inactivo') return null;
  const crop = findCropByName(nombrePlanta);
  if (!crop) return null;

  const startMs = parseIsoDateUtc(fechaSiembra);
  if (startMs === null) return null;

  const elapsedDays = Math.max(0, Math.floor((nowMs - startMs) / DAY_MS));
  if (elapsedDays >= crop.diasCosechaMin || estado === 'En cosecha') {
    return { label: 'Próximo a cosecha', isNearHarvest: true };
  }

  return {
    label: `Día ${elapsedDays} de ${crop.diasCosechaMax}`,
    isNearHarvest: false,
  };
}
