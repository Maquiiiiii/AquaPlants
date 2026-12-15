---
stack:
  framework: React 19 + TypeScript + Vite 8
  styling: Tailwind CSS v4 (@tailwindcss/vite)
  icons: lucide-react
  charts: recharts

colors:
  light:
    primary: "#00753A"
    primary-hover: "#00612F"
    on-primary: "#FFFFFF"
    secondary: "#1B432C"
    secondary-container: "#E2EFE6"
    tertiary: "#E6A608"
    tertiary-gradient-start: "#F7C224"
    tertiary-gradient-end: "#E29C06"
    on-tertiary: "#0F172A"
    neutral: "#64748B"
    neutral-border: "#E2E8F0"
    background: "#F8FAF9"
    shell-background: "#0E1F17"
    surface: "#FFFFFF"
    surface-variant: "#F4F6F5"
    on-surface: "#0F172A"
    on-surface-muted: "#475569"
    on-shell: "#F2F0EC"
    error: "#9E2A2B"
    error-container: "#FDF7F7"
    success: "#1B432C"
    success-container: "#E2EFE6"
    success-accent: "#22C55E"
    warning: "#5C3419"
    warning-container: "#F3E5D8"
  dark:
    # TODO: confirmar — la app no implementa modo oscuro en el área de contenido; solo el sidebar shell usa #0E1F17
    background: "#0E1F17"
    surface: "#164234"
    on-surface: "#F2F0EC"

typography:
  font-family: '"Plus Jakarta Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
  display:
    size: "28px"
    weight: 700
    line-height: "1.2"
  headline:
    size: "20px"
    weight: 700
    line-height: "1.3"
  title:
    size: "16px"
    weight: 600
    line-height: "1.4"
  body:
    size: "14px"
    weight: 500
    line-height: "1.5"
  label:
    size: "12px"
    weight: 600
    line-height: "1.33"

rounded:
  sm: "8px"
  md: "12px"
  lg: "24px"
  full: "9999px"

spacing:
  base: "4px"
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"

elevation:
  none: "none"
  xs: "0 1px 2px rgba(15, 23, 42, 0.05)"
  card: "0 2px 12px rgba(15, 23, 42, 0.03)"
  dropdown: "0 14px 34px -8px rgba(15, 23, 42, 0.14)"
  cta-amber: "0 8px 20px -4px rgba(230, 166, 8, 0.42)"

components:
  button:
    primary:
      padding: "{spacing.sm} {spacing.md}"
      height: "40px"
      radius: "{rounded.md}"
      background: "{colors.light.primary}"
      background-hover: "{colors.light.primary-hover}"
      color: "{colors.light.on-primary}"
      disabled-opacity: "0.5"
    secondary:
      padding: "{spacing.sm} {spacing.md}"
      height: "40px"
      radius: "{rounded.full}"
      background: "{colors.light.surface-variant}"
      background-hover: "{colors.light.secondary-container}"
      color: "{colors.light.on-surface}"
    text:
      padding: "{spacing.xs} {spacing.sm}"
      height: "36px"
      radius: "{rounded.sm}"
      background: "transparent"
      color: "{colors.light.primary}"
  input:
    padding: "12px 16px"
    height: "44px"
    radius: "{rounded.md}"
    background: "{colors.light.surface}"
    border: "1px solid {colors.light.neutral-border}"
    focus-border: "{colors.light.primary}"
    error-border: "{colors.light.error}"
    color: "{colors.light.on-surface}"
  card:
    padding: "{spacing.lg}"
    radius: "{rounded.lg}"
    background: "{colors.light.surface}"
    shadow: "{elevation.card}"
    border: "0"
  app-bar:
    padding: "{spacing.md} {spacing.lg}"
    height: "64px"
    background: "{colors.light.surface}"
    color: "{colors.light.on-surface}"
  bottom-nav:
    # TODO: confirmar — actualmente la navegación móvil usa un drawer lateral deslizable en App.tsx
    height: "64px"
    background: "{colors.light.shell-background}"
    active-color: "{colors.light.success-accent}"
  chip:
    padding: "4px 12px"
    height: "24px"
    radius: "{rounded.full}"
    background: "{colors.light.secondary-container}"
    color: "{colors.light.secondary}"
  dialog:
    padding: "{spacing.lg}"
    radius: "{rounded.lg}"
    background: "{colors.light.surface}"
    backdrop: "rgba(15, 23, 42, 0.40)"
    shadow: "{elevation.dropdown}"
---

# Sistema de Diseño — AquaPlants / AquaBrain

## 1. Visión y tono visual

AquaPlants combina precisión agronómica e ingeniería IoT bajo una identidad botánica sobria y técnica. El shell oscuro (`{colors.light.shell-background}`) enmarca la navegación como una consola operativa, mientras el lienzo claro (`{colors.light.background}`) prioriza lectura rápida de telemetría, umbrales y auditoría criptográfica sin ruido visual.

## 2. Colores

- **Primario (`{colors.light.primary}` / `#00753A`):** acciones principales en módulos internos, iconos de énfasis y foco en formularios.
- **Secundario (`{colors.light.secondary}` / `#1B432C` sobre `{colors.light.secondary-container}` / `#E2EFE6`):** tarjetas KPI, chips de estado óptimo y confirmación de integridad HMAC/AES.
- **Terciario (`{colors.light.tertiary}` / `#E6A608`):** CTA principal en `AuthScreen.tsx`, foco de teclado en sidebar (`focus-visible`) y alertas de modo offline.
- **Semánticos:**
  - Éxito: `{colors.light.success}` sobre `{colors.light.success-container}`.
  - Advertencia: `{colors.light.warning}` sobre `{colors.light.warning-container}`.
  - Error / Alteración: `{colors.light.error}` sobre `{colors.light.error-container}`.
- **Combinaciones prohibidas:**
  - No colocar texto `{colors.light.primary}` sobre `{colors.light.shell-background}` (contraste insuficiente).
  - No usar `{colors.light.tertiary}` como color de texto sobre `{colors.light.surface}` blanco (usar `#5C3419` o `#0F172A`).
  - No mezclar `#FDF2F2` con `#FDF7F7` en un mismo módulo; usar siempre `{colors.light.error-container}`.

## 3. Tipografía

- Familia única: `Plus Jakarta Sans` (pesos `500`, `600`, `700`, `800`), con `tabular-nums` obligatorio en métricas de sensores, latencias, timestamps, hashes y paginación.
- **Display (`28px`, 700):** títulos de pantallas de autenticación.
- **Headline (`20px`, 700):** encabezados principales de cada módulo (`DashboardMonitor`, `SecurityAudit`, `CrudManager`).
- **Title (`16px`, 600):** títulos de tarjetas, paneles y modales.
- **Body (`14px`, 500):** texto general, tablas e inputs.
- **Label (`12px`, 600):** etiquetas de formulario, chips de estado y metadatos.

## 4. Espaciado y layout

- Unidad base de **4px** (`{spacing.base}`).
- **Shell principal (`App.tsx`):** sidebar fija izquierda sobre `{colors.light.shell-background}` con padding exterior de `10px` (`p-2.5 pl-0`) y contenedor principal redondeado `{rounded.lg}` en `{colors.light.background}`.
- **Contenedores y tarjetas:** padding estándar `{spacing.lg}` (`24px`), separación vertical entre secciones `{spacing.lg}` (`24px`), grids responsivos con `gap` de `{spacing.md}` (`16px`) a `{spacing.lg}` (`24px`).
- **Tablas y listas:** filas con padding horizontal `20px` y vertical `12px`, divisor sutil `1px` `#F1F5F9`.

## 5. Componentes

- **Botones:**
  - *Default:* altura `40px–44px`, radio `{rounded.md}` o `{rounded.full}` según contexto.
  - *Hover / Pressed:* transición `180ms–200ms`, cambio a `{colors.light.primary-hover}` o `{colors.light.secondary-container}` (y `active:scale-[0.99]` en CTA).
  - *Disabled:* `opacity-50` y `cursor-not-allowed`.
- **Inputs:** borde `1px` `{colors.light.neutral-border}`, estado *focus* con borde `{colors.light.primary}` y anillo suave `4px`; estado *error* con borde `{colors.light.error}` y animación `.animate-input-shake` (respetando `prefers-reduced-motion`).
- **Cards y Diálogos:** fondo `{colors.light.surface}`, radio `{rounded.lg}`, sombra `{elevation.card}` (o `{elevation.dropdown}` en modales/popovers) y cierre con `Escape` y clic en backdrop.
- **Chips / Badges:** altura `24px`, radio `{rounded.full}`, texto `{typography.label}` sin bordes.

## 6. Accesibilidad

- **Contraste mínimo WCAG AA (4.5:1 texto normal, 3:1 texto grande):** verificar especialmente texto sobre contenedores tonales (`#1B432C` sobre `#E2EFE6`, `#9E2A2B` sobre `#FDF7F7`, `#5C3419` sobre `#F3E5D8`).
- **Área táctil mínima:** botones de acción e ítems interactivos en móvil deben alcanzar al menos `44px × 44px` (`h-10`/`h-11`). *(Nota: los botones de icono compactos en tablas `28px` deben ampliarse a `44px` en pantallas táctiles — TODO: confirmar).*
- **Texto escalable y movimiento reducido:** usar `rem` para tipografía/espaciado y respetar `@media (prefers-reduced-motion: reduce)` definido en `src/index.css`.
- **Semántica ARIA:** todo error debe usar `role="alert"`, los modales `role="dialog"` + `aria-modal="true"`, y todo input su `<label htmlFor>`.

## 7. Do's and Don'ts

1. **Do:** Usar los tokens de color tonales (`#E2EFE6`, `#F3E5D8`, `#FDF7F7`) para diferenciar estados sin saturar con bordes gruesos.
2. **Don't:** Introducir nuevos colores hexadecimales fuera de este archivo ni sombras pesadas (`shadow-xl`) en tarjetas estándar.
3. **Do:** Aplicar `tabular-nums` en cualquier valor numérico dinámico (telemetría, contadores, fechas, hashes).
4. **Don't:** Ocultar errores de validación solo con color; acompañar siempre con mensaje textual bajo el campo y `role="alert"`.
5. **Do:** Mantener `Plus Jakarta Sans` como única fuente y usar `font-mono` únicamente para payloads cifrados o hashes.
6. **Don't:** Crear botones primarios sin estado `disabled` visible mientras exista una petición asíncrona en curso.
