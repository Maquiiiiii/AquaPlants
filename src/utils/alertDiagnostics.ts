import type { NivelAlerta, TipoVariable } from '../types/domain';

export type AlertDirection = 'bajo' | 'alto' | 'en_rango' | 'indeterminado';

export interface DiagnoseAlertInput {
  tipo_variable: TipoVariable | string;
  valor: number | null | undefined;
  umbral_min: number | null | undefined;
  umbral_max: number | null | undefined;
  nivel: NivelAlerta;
  nombrePlanta?: string | null;
  diasDesdeSiembra?: number | null;
}

export interface AlertDiagnostic {
  direccion: AlertDirection;
  posibleFallaSensor: boolean;
  desviacionAbsoluta: number | null;
  desviacionPorcentajeUmbral: number | null;
  desviacionRelativaRango: number | null;
  resumenDesvio: string;
  posiblesCausas: string[];
  impactoCultivo: string;
  accionSugerida: string;
}

interface VariableDirectionProfile {
  posiblesCausas: string[];
  buildImpact: (cropLabel: string) => string;
  accionSugerida: string;
}

type OutOfRangeDirection = 'bajo' | 'alto';

const VARIABLE_DIAGNOSTIC_PROFILES: Record<
  TipoVariable,
  Record<OutOfRangeDirection, VariableDirectionProfile>
> = {
  caudal: {
    bajo: {
      posiblesCausas: [
        'Posible obstrucción parcial en línea, filtro o gotero.',
        'Posible fuga en tubería o pérdida de presión en la bomba.',
        'Posible entrada de aire en la succión o válvula semi-cerrada.',
      ],
      buildImpact: (crop) =>
        `Déficit de riego y menor aporte de solución nutritiva hacia ${crop}.`,
      accionSugerida:
        'Inspeccionar filtros, válvulas y presión de bomba en la línea de riego.',
    },
    alto: {
      posiblesCausas: [
        'Posible rotura o desconexión de manguera aguas abajo.',
        'Posible válvula reguladora abierta en exceso o sin restricción.',
        'Posible descalibración del flujómetro o lectura con turbulencia.',
      ],
      buildImpact: (crop) =>
        `Riesgo de encharcamiento radicular y arrastre de nutrientes en ${crop}.`,
      accionSugerida:
        'Revisar integridad de tuberías, goteros y válvula reguladora de caudal.',
    },
  },
  nutrientes: {
    bajo: {
      posiblesCausas: [
        'Posible agotamiento de solución madre o falla en bomba dosificadora.',
        'Posible dilución excesiva por reposición automática de agua.',
        'Posible deriva o suciedad en sonda de CE/ppm.',
      ],
      buildImpact: (crop) =>
        `Riesgo de carencia nutricional y ralentización del crecimiento en ${crop}.`,
      accionSugerida:
        'Verificar nivel de tanques de fertilizante, bomba dosificadora y calibración de CE.',
    },
    alto: {
      posiblesCausas: [
        'Posible sobredosificación de fertilizante o falla en electroválvula de inyección.',
        'Posible concentración de sales por evaporación sin reposición de agua.',
        'Posible acumulación de residuos salinos en la sonda de medición.',
      ],
      buildImpact: (crop) =>
        `Riesgo de estrés osmótico y quemadura radicular por exceso salino en ${crop}.`,
      accionSugerida:
        'Detener dosificación automática, diluir con agua limpia y limpiar la sonda.',
    },
  },
  consumo_hidrico: {
    bajo: {
      posiblesCausas: [
        'Posible cierre parcial de riego o menor demanda por baja radiación/alta humedad.',
        'Posible estrés radicular que reduce la absorción hídrica del cultivo.',
        'Posible falla o atasco en el totalizador de consumo.',
      ],
      buildImpact: (crop) =>
        `Posible señal de absorción reducida o riego insuficiente para ${crop}.`,
      accionSugerida:
        'Comprobar apertura de riego, estado radicular y lectura del medidor de consumo.',
    },
    alto: {
      posiblesCausas: [
        'Posible fuga continua o goteo no controlado en la red hidráulica.',
        'Posible exceso de evapotranspiración por temperatura alta o baja humedad.',
        'Posible ciclo de riego programado con duración excesiva.',
      ],
      buildImpact: (crop) =>
        `Desperdicio hídrico y posible lavado de nutrientes en la zona radicular de ${crop}.`,
      accionSugerida:
        'Descartar fugas en la red y ajustar la frecuencia o duración de los pulsos de riego.',
    },
  },
  fotoperiodo: {
    bajo: {
      posiblesCausas: [
        'Posible déficit de horas acumuladas de luz por falla o desajuste del temporizador.',
        'Posible corte eléctrico o luminaria suplementaria apagada antes de tiempo.',
        'Posible nubosidad prolongada o sombreado excesivo sin compensación artificial.',
      ],
      buildImpact: (crop) =>
        `Déficit lumínico acumulado que puede reducir la tasa fotosintética de ${crop}.`,
      accionSugerida:
        'Verificar programación del temporizador lumínico y funcionamiento de luminarias.',
    },
    alto: {
      posiblesCausas: [
        'Posible exceso de horas acumuladas de luz por relé o temporizador trabado.',
        'Posible solapamiento entre luz natural y encendido manual de luminarias.',
        'Posible error en la ventana horaria del controlador de iluminación.',
      ],
      buildImpact: (crop) =>
        `Exceso lumínico acumulado con riesgo de fotoinhibición o alteración fotoperiódica en ${crop}.`,
      accionSugerida:
        'Revisar relé de iluminación, temporizador y horas acumuladas del ciclo diario.',
    },
  },
  temperatura: {
    bajo: {
      posiblesCausas: [
        'Posible descenso térmico nocturno o falla en sistema de calefacción.',
        'Posible ingreso de aire frío por compuertas o cortinas abiertas.',
        'Posible sensor expuesto a corrientes directas de aire frío.',
      ],
      buildImpact: (crop) =>
        `Enlentecimiento metabólico y riesgo de estrés por frío en ${crop}.`,
      accionSugerida:
        'Cerrar ventilaciones frías y verificar calefacción o cobertura térmica del recinto.',
    },
    alto: {
      posiblesCausas: [
        'Posible ventilación insuficiente o falla en extractores/nebulizadores.',
        'Posible alta radiación solar sin malla sombra activa.',
        'Posible ubicación del sensor bajo radiación directa sin escudo térmico.',
      ],
      buildImpact: (crop) =>
        `Estrés térmico, cierre estomático y aumento de demanda hídrica en ${crop}.`,
      accionSugerida:
        'Activar ventilación, extracción o malla sombra y revisar temperatura del agua de riego.',
    },
  },
  humedad: {
    bajo: {
      posiblesCausas: [
        'Posible aire seco por ventilación excesiva o temperatura elevada.',
        'Posible falta de humidificación o nebulización en el ambiente.',
        'Posible deriva del higrómetro por polvo o condensación previa.',
      ],
      buildImpact: (crop) =>
        `Alta demanda evaporativa (DPV elevado) y riesgo de deshidratación foliar en ${crop}.`,
      accionSugerida:
        'Reducir extracción excesiva o activar nebulización para estabilizar la humedad relativa.',
    },
    alto: {
      posiblesCausas: [
        'Posible condensación por ventilación insuficiente o caída brusca de temperatura.',
        'Posible exceso de riego o nebulización continua sin recambio de aire.',
        'Posible saturación temporal de la sonda capacitativa por rocío.',
      ],
      buildImpact: (crop) =>
        `Riesgo elevado de enfermedades fúngicas y menor transpiración en ${crop}.`,
      accionSugerida:
        'Incrementar ventilación y circulación de aire para reducir el riesgo fúngico.',
    },
  },
  nivel_reservorio: {
    bajo: {
      posiblesCausas: [
        'Posible consumo sostenido sin reposición automática desde la red.',
        'Posible falla en válvula flotador o sensor de llenado del estanque.',
        'Posible fuga en el reservorio o en la línea de retorno.',
      ],
      buildImpact: (crop) =>
        `Autonomía hídrica reducida con riesgo de interrupción de riego para ${crop}.`,
      accionSugerida:
        'Reponer nivel del reservorio y revisar válvula de llenado y posibles fugas.',
    },
    alto: {
      posiblesCausas: [
        'Posible falla de cierre en válvula de llenado o flotador trabado.',
        'Posible retorno excesivo desde las bancadas o ingreso de agua lluvia.',
        'Posible descalibración del sensor de nivel superior.',
      ],
      buildImpact: (crop) =>
        `Riesgo de desborde y dilución no controlada de la solución nutritiva de ${crop}.`,
      accionSugerida:
        'Cerrar entrada de llenado, revisar flotador/válvula y verificar concentración de CE.',
    },
  },
};

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function formatSigned(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isPhysicalSensorFailure(
  tipoVariable: string,
  valor: number | null | undefined,
): boolean {
  if (!isFiniteNumber(valor)) return true;

  switch (tipoVariable) {
    case 'caudal':
    case 'nutrientes':
    case 'consumo_hidrico':
      return valor < 0;
    case 'humedad':
    case 'nivel_reservorio':
      return valor < 0 || valor > 100;
    case 'fotoperiodo':
      return valor < 0 || valor > 24;
    case 'temperatura':
      return valor < -20 || valor > 80;
    default:
      return false;
  }
}

function formatCropLabel(
  nombrePlanta?: string | null,
  diasDesdeSiembra?: number | null,
): string {
  const cleanName = typeof nombrePlanta === 'string' ? nombrePlanta.trim() : '';
  const baseCrop = cleanName.length > 0 ? cleanName : 'el cultivo activo';
  if (isFiniteNumber(diasDesdeSiembra) && diasDesdeSiembra >= 0) {
    return `${baseCrop} (día ${Math.floor(diasDesdeSiembra)} desde siembra)`;
  }
  return baseCrop;
}

function applyUrgencyPrefix(action: string, nivel: NivelAlerta): string {
  if (nivel === 'Crítica') {
    return `Acción prioritaria: ${action.charAt(0).toLowerCase()}${action.slice(1)}`;
  }
  return action;
}

function buildIndeterminateDiagnostic(
  reason: string,
  cropLabel: string,
  nivel: NivelAlerta,
): AlertDiagnostic {
  return {
    direccion: 'indeterminado',
    posibleFallaSensor: false,
    desviacionAbsoluta: null,
    desviacionPorcentajeUmbral: null,
    desviacionRelativaRango: null,
    resumenDesvio: `${nivel}: ${reason}`,
    posiblesCausas: [
      'Posible configuración incompleta o invertida de umbrales en el sensor.',
      'Posible actualización pendiente de parámetros agronómicos.',
    ],
    impactoCultivo: `No es posible estimar desviación exacta sobre ${cropLabel} sin umbrales válidos.`,
    accionSugerida: applyUrgencyPrefix(
      'Revisar y corregir los umbrales mínimo y máximo configurados para el sensor.',
      nivel,
    ),
  };
}

export function diagnoseAlert(input: DiagnoseAlertInput): AlertDiagnostic {
  const {
    tipo_variable,
    valor,
    umbral_min,
    umbral_max,
    nivel,
    nombrePlanta,
    diasDesdeSiembra,
  } = input;

  const cropLabel = formatCropLabel(nombrePlanta, diasDesdeSiembra);

  // 1. Falla física de sensor primero (valores nulos, NaN o fuera de límites físicos)
  if (isPhysicalSensorFailure(tipo_variable, valor)) {
    const valueLabel = isFiniteNumber(valor) ? `${round2(valor)}` : 'nula o inválida';
    return {
      direccion: 'indeterminado',
      posibleFallaSensor: true,
      desviacionAbsoluta: null,
      desviacionPorcentajeUmbral: null,
      desviacionRelativaRango: null,
      resumenDesvio: `${nivel}: lectura ${valueLabel} fuera de rango físico`,
      posiblesCausas: [
        'Posible desconexión de sonda, falso contacto o daño en el cableado.',
        'Posible falla de alimentación eléctrica o interferencia en la señal.',
        'Posible descalibración severa o falla interna del transductor.',
      ],
      impactoCultivo: `Lectura no confiable para ${cropLabel}; evitar ajustes automáticos basados en este dato.`,
      accionSugerida: applyUrgencyPrefix(
        'Verificar conexión física, cableado y alimentación del sensor antes de intervenir el cultivo.',
        nivel,
      ),
    };
  }

  const numericValue = valor as number;
  const hasMin = isFiniteNumber(umbral_min);
  const hasMax = isFiniteNumber(umbral_max);

  // 2. Guardia de rango invertido o ausencia total de umbrales
  if (hasMin && hasMax && (umbral_min as number) > (umbral_max as number)) {
    return buildIndeterminateDiagnostic('rango de umbrales invertido', cropLabel, nivel);
  }

  if (!hasMin && !hasMax) {
    return buildIndeterminateDiagnostic('sin umbrales de referencia', cropLabel, nivel);
  }

  // Caso especial de seguridad crítica en nivel de reservorio (<= 5 %)
  const isCavitationRisk =
    tipo_variable === 'nivel_reservorio' && numericValue <= 5;

  let direccion: AlertDirection = 'en_rango';
  let thresholdRef: number | null = null;

  if (hasMin && numericValue < (umbral_min as number)) {
    direccion = 'bajo';
    thresholdRef = umbral_min as number;
  } else if (hasMax && numericValue > (umbral_max as number)) {
    direccion = 'alto';
    thresholdRef = umbral_max as number;
  }

  if (direccion === 'en_rango' || thresholdRef === null) {
    if (isCavitationRisk) {
      return {
        direccion: 'bajo',
        posibleFallaSensor: false,
        desviacionAbsoluta: hasMin ? round2(numericValue - (umbral_min as number)) : null,
        desviacionPorcentajeUmbral: null,
        desviacionRelativaRango: null,
        resumenDesvio: `${nivel}: nivel crítico <= 5% (${round2(numericValue)}%)`,
        posiblesCausas: [
          'Posible vaciado crítico del estanque por falta de reposición.',
          'Posible fuga en el reservorio o falla en válvula de entrada.',
        ],
        impactoCultivo: `Riesgo inminente de cavitación y trabajo en seco de la bomba, dejando sin riego a ${cropLabel}.`,
        accionSugerida: applyUrgencyPrefix(
          'Detener o proteger la bomba de inmediato para evitar cavitación y reponer agua en el reservorio.',
          nivel,
        ),
      };
    }

    return {
      direccion: 'en_rango',
      posibleFallaSensor: false,
      desviacionAbsoluta: 0,
      desviacionPorcentajeUmbral: 0,
      desviacionRelativaRango: 0,
      resumenDesvio: 'En rango',
      posiblesCausas: [
        'Posible retorno a condiciones normales tras un pico transitorio.',
        'Posible lectura estabilizada dentro de los límites configurados.',
      ],
      impactoCultivo: `Condición estabilizada sin desviación activa sobre ${cropLabel}.`,
      accionSugerida: 'Mantener monitoreo habitual y confirmar estabilidad en las siguientes lecturas.',
    };
  }

  const absDiff = round2(numericValue - thresholdRef);
  const pctUmbral =
    thresholdRef !== 0
      ? round2(((numericValue - thresholdRef) / Math.abs(thresholdRef)) * 100)
      : null;

  const span =
    hasMin && hasMax ? (umbral_max as number) - (umbral_min as number) : 0;
  const relRango = span > 0 ? round2((numericValue - thresholdRef) / span) : null;

  const directionText =
    direccion === 'bajo'
      ? `bajo mín. (${round2(thresholdRef)})`
      : `sobre máx. (${round2(thresholdRef)})`;
  const resumenDesvio =
    nivel === 'Crítica'
      ? `Crítica: ${formatSigned(absDiff)} ${directionText}`
      : `${formatSigned(absDiff)} ${directionText}`;

  const profileSet =
    VARIABLE_DIAGNOSTIC_PROFILES[tipo_variable as TipoVariable];

  if (!profileSet) {
    return {
      direccion,
      posibleFallaSensor: false,
      desviacionAbsoluta: absDiff,
      desviacionPorcentajeUmbral: pctUmbral,
      desviacionRelativaRango: relRango,
      resumenDesvio,
      posiblesCausas: [
        'Posible variación ambiental o hidráulica fuera del rango operativo.',
        'Posible desajuste en el equipo de control o en la calibración del sensor.',
      ],
      impactoCultivo: `Desviación ${direccion === 'bajo' ? 'por debajo' : 'por encima'} del umbral esperado para ${cropLabel}.`,
      accionSugerida: applyUrgencyPrefix(
        'Inspeccionar el sistema asociado y validar la lectura en campo.',
        nivel,
      ),
    };
  }

  const profile = profileSet[direccion];

  if (isCavitationRisk) {
    return {
      direccion,
      posibleFallaSensor: false,
      desviacionAbsoluta: absDiff,
      desviacionPorcentajeUmbral: pctUmbral,
      desviacionRelativaRango: relRango,
      resumenDesvio: `${resumenDesvio} · Riesgo cavitación`,
      posiblesCausas: profile.posiblesCausas,
      impactoCultivo: `Riesgo crítico de cavitación y trabajo en seco de la bomba; interrupción inminente de riego para ${cropLabel}.`,
      accionSugerida: applyUrgencyPrefix(
        'Detener o proteger la bomba para evitar trabajo en seco/cavitación y reponer nivel del reservorio.',
        nivel,
      ),
    };
  }

  return {
    direccion,
    posibleFallaSensor: false,
    desviacionAbsoluta: absDiff,
    desviacionPorcentajeUmbral: pctUmbral,
    desviacionRelativaRango: relRango,
    resumenDesvio,
    posiblesCausas: profile.posiblesCausas,
    impactoCultivo: profile.buildImpact(cropLabel),
    accionSugerida: applyUrgencyPrefix(profile.accionSugerida, nivel),
  };
}
