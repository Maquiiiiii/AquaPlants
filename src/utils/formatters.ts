const KNOWN_LABELS: Record<string, string> = {
  consumo_hidrico: 'Consumo hídrico',
  caudal: 'Caudal',
  nutrientes: 'Nutrientes',
  fotoperiodo: 'Fotoperiodo',
  temperatura: 'Temperatura',
  humedad: 'Humedad',
  nivel_reservorio: 'Nivel de reservorio',
  en_linea: 'En línea',
  fuera_de_linea: 'Fuera de línea',
  mantenimiento: 'Mantenimiento',
  umbral_min: 'Mínimo permitido',
  umbral_max: 'Máximo permitido',
};

export const VARIABLE_COLORS: Record<string, string> = {
  temperatura: '#F97316',
  humedad: '#38BDF8',
  caudal: '#2563EB',
  consumo_hidrico: '#2563EB',
  nutrientes: '#7C3AED',
  conductividad: '#7C3AED',
  fotoperiodo: '#EAB308',
  nivel_reservorio: '#0D9488',
  ph: '#06B6D4',
  oxigeno_disuelto: '#06B6D4',
};

export function getVariableColor(raw: string): string {
  const key = raw.trim().toLowerCase();
  return VARIABLE_COLORS[key] ?? '#00753A';
}

export function formatVariableLabel(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (!key) return '';
  if (KNOWN_LABELS[key]) {
    return KNOWN_LABELS[key];
  }
  const spaced = raw.trim().replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
