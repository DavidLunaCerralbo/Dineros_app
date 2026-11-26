---
name: Dineros
description: Terminal sobria de seguimiento de acciones y fondos: oscura y opaca, IBM Plex, cifras tabulares, radios de 6 px y movimiento que acompaña sin efectos de ambiente.
colors:
  paper: "#111315"
  on-ink: "#111315"
  surface: "#16191c"
  ink: "#e6e6e3"
  muted: "#8a9098"
  accent: "#9fb4d6"
  up: "#4fb586"
  down: "#e0675a"
  rule: "#24282d"
  rule-strong: "#31363c"
  fill-2: "#1b1f23"
  fill-3: "#24282d"
  fill-4: "#31363c"
  hover: "#1b1f23"
  track: "#24282d"
  ink-hover: "#f4f4f1"
  series-1: "#6f9ad8"
  series-2: "#d98c58"
  series-3: "#46aeb4"
  series-4: "#a595d9"
  series-5: "#d681a2"
  series-6: "#bda650"
typography:
  headline:
    fontFamily: "IBM Plex Sans, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  big-figure:
    fontFamily: "IBM Plex Mono, ui-monospace, monospace"
    fontSize: "1.9rem"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  title:
    fontFamily: "IBM Plex Sans, system-ui, sans-serif"
    fontSize: "1.35rem"
    fontWeight: 500
    letterSpacing: "-0.02em"
  body:
    fontFamily: "IBM Plex Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "tnum"
  figure:
    fontFamily: "IBM Plex Mono, ui-monospace, monospace"
    fontSize: "14px"
    fontWeight: 400
    fontFeature: "tnum"
  label:
    fontFamily: "IBM Plex Sans, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
rounded:
  base: "6px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.base}"
    padding: "{spacing.pad-control-y} {spacing.space-4}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    padding: "{spacing.pad-control-y} {spacing.space-4}"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    padding: "{spacing.pad-control-y} {spacing.space-3}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    padding: "{spacing.space-6}"
  tabbar:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.muted}"
    rounded: "0"
    padding: "0 {spacing.gutter}"
spacing:
  rail: "1760px"
  gutter: "clamp(24px, 3vw, 56px)"
  row-h: "38px"
  space-0-5: "2px"
  space-1: "4px"
  space-1-5: "6px"
  space-2: "8px"
  space-2-5: "10px"
  space-3: "12px"
  space-3-5: "14px"
  space-4: "16px"
  space-5: "20px"
  space-6: "24px"
  space-7: "28px"
  space-8: "32px"
  space-10: "40px"
  space-12: "48px"
  space-24: "96px"
  pad-control-y: "9px"
  pad-tab-y: "5px"
  pad-row-y: "3px"
  pad-badge-y: "1px"
---

# Design System: Dineros

## Overview

**Creative North Star: "La terminal sobria"**

Dineros se ve como la terminal de una herramienta financiera seria: oscura, opaca, de tipografía técnica y radios pequeños. No hay halos, cristal ni degradados decorativos; la profundidad sale de superficies sólidas con un borde fino. Es una herramienta de uso diario para una sola persona, así que el dato manda: la tabla se lee sin bajar mucho y el adorno nunca compite con una cifra. Solo existe el tema oscuro, y el movimiento sigue presente.

La identidad es la «Terminal sobria». Sustituye a un estilo anterior, demasiado futurista para una herramienta de acciones.

**Lo que no debe parecer:**
- La terminal nocturna de antes: halos azul y verde a la deriva, brillo que sigue al puntero, cristal esmerilado, titulares de 5 rem, tarjetas con degradado, radios de 24 px y píldoras.
- La app genérica anterior a cualquier identidad: fondo pizarra, pestañas en pastillas grises y tablas en tarjetas redondeadas.
- Una landing: secciones a pantalla completa, llamadas a la acción decorativas, animación ligada al scroll, etiquetas de relleno, emojis.

**Key Characteristics:**
- Fondo casi negro liso (`paper`) y superficies opacas (`surface`) con borde de 1 px.
- IBM Plex Sans para la interfaz e IBM Plex Mono para las cifras, siempre tabulares.
- Radio único de 6 px en todo (`--r`); sin píldoras.
- Verde y rojo apagados, un solo acento azul grisáceo.
- Tablas sin caja: filas separadas por una línea.
- Movimiento que acompaña y se apaga con «reducir movimiento», salvo lo que es información.

## Colors

Una paleta oscura de neutros fríos con un solo acento azul grisáceo; verde y rojo se reservan para sube y baja. Todo es opaco.

### Primary
- **Azul de foco** (`accent`, #9fb4d6): aro de foco (2 px), caret de ordenación, enlaces `.link`, borde de campo con foco, marcador de entrada de las gráficas y marca de la fila seleccionada. Es el único acento de interfaz.

### Secondary
- **Verde sube** (`up`, #4fb586): variaciones positivas; también base del destello al cambiar un precio (rgba(79, 181, 134, 0.25)).
- **Rojo baja** (`down`, #e0675a): variaciones negativas, avisos y errores de formulario; borde izquierdo de 2 px del banner de error y color de la cifra de las tarjetas de Oportunidades.

### Neutral
- **Papel** (`paper`, #111315): fondo de la página, de la barra de pestañas y de los encabezados de tabla.
- **Superficie** (`surface`, #16191c): tarjetas, paneles, campos, cabecera de selector, tooltips, banners y hover de fila.
- **Tinta** (`ink`, #e6e6e3): texto principal, relleno de los botones primarios y subrayado de la pestaña activa.
- **Sobre tinta** (`on-ink`, #111315): texto sobre cualquier relleno de `ink` (botón primario, botón «Deshacer»). Mismo valor que `paper`, pero con otro papel semántico: se usa solo cuando el fondo es `ink`.
- **Apagado** (`muted`, #8a9098): texto secundario, encabezados de tabla, subtítulos, marcadores de posición.
- **Líneas**: `rule` #24282d (bordes de tarjeta, filas, rejilla de gráficas), `rule-strong` #31363c (hover de tarjeta, píldora deslizante de los selectores, bordes de elementos flotantes) y `field-line` #60666d (borde de campo, del botón secundario y pistas: 3,2:1 sobre `paper`, F-N1).
- **Sombra** `--shadow-tip` (0 1 px 2 px, negro al 40 %): solo el tooltip de las gráficas.
- **Opacos derivados** (sustituyen a los antiguos blancos translúcidos): `fill-2` #1b1f23 (hover del botón secundario), `fill-3` #24282d, `fill-4` #31363c; `hover` #1b1f23, `track` #24282d (esqueletos de carga y hover del aspa de quitar). Quedan como alias de los neutros anteriores; se prefiere usar `surface`, `rule` y `rule-strong` directamente.
- **Series de gráfica**: `series-1` a `series-6` (#6f9ad8 azul, #d98c58 naranja, #46aeb4 turquesa, #a595d9 violeta, #d681a2 rosa, #bda650 ocre) para medias, Bollinger, volumen, RSI, MACD y las líneas de Mi cartera y Fondos. Poco saturadas, todas con contraste de al menos 6:1 sobre `paper` y distinguibles entre sí.

### Contraste medido (sobre `paper` / sobre `surface`)
- `muted`: 5,78 / 5,48.
- `up`: 7,35 / 6,96.
- `down`: 5,55 / 5,26.
Todos cumplen AA para texto normal.

### Named Rules
**The Opaque Rule.** Toda superficie es un color sólido de la paleta; no se añaden blancos translúcidos ni gradientes. La única transparencia aceptada es el relleno de la curva de Oportunidades (`color-mix` al 8 %, plano) y el destello del precio.

**The On-Ink Rule.** Texto sobre un relleno `ink` usa `on-ink`, nunca `paper` ni un negro literal.

**The Meaning Rule.** Verde y rojo solo significan sube y baja (y error); no decoran. El azul solo significa foco, selección o enlace.

## Typography

**UI Font:** IBM Plex Sans (400, 500, 600, 700; con `system-ui, sans-serif`), variable `--font-ui`.
**Figures Font:** IBM Plex Mono (400, 500, 600, 700; con `ui-monospace, monospace`), variable `--font-num`. Las dos familias salen del propio proyecto (`@fontsource`, importadas en `frontend/src/main.tsx`), sin Google Fonts. Plex Mono solo en cifras.

**Character:** tipografía de herramienta. Contraste por familia (Sans para texto, Mono para cifras) más que por tamaño: nada pasa de 1,9 rem.

### Hierarchy
- **Titular de pestaña** (500, 1.75rem, 1.15, -0.01em): la frase del día, en dos líneas como máximo; la primera en `ink`, la segunda en `muted` (`.headline-dim`). `text-wrap: balance`. `h1` usa los mismos 1.75rem.
- **Cifra grande** (Mono 500, 1.9rem, 1, -0.01em, tabulares): dato protagonista de una tarjeta.
- **Title h2** (500, 1.35rem, -0.02em): títulos de panel.
- **Body** (400, 14px, 1.45): texto corrido; la base del documento es 14 px.
- **Cifras de tabla** (Mono 400, tabulares): las celdas con clase `.num` (o `.mono`) y los contadores `.count`; las celdas de texto (grupo, moneda, sector, veredicto, fechas en palabras) van en Sans.
- **Cifra del día** (`--text-figure`, Mono, 20px): `.day-figures dd`, con su etiqueta de `--text-label` (11px, `muted`) encima.
- **Label** (400, 12px, `muted`): encabezados de tabla, en Sans (11px en `.dense`); textos largos truncados `.long` a 0.87rem; el nombre junto al símbolo `.nm` a 12px.
- **Marca** «Dineros» en la barra (`--text-brand`, 17px): 600, interletraje 0.01em. Pestañas a `--text-tab` (14px).

### Named Rules
**The Tabular Rule.** Las cifras van siempre con números tabulares (`font-feature-settings: 'tnum'` en la raíz y `font-variant-numeric: tabular-nums` en celdas y cifras que cuentan) para que las columnas se alineen y no salten al cambiar.

**The Reserved Width Rule.** Una cifra que cuenta reserva el ancho de su valor final (`.count` con `data-final`); animarla nunca mueve la maquetación.

## Layout

Solo escritorio (portátil de 16" y monitor de 31"). Carril centrado que crece con la pantalla hasta `--rail` (1760 px), con margen lateral `--gutter` (`clamp(24px, 3vw, 56px)`), 32 px arriba y 96 px de aire final (`.page`). La barra de pestañas queda fuera de `.page`, a todo el ancho, pero su relleno lateral es el del carril: «Dineros» empieza donde empieza el titular, a cualquier ancho. Tablas densas (`.dense`): filas de `--row-h` (38 px) de una línea, símbolo en negrita y nombre `.nm` en `muted` a continuación. Franja de tres cifras `.day-figures` bajo el titular. El mosaico de Oportunidades (`.bento`) es de 6 columnas con filas de 150 px, flujo denso y huecos de 12 px. No hay diseño móvil ni de tableta. Las tablas se desplazan dentro de su contenedor y la primera columna queda fija a la izquierda. Filas de 14 px de relleno vertical. `--control-h` (32 px, en `:root`) es el alto común de los controles de una misma barra: en Comparar, el campo de búsqueda, el botón «Sectores e industrias» y los segmentados de la barra miden lo mismo para que se alineen en una fila.

**Espaciado.** Todo `margin`, `padding` y `gap` sale de la escala `--space-*` (2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48 y 96 px). El relleno vertical de un control sale de `--pad-control-y` (9 px, botón y campo), `--pad-tab-y` (5 px), `--pad-row-y` (3 px) o `--pad-badge-y` (1 px), para que su alto no cambie. Una prueba (`frontend/src/test/spacing-guard.test.ts`) falla si un CSS lleva un espaciado escrito a mano.

## Elevation & Depth

Sistema plano y opaco: la profundidad sale del contraste entre `paper` y `surface` y del borde de 1 px. No hay desenfoque de fondo ni halos. La única `box-shadow` de caja es la mínima del tooltip de las gráficas (0 1 px 2 px, negro al 40 %) para separarlo de la curva; el resto son marcas laterales internas de fila (inset 2 px `ink` en hover, 2 px `accent` en seleccionada).

### Named Rules
**The Flat-By-Default Rule.** Las tarjetas están planas en reposo. Solo las pulsables (`.card.is-clickable`) suben 1 px al pasar el puntero y su borde pasa a `rule-strong`; las demás (Aportado, Ganancia) no se mueven. No hay brillo.

## Shapes

Un solo radio: **6 px** (`--r`) en tarjetas, paneles, campos, botones, selectores, banners, tooltips, esqueletos y aviso «Deshacer». No hay píldoras; las únicas formas redondas son el punto de la barra de rango y sus equivalentes de gráfica. Los bordes son siempre de 1 px con `rule` (`field-line` en campos, `rule-strong` en elementos flotantes); el banner de error no lleva borde lateral de color: el color va en su texto (`down`).

## Components

### Buttons
- **Shape:** radio 6 px, relleno 9 px 18 px, peso 500.
- **Primary:** fondo `ink`, texto `on-ink`; al pasar el ratón el fondo pasa a `ink-hover` (#f4f4f1).
- **Secondary:** transparente, borde de 1 px `field-line`, texto `ink`; hover con fondo `fill-2`.
- **Disabled:** opacidad 0.45, cursor por defecto.
- **Pulsación:** se hunde a escala 0.97 (transición de 0.3 s).

### Inputs / Fields
- **Style:** borde de 1 px `field-line`, fondo `surface`, radio 6 px, relleno 9 px 12 px.
- **Focus:** aro de 2 px `accent` sin desfase y borde en `accent`.
- **Error:** texto en `down` de 0.87rem bajo el campo.

### Navigation
Barra a todo el ancho, `sticky` arriba (52 px de alto, fondo `paper`, línea inferior `rule`, laterales del carril), con «Dineros» a 17 px a la izquierda y las pestañas como texto de 14 px, activa en `ink` y las demás en `muted`. Un subrayado de 2 px `ink` (la píldora de SegPill reducida a línea, pegada al borde inferior) se desliza a la pestaña activa en 0.55 s. Nada a la derecha.
### Segmented selector (SegPill)
Caja `surface` con borde `rule` y radio 6 px; la píldora deslizante es un rectángulo `rule-strong`; el botón activo en `ink` con peso 500, los demás en `muted`. El estado accesible sigue en `aria-pressed`.

### Desplegable de casillas (CompareGroupPicker)
Botón secundario «Sectores e industrias» con una flecha fina en `muted` y `aria-expanded`; sin grupos que elegir queda desactivado (borde `rule-strong`, texto en `muted`, sin fondo). El panel es opaco (`surface`, borde `rule-strong`, radio 6 px, sin sombra), con dos bloques encabezados «Sectores» e «Industrias» (12 px, `muted`). Cada fila es una casilla (`accent-color: accent`) con el nombre del grupo, su recuento «· n» en Plex Mono y debajo las empresas con su muestra de color de serie (`series-1…6`, la misma de su línea). Fila desactivada en `muted` («no hay en <universo>» o límite de 6). Se cierra con el botón, con Escape (el foco vuelve al botón) o con un clic fuera; marcar no lo cierra.

### Selector «Ver empresas de…» (ComparePeers)
Bajo la tabla de comparación de Comparar (`.cmp-peers-bar`, tras la tabla que sigue a la gráfica), con la forma del desplegable de casillas: botón secundario «Ver empresas de…» (borde `field-line`, flecha en `muted`; con un grupo abierto añade su nombre en `muted` tras un filo `rule-strong`) y panel opaco sin sombra con «Sectores» e «Industrias». Las filas son botones (no casillas): nombre, recuento «· n» en Plex Mono y debajo las empresas con su muestra `series-1…6`; la abierta lleva fondo `hover` y un filo de 2 px `accent` a la izquierda; sin empresas en el universo, desactivada en `muted` con «no hay en <universo>». Elegir cierra el panel del selector y abre «Empresas de …» (un solo panel); no añade el grupo.

### Cards / Containers
Tarjeta de radio 6 px, fondo `surface`, borde `rule`, relleno 24 px. La destacada (`.card-feature`) es igual de plana; `--tone` solo da color a su cifra (rojo por defecto). En Oportunidades, mosaico de tres: una grande con la curva (línea de 1,5 px con relleno plano `color-mix` al 8 % debajo) y dos pequeñas; la cifra en `down` y la etiqueta de PER en una cajita con borde.

### Tables
Sin caja. Filas separadas por una línea `rule` (la última sin línea), encabezados en `muted` a 12 px sobre `paper` (necesario para el scroll horizontal), primera columna fija. Las tablas con filas pinchables llevan `table.rows-clickable`: cursor de mano y, en hover, fondo `surface` con una marca de 2 px `ink` a la izquierda. La fila seleccionada se tiñe de `surface` con una marca de 2 px `accent`. La barra de rango de 52 semanas es una pista lisa `rule-strong` con un punto `ink`, sin degradado.

### Marca «en zona», minigráfica y aviso
- **«en zona»** (`ZoneTag`, `.zone-tag`): etiqueta de 11 px con borde `accent` y texto `accent` junto al símbolo; la cifra que mete el valor en zona va recuadrada (`.zone-hit`, borde fino en `ink`, o en `down` si es la caída). `zoneReasons` decide qué cifra. Nunca dice «comprar».
- **Minigráfica** (`Sparkline`, `.spark`): línea de 1,4 px, `up` si el último cierre supera al primero, `down` si es menor; sin cierres, «—».
- **Aviso** (`StatusNotice`, `.notice`): `role="status"` siempre montado; solo cambia su contenido y vacío no ocupa sitio.

### Gráficas
Fondo transparente, rejilla en `rule`, líneas de 2 px, sin degradado bajo la serie (`LineChart` ya no lo tiene). Ejes y etiquetas en `muted`, 12 px, tabulares. Tooltips opacos en `surface` con borde `rule-strong`, radio 6 px, sin desenfoque. Colores `series-1` a `series-6`.

### Quitar con «Deshacer»
Aspa de 28 px en `muted` (opacidad 0.7; 1 al enfocar o en hover de fila), radio 6 px; tras quitar, un aviso fijo abajo-centro en `surface` con borde `rule-strong` y botón «Deshacer» en `ink`/`on-ink`.

## Motion

Curva única `--e: cubic-bezier(0.16, 1, 0.3, 1)` (salida exponencial). **Se queda:** el titular palabra a palabra (1 s, escalonadas a 55 ms, tope 500 ms), la entrada de tarjetas y filas (0.7 s, 60 ms por orden, tope 800 ms), las cifras que cuentan, las curvas que se dibujan (1,1 s), el punto de la barra de rango, el subrayado y las píldoras que se deslizan (0.55 s), el hundimiento de botones al pulsar, el destello del precio (`flash`, 1.2 s) y los pulsos de carga (`pulse` 1.4 s), que son información. **Se fue:** la deriva de los halos (la capa `.ambient`), el brillo radial que seguía al puntero (`.glow` y su manejador) y la elevación de 4 px de las tarjetas (ahora 1 px).

### Named Rules
**The Reduced-Motion Rule.** Con `prefers-reduced-motion: reduce` desaparecen entrada, deslizamiento, trazado de curvas y cuenta; todo aparece en su estado final. Las transiciones se limitan a opacidad, color, color de fondo y color de borde, a 150 ms. Se mantienen, por ser información, el destello del precio que cambia y los pulsos de carga (esqueletos, esqueleto de gráfica y el indicador de análisis).

**The No-Scroll Rule.** Nada depende del scroll, y la entrada completa dura como mucho ~1,5 s: el movimiento nunca retrasa leer un dato.

## Do's and Don'ts

### Do:
- **Do** usar superficies opacas: `paper` de fondo, `surface` para lo que se agrupa y `rule` para separar.
- **Do** poner `on-ink` como color de texto sobre cualquier fondo `ink`.
- **Do** usar IBM Plex Mono con números tabulares en toda cifra y reservar el ancho de las que cuentan.
- **Do** usar el radio `var(--r)` de 6 px en todo contenedor, campo y botón.
- **Do** marcar las filas pinchables con `table.rows-clickable` y dejar el cursor de mano solo ahí.
- **Do** mantener el foco visible: aro de 2 px `accent` con desfase de 2 px.
- **Do** contar con «reducir movimiento» en toda animación nueva; si el movimiento es información, justificarlo y mantenerlo explícitamente.
- **Do** escribir «—» donde Yahoo no da el dato.

### Don't:
- **Don't** añadir halos, brillos que sigan al puntero, `backdrop-filter`, degradados decorativos ni sombras de caja.
- **Don't** volver a píldoras ni a radios grandes (24 px).
- **Don't** usar blancos translúcidos para superficies ni `paper` como color de texto sobre `ink`.
- **Don't** usar verde o rojo como adorno ni añadir más acentos de interfaz.
- **Don't** añadir tema claro, imágenes de stock, emojis ni etiquetas de relleno.
- **Don't** dar a una tarjeta o fila cursor de mano si no es pinchable.
- **Don't** hacer que la animación dependa del scroll ni que retrase leer una cifra.
- **Don't** convertir la app en una landing: nada de secciones a pantalla completa ni botones de llamada a la acción decorativos.
