import type { TipoVariable } from '../types/domain';

export type CropCategory =
  | 'Hojas verdes'
  | 'Aromáticas y hierbas'
  | 'Frutos'
  | 'Brotes y microgreens'
  | 'Raíces y bulbos'
  | 'Flores comestibles';

export interface SuggestedThresholdRange {
  min: number;
  max: number;
}

export interface CropCatalogItem {
  nombre: string;
  categoria: CropCategory;
  diasCosechaMin: number;
  diasCosechaMax: number;
  fotoperiodoSugerido: string;
  temperaturaSugerida: string;
  dpv_optimo?: { min: number; max: number };
  umbralesSugeridos: Partial<Record<TipoVariable, SuggestedThresholdRange>>;
}

export const CROP_CATEGORIES: readonly CropCategory[] = [
  'Hojas verdes',
  'Aromáticas y hierbas',
  'Frutos',
  'Brotes y microgreens',
  'Raíces y bulbos',
  'Flores comestibles',
] as const;

export const CROP_CATALOG: readonly CropCatalogItem[] = [
  // Hojas verdes (6 existentes + 8 nuevas = 14)
  {
    nombre: 'Lechuga hidropónica',
    categoria: 'Hojas verdes',
    diasCosechaMin: 35,
    diasCosechaMax: 45,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–22 °C',
    dpv_optimo: { min: 0.7, max: 1.1 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 22 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 560, max: 840 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Lechuga romana',
    categoria: 'Hojas verdes',
    diasCosechaMin: 40,
    diasCosechaMax: 55,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '17–22 °C',
    dpv_optimo: { min: 0.7, max: 1.1 },
    umbralesSugeridos: {
      temperatura: { min: 17, max: 22 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 650, max: 950 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Lechuga mantecosa',
    categoria: 'Hojas verdes',
    diasCosechaMin: 35,
    diasCosechaMax: 48,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '16–21 °C',
    dpv_optimo: { min: 0.65, max: 1.05 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 21 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 560, max: 840 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Lechuga lollo rosso',
    categoria: 'Hojas verdes',
    diasCosechaMin: 35,
    diasCosechaMax: 50,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '16–21 °C',
    dpv_optimo: { min: 0.7, max: 1.1 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 21 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 600, max: 900 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Espinaca',
    categoria: 'Hojas verdes',
    diasCosechaMin: 30,
    diasCosechaMax: 42,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–20 °C',
    dpv_optimo: { min: 0.6, max: 1.0 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 20 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 900, max: 1300 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Rúcula',
    categoria: 'Hojas verdes',
    diasCosechaMin: 25,
    diasCosechaMax: 35,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.7, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 650, max: 1000 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Acelga',
    categoria: 'Hojas verdes',
    diasCosechaMin: 45,
    diasCosechaMax: 60,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 900, max: 1250 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Kale',
    categoria: 'Hojas verdes',
    diasCosechaMin: 50,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '15–21 °C',
    dpv_optimo: { min: 0.7, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 15, max: 21 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 950, max: 1350 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Berro',
    categoria: 'Hojas verdes',
    diasCosechaMin: 25,
    diasCosechaMax: 35,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '15–20 °C',
    dpv_optimo: { min: 0.5, max: 0.9 },
    umbralesSugeridos: {
      temperatura: { min: 15, max: 20 },
      humedad: { min: 65, max: 85 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 500, max: 850 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Mizuna',
    categoria: 'Hojas verdes',
    diasCosechaMin: 28,
    diasCosechaMax: 40,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.7, max: 1.1 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 650, max: 1000 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Tatsoi',
    categoria: 'Hojas verdes',
    diasCosechaMin: 30,
    diasCosechaMax: 45,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '15–21 °C',
    dpv_optimo: { min: 0.65, max: 1.05 },
    umbralesSugeridos: {
      temperatura: { min: 15, max: 21 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 700, max: 1050 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Pak choi / Bok choy',
    categoria: 'Hojas verdes',
    diasCosechaMin: 35,
    diasCosechaMax: 50,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.7, max: 1.1 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 800, max: 1200 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Mostaza roja',
    categoria: 'Hojas verdes',
    diasCosechaMin: 28,
    diasCosechaMax: 40,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.7, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 700, max: 1100 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Endivia',
    categoria: 'Hojas verdes',
    diasCosechaMin: 45,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '15–20 °C',
    dpv_optimo: { min: 0.65, max: 1.05 },
    umbralesSugeridos: {
      temperatura: { min: 15, max: 20 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 750, max: 1100 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },

  // Aromáticas y hierbas (7 existentes + 6 nuevas = 13)
  {
    nombre: 'Albahaca',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 30,
    diasCosechaMax: 45,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '20–26 °C',
    dpv_optimo: { min: 0.85, max: 1.25 },
    umbralesSugeridos: {
      temperatura: { min: 20, max: 26 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 700, max: 1120 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Albahaca genovesa',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 30,
    diasCosechaMax: 45,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '20–26 °C',
    dpv_optimo: { min: 0.85, max: 1.25 },
    umbralesSugeridos: {
      temperatura: { min: 20, max: 26 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 700, max: 1120 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Albahaca morada',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 35,
    diasCosechaMax: 50,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '20–26 °C',
    dpv_optimo: { min: 0.85, max: 1.25 },
    umbralesSugeridos: {
      temperatura: { min: 20, max: 26 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 700, max: 1100 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Cilantro',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 35,
    diasCosechaMax: 50,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '17–22 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 17, max: 22 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 650, max: 1050 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Perejil',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 55,
    diasCosechaMax: 75,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '18–23 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 23 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 700, max: 1100 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Menta',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 40,
    diasCosechaMax: 55,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–24 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 24 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 850, max: 1250 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Hierbabuena',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 38,
    diasCosechaMax: 52,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–24 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 24 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 800, max: 1200 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Romero',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 70,
    diasCosechaMax: 90,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–25 °C',
    dpv_optimo: { min: 0.9, max: 1.35 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 25 },
      humedad: { min: 45, max: 65 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 700, max: 1100 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Orégano',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 45,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–25 °C',
    dpv_optimo: { min: 0.9, max: 1.35 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 25 },
      humedad: { min: 45, max: 65 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 700, max: 1050 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Tomillo',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 55,
    diasCosechaMax: 75,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–24 °C',
    dpv_optimo: { min: 0.9, max: 1.35 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 24 },
      humedad: { min: 45, max: 65 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 650, max: 1000 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Eneldo',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 40,
    diasCosechaMax: 55,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '17–23 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 17, max: 23 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 650, max: 1000 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Salvia',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 60,
    diasCosechaMax: 80,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '18–24 °C',
    dpv_optimo: { min: 0.85, max: 1.3 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 24 },
      humedad: { min: 45, max: 65 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 700, max: 1050 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Ciboulette',
    categoria: 'Aromáticas y hierbas',
    diasCosechaMin: 45,
    diasCosechaMax: 60,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 750, max: 1150 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },

  // Frutos (5 existentes + 6 nuevos = 11)
  {
    nombre: 'Tomate cherry',
    categoria: 'Frutos',
    diasCosechaMin: 65,
    diasCosechaMax: 80,
    fotoperiodoSugerido: '14–18 h/día',
    temperaturaSugerida: '20–26 °C',
    dpv_optimo: { min: 0.8, max: 1.2 },
    umbralesSugeridos: {
      temperatura: { min: 20, max: 26 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 18 },
      nutrientes: { min: 1400, max: 2100 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Tomate bola',
    categoria: 'Frutos',
    diasCosechaMin: 75,
    diasCosechaMax: 95,
    fotoperiodoSugerido: '14–18 h/día',
    temperaturaSugerida: '20–26 °C',
    dpv_optimo: { min: 0.8, max: 1.2 },
    umbralesSugeridos: {
      temperatura: { min: 20, max: 26 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 18 },
      nutrientes: { min: 1500, max: 2200 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Tomate saladette',
    categoria: 'Frutos',
    diasCosechaMin: 70,
    diasCosechaMax: 90,
    fotoperiodoSugerido: '14–18 h/día',
    temperaturaSugerida: '20–26 °C',
    dpv_optimo: { min: 0.8, max: 1.2 },
    umbralesSugeridos: {
      temperatura: { min: 20, max: 26 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 18 },
      nutrientes: { min: 1450, max: 2150 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Frutilla',
    categoria: 'Frutos',
    diasCosechaMin: 60,
    diasCosechaMax: 85,
    fotoperiodoSugerido: '12–16 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.7, max: 1.05 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 60, max: 75 },
      fotoperiodo: { min: 12, max: 16 },
      nutrientes: { min: 900, max: 1400 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Pimiento',
    categoria: 'Frutos',
    diasCosechaMin: 70,
    diasCosechaMax: 90,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '21–27 °C',
    dpv_optimo: { min: 0.8, max: 1.2 },
    umbralesSugeridos: {
      temperatura: { min: 21, max: 27 },
      humedad: { min: 60, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 1200, max: 1800 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Pimiento morrón',
    categoria: 'Frutos',
    diasCosechaMin: 72,
    diasCosechaMax: 92,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '21–27 °C',
    dpv_optimo: { min: 0.8, max: 1.2 },
    umbralesSugeridos: {
      temperatura: { min: 21, max: 27 },
      humedad: { min: 60, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 1250, max: 1850 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Ají / Chile',
    categoria: 'Frutos',
    diasCosechaMin: 65,
    diasCosechaMax: 85,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '22–28 °C',
    dpv_optimo: { min: 0.85, max: 1.25 },
    umbralesSugeridos: {
      temperatura: { min: 22, max: 28 },
      humedad: { min: 55, max: 72 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 1200, max: 1750 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Pepino',
    categoria: 'Frutos',
    diasCosechaMin: 50,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '21–26 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 21, max: 26 },
      humedad: { min: 60, max: 80 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 1100, max: 1650 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Pepino europeo',
    categoria: 'Frutos',
    diasCosechaMin: 48,
    diasCosechaMax: 62,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '21–26 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 21, max: 26 },
      humedad: { min: 62, max: 80 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 1150, max: 1700 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Berenjena',
    categoria: 'Frutos',
    diasCosechaMin: 75,
    diasCosechaMax: 95,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '21–28 °C',
    dpv_optimo: { min: 0.85, max: 1.25 },
    umbralesSugeridos: {
      temperatura: { min: 21, max: 28 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 1350, max: 1950 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },
  {
    nombre: 'Calabacín',
    categoria: 'Frutos',
    diasCosechaMin: 45,
    diasCosechaMax: 60,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '20–26 °C',
    dpv_optimo: { min: 0.8, max: 1.2 },
    umbralesSugeridos: {
      temperatura: { min: 20, max: 26 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 1100, max: 1650 },
      nivel_reservorio: { min: 30, max: 95 },
    },
  },

  // Brotes y microgreens (3 existentes + 1 nuevo = 4)
  {
    nombre: 'Microgreens de rábano',
    categoria: 'Brotes y microgreens',
    diasCosechaMin: 7,
    diasCosechaMax: 12,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '18–22 °C',
    dpv_optimo: { min: 0.5, max: 0.85 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 22 },
      humedad: { min: 60, max: 80 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 250, max: 550 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Brotes de brócoli',
    categoria: 'Brotes y microgreens',
    diasCosechaMin: 8,
    diasCosechaMax: 14,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '18–22 °C',
    dpv_optimo: { min: 0.5, max: 0.85 },
    umbralesSugeridos: {
      temperatura: { min: 18, max: 22 },
      humedad: { min: 60, max: 80 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 250, max: 550 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Brotes de girasol',
    categoria: 'Brotes y microgreens',
    diasCosechaMin: 8,
    diasCosechaMax: 12,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '19–23 °C',
    dpv_optimo: { min: 0.55, max: 0.9 },
    umbralesSugeridos: {
      temperatura: { min: 19, max: 23 },
      humedad: { min: 60, max: 80 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 300, max: 600 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Brotes de arveja',
    categoria: 'Brotes y microgreens',
    diasCosechaMin: 10,
    diasCosechaMax: 14,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '17–21 °C',
    dpv_optimo: { min: 0.55, max: 0.9 },
    umbralesSugeridos: {
      temperatura: { min: 17, max: 21 },
      humedad: { min: 60, max: 78 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 300, max: 600 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },

  // Raíces y bulbos (3 nuevas)
  {
    nombre: 'Rabanito',
    categoria: 'Raíces y bulbos',
    diasCosechaMin: 22,
    diasCosechaMax: 32,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '15–20 °C',
    dpv_optimo: { min: 0.7, max: 1.1 },
    umbralesSugeridos: {
      temperatura: { min: 15, max: 20 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 700, max: 1050 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Cebolla de verdeo',
    categoria: 'Raíces y bulbos',
    diasCosechaMin: 40,
    diasCosechaMax: 55,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 750, max: 1150 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Betarraga baby',
    categoria: 'Raíces y bulbos',
    diasCosechaMin: 40,
    diasCosechaMax: 55,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 850, max: 1250 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },

  // Flores comestibles (2 nuevas)
  {
    nombre: 'Capuchina',
    categoria: 'Flores comestibles',
    diasCosechaMin: 40,
    diasCosechaMax: 55,
    fotoperiodoSugerido: '14–16 h/día',
    temperaturaSugerida: '16–22 °C',
    dpv_optimo: { min: 0.75, max: 1.15 },
    umbralesSugeridos: {
      temperatura: { min: 16, max: 22 },
      humedad: { min: 50, max: 70 },
      fotoperiodo: { min: 14, max: 16 },
      nutrientes: { min: 650, max: 1000 },
      nivel_reservorio: { min: 25, max: 95 },
    },
  },
  {
    nombre: 'Pensamiento comestible',
    categoria: 'Flores comestibles',
    diasCosechaMin: 45,
    diasCosechaMax: 65,
    fotoperiodoSugerido: '12–14 h/día',
    temperaturaSugerida: '14–20 °C',
    dpv_optimo: { min: 0.7, max: 1.1 },
    umbralesSugeridos: {
      temperatura: { min: 14, max: 20 },
      humedad: { min: 55, max: 75 },
      fotoperiodo: { min: 12, max: 14 },
      nutrientes: { min: 600, max: 950 },
      nivel_reservorio: { min: 25, max: 95 },
    },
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

function resolveCycleBounds(
  nombrePlanta: string,
  diasCiclo?: number,
): { minDays: number; maxDays: number } | null {
  if (typeof diasCiclo === 'number' && Number.isFinite(diasCiclo) && diasCiclo > 0) {
    const total = Math.round(diasCiclo);
    return { minDays: total, maxDays: total };
  }
  const crop = findCropByName(nombrePlanta);
  if (!crop) return null;
  return { minDays: crop.diasCosechaMin, maxDays: crop.diasCosechaMax };
}

export function computeCropProgress(
  nombrePlanta: string,
  fechaSiembra: string,
  estado: string,
  nowMs = Date.now(),
  diasCiclo?: number,
): { label: string; isNearHarvest: boolean } | null {
  if (estado === 'Inactivo') return null;
  const bounds = resolveCycleBounds(nombrePlanta, diasCiclo);
  if (!bounds) return null;

  const startMs = parseIsoDateUtc(fechaSiembra);
  if (startMs === null) return null;

  const elapsedDays = Math.max(0, Math.floor((nowMs - startMs) / DAY_MS));
  if (elapsedDays >= bounds.minDays || estado === 'En cosecha') {
    return { label: 'Próximo a cosecha', isNearHarvest: true };
  }

  return {
    label: `Día ${elapsedDays} de ${bounds.maxDays}`,
    isNearHarvest: false,
  };
}

export type HarvestCountdownStatus = 'in_progress' | 'in_window' | 'overdue' | 'unknown';

export interface CropHarvestCountdown {
  status: HarvestCountdownStatus;
  label: string;
  compactLabel: string;
  daysRemaining: number | null;
}

export function computeHarvestCountdown(
  nombrePlanta: string,
  fechaSiembra: string,
  estado: string,
  nowMs = Date.now(),
  diasCiclo?: number,
): CropHarvestCountdown {
  if (estado === 'Inactivo') {
    return {
      status: 'unknown',
      label: 'Sin estimación',
      compactLabel: 'Sin estimación',
      daysRemaining: null,
    };
  }

  const bounds = resolveCycleBounds(nombrePlanta, diasCiclo);
  if (!bounds) {
    return {
      status: 'unknown',
      label: 'Sin estimación',
      compactLabel: 'Sin estimación',
      daysRemaining: null,
    };
  }

  const startMs = parseIsoDateUtc(fechaSiembra);
  if (startMs === null) {
    return {
      status: 'unknown',
      label: 'Sin estimación',
      compactLabel: 'Sin estimación',
      daysRemaining: null,
    };
  }

  const elapsedDays = Math.max(0, Math.floor((nowMs - startMs) / DAY_MS));

  if (elapsedDays < bounds.minDays) {
    const daysRemaining = bounds.minDays - elapsedDays;
    const minHarvestMs = startMs + bounds.minDays * DAY_MS;
    const dateLabel = new Intl.DateTimeFormat('es-CL', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(minHarvestMs));
    return {
      status: 'in_progress',
      label: `Faltan ${daysRemaining} d · ${dateLabel}`,
      compactLabel: `${daysRemaining} d`,
      daysRemaining,
    };
  }

  if (elapsedDays <= bounds.maxDays) {
    return {
      status: 'in_window',
      label: 'En ventana',
      compactLabel: 'En ventana',
      daysRemaining: 0,
    };
  }

  const overdueDays = elapsedDays - bounds.maxDays;
  return {
    status: 'overdue',
    label: `Atrasado +${overdueDays} d`,
    compactLabel: `Atrasado +${overdueDays} d`,
    daysRemaining: -overdueDays,
  };
}
