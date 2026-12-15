export type ValidVariableType =
  | 'caudal'
  | 'nutrientes'
  | 'consumo_hidrico'
  | 'fotoperiodo'
  | 'temperatura'
  | 'humedad'
  | 'nivel_reservorio';

export interface VariableDomainRule {
  readonly units: readonly string[];
  readonly min: number;
  readonly max: number;
}

export const VARIABLE_DOMAIN_RULES: Record<ValidVariableType, VariableDomainRule> = {
  caudal: { units: ['L/min'], min: 0, max: 500 },
  nutrientes: { units: ['ppm', 'mS/cm'], min: 0, max: 5000 },
  consumo_hidrico: { units: ['L'], min: 0, max: 50000 },
  fotoperiodo: { units: ['horas', 'h', 'hrs'], min: 0, max: 24 },
  temperatura: { units: ['°C'], min: -10, max: 60 },
  humedad: { units: ['%'], min: 0, max: 100 },
  nivel_reservorio: { units: ['%'], min: 0, max: 100 },
};

const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

export function isValidVariableType(tipo: unknown): tipo is ValidVariableType {
  return (
    typeof tipo === 'string' &&
    Object.prototype.hasOwnProperty.call(VARIABLE_DOMAIN_RULES, tipo)
  );
}

export function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_REGEX.test(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

export function isValidUnitForVariable(tipo: string, unidad: string): boolean {
  if (!isValidVariableType(tipo) || typeof unidad !== 'string') {
    return false;
  }
  return VARIABLE_DOMAIN_RULES[tipo].units.includes(unidad);
}

export function isValidPhysicalRange(tipo: string, valor: number): boolean {
  if (!isValidVariableType(tipo) || typeof valor !== 'number' || !Number.isFinite(valor)) {
    return false;
  }
  const { min, max } = VARIABLE_DOMAIN_RULES[tipo];
  return valor >= min && valor <= max;
}

export function validateTelemetryDomain(input: {
  tipo_variable: string;
  unidad: string;
  valor: number;
  timestamp: string;
}): void {
  if (!isValidVariableType(input.tipo_variable)) {
    throw new Error(`Tipo de variable inválido: "${input.tipo_variable}".`);
  }

  if (!isValidUnitForVariable(input.tipo_variable, input.unidad)) {
    const allowed = VARIABLE_DOMAIN_RULES[input.tipo_variable].units.join(', ');
    throw new Error(
      `Unidad "${input.unidad}" incoherente para "${input.tipo_variable}". Permitidas: ${allowed}.`,
    );
  }

  if (!isValidPhysicalRange(input.tipo_variable, input.valor)) {
    const { min, max } = VARIABLE_DOMAIN_RULES[input.tipo_variable];
    throw new Error(
      `Valor ${input.valor} fuera de rango físico para "${input.tipo_variable}" (${min}..${max}).`,
    );
  }

  if (!isValidIsoTimestamp(input.timestamp)) {
    throw new Error(
      `Timestamp "${input.timestamp}" inválido: se requiere formato ISO-8601 estricto.`,
    );
  }
}
