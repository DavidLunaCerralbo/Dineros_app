# Etiquetado de niveles horizontales y anotaciones en gráficas de precios sin saturación

Contexto: gráfica de velas propia en React/SVG (~700 px, margen derecho 112 px con etiquetas finales «Media 50», «Media 200», «Precio»), bandas de soporte/resistencia con texto a la izquierda, cajas de patrón con nombre y líneas discontinuas «Confirmación»/«Anulación» con texto a la derecha dentro del área. Hoy: empujones de 14 px con anchura estimada.

## 1. Cómo lo resuelven las plataformas financieras (TradingView, lightweight-charts, etc.)

### Takeaway
El patrón dominante es separar «dónde está el nivel» (línea fina en el área de datos) de «qué valor/nombre tiene» (insignia de color en la escala de precios de la derecha), y resolver los choques solo en la escala, apilando insignias en 1-D alrededor de la del precio actual. El texto descriptivo sobre la línea es opcional y lo activa el usuario.

### Cited Findings
- En lightweight-charts, una línea de precio (`createPriceLine`) tiene `price`, `color`, `lineWidth`, `lineStyle`, `lineVisible`, `axisLabelVisible` (muestra el valor en la escala, por defecto `true`), `title` (texto en el panel), `axisLabelColor` (fondo de la insignia; por defecto, el color de la línea) y `axisLabelTextColor`. — [PriceLineOptions](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/PriceLineOptions)
- La opción `alignLabels` de la escala de precios (por defecto `true`) alinea las etiquetas de la escala para que no se solapen. — [PriceScaleOptions](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/PriceScaleOptions)
- En la v4.1.6 se mejoró el algoritmo de alineación para que las etiquetas no se salgan del área visible. — [release v4.1.6](https://newreleases.io/project/github/tradingview/lightweight-charts/release/v4.1.6)
- El algoritmo del código fuente (`_fixLabelOverlap` en `price-axis-widget.ts`): (1) toma como centro la coordenada de la etiqueta de la serie principal (el precio); (2) separa las etiquetas en «arriba» y «abajo» de ese centro; (3) ordena cada grupo del centro hacia fuera; (4) la etiqueta del centro ancla los dos grupos; (5) encaja dentro del eje las que están a menos de media altura del borde; (6) `recalculateOverlapping` recorre cada grupo y, si una etiqueta pisa a la anterior, la coloca justo a continuación (`prev − altura·dirección`); si el grupo se sale por el borde, lo desplaza entero hacia dentro hasta donde haya hueco libre. Es un barrido codicioso que no mueve nunca la etiqueta del precio. — [price-axis-widget.ts](https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/gui/price-axis-widget.ts)
- Las etiquetas de la última cotización y de las líneas de precio se pintan en la capa superior desde la v4.0 (issue #1046: la línea se pintaba encima de las insignias). — [Release notes 4.0](https://tradingview.github.io/lightweight-charts/docs/release-notes); [issue #1046](https://github.com/tradingview/lightweight-charts/issues/1046)
- En la herramienta «Línea horizontal» de TradingView, el texto junto a la línea solo aparece si se activa «Show Text», y hay desplegables de alineación del texto a lo largo de la línea; «Show Price» activa o desactiva el valor en el eje de precios. — [TradingView Wiki: Horizontal Line](https://www.tradingview.com/wiki/Horizontal_Line); [Soporte TradingView](https://www.tradingview.com/support/solutions/43000518124-horizontal-line-drawing-tool/)
- En TradingView se puede ocultar por indicador la etiqueta de la escala y los valores de la línea de estado (pestaña Style), y los ajustes globales de escalas y línea de estado mandan sobre los de cada indicador. — [Blog TradingView](https://www.tradingview.com/blog/en/hide-individual-indicator-values-29316)
- Guías de brókeres que integran TradingView describen en Escalas un submenú de etiquetas (nombre del símbolo, último precio, cierre previo, máximo/mínimo, nombre y valor del indicador) y un conmutador «No overlapping labels». Es una fuente secundaria. — [TradeLocker settings](https://support.tradelocker.com/en/articles/13833965-settings); [Tealstreet](https://docs.tealstreet.io/docs/trade/tradingview-settings)
- En NinjaTrader, la recomendación para los marcadores de precio de indicadores que se solapan en el eje Y es desactivar «Price Markers» o moverlos al lado izquierdo. — [Foro NinjaTrader](https://forum.ninjatrader.com/forum/ninjatrader-8/platform-technical-support-aa/1230467-not-have-indicator-price-values-overlap-on-y-axis)
- Los scripts de zonas S/R en TradingView suelen etiquetar la zona con tipo, precio, número de toques o tasa de rebote. — [Clean Support Resistance Zones](https://in.tradingview.com/script/4G9m6VRA-Clean-Support-Resistance-Zones)

### Inferences
- Para Dineros: llevar «Soporte», «Resistencia», «Confirmación» y «Anulación» al margen derecho de 112 px como insignias (rectángulo del color del nivel y texto corto con el precio o una abreviatura), en la misma columna que «Media 50», «Media 200» y «Precio», y resolverlas todas con un único apilador 1-D anclado en «Precio». Así se acaban los choques texto/vela, porque ya no hay texto dentro del área de datos.
- Las bandas pueden llevar dos insignias (borde superior e inferior) o una en el centro; la mejor opción es una sola en el centro, con un pequeño corchete vertical en el borde del área que indique la extensión de la banda.
- Los nombres de patrón («Doble suelo») no son niveles: es mejor un marcador pequeño (número o icono) en la esquina de la caja, con el nombre al pasar el ratón o en una lista lateral (ver sección 3).

### Gaps
- No encontré documentación oficial de Bloomberg Terminal, Yahoo Finance, Koyfin, thinkorswim ni TrendSpider sobre cómo etiquetan niveles o resuelven choques de etiquetas; la búsqueda de TrendSpider solo devolvió reseñas y scripts de terceros ([reseña](https://thesovereigninvestor.net/trendspider-review)).
- La redacción exacta del conmutador «No overlapping labels» de TradingView sale de fuentes secundarias, no de la ayuda oficial.

## 2. Algoritmos de colocación 1-D (apilado vertical)

### Takeaway
Para etiquetas en una columna (eje Y) basta un algoritmo determinista 1-D: el barrido codicioso de lightweight-charts, o la versión óptima de mínimo desplazamiento cuadrático, que se reduce a una regresión isotónica resuelta con PAV en O(n). Los métodos de fuerzas o de recocido simulado son para 2-D y dan resultados no deterministas.

### Cited Findings
- `unclutter1d` (npm) desplaza etiquetas en un eje 1-D para que no se solapen y minimiza el desplazamiento total con un algoritmo sencillo; admite etiquetas de longitudes distintas. — [unclutter1d](https://www.npmjs.com/package/unclutter1d) (resumen del buscador; la página devolvió 403)
- Labella.js (Twitter) coloca etiquetas en 1-D (líneas de tiempo): cada `Node` tiene posición ideal y anchura, las etiquetas se empujan hasta encontrar sitio, y el cálculo (`force.compute()`) va separado del dibujo (SVG, canvas…). — [labella.js](https://github.com/twitter/labella.js)
- `electroStatics_1D` (paquete R `aqp`) usa repulsión entre etiquetas cercanas y atracción hacia una secuencia uniformemente espaciada para mantener el desplazamiento pequeño; el paquete trae también `SANN_1D` (recocido simulado). — [aqp electroStatics_1D](https://rdrr.io/cran/aqp/man/electroStatics_1D.html)
- ggrepel: `direction = "y"` limita el movimiento al eje vertical y, junto con `nudge_x` y `hjust`, alinea las etiquetas en una columna; `box.padding` (0,25 líneas por defecto) fija el hueco entre etiquetas; los segmentos guía unen la etiqueta desplazada con su punto y solo se dibujan si superan `min.segment.length` (0,5 por defecto); con `max.overlaps` (10 por defecto) se descartan las etiquetas que chocan con demasiadas. — [ggrepel examples](https://ggrepel.slowkow.com/articles/examples.html)
- D3-Labeler usa recocido simulado con una energía que penaliza solapes etiqueta-etiqueta y etiqueta-ancla y la distancia al ancla (la variante de fitnr penaliza también cruces de guías); por defecto hace 1000 barridos de Monte Carlo. — [D3-Labeler (tinker10)](https://github.com/tinker10/D3-Labeler); [D3-Labeler (fitnr)](https://github.com/fitnr/D3-Labeler)
- d3fc-label-layout ofrece `layoutGreedy` (coloca en el orden dado y elige la posición con menos solape frente a las ya colocadas), `layoutAnnealing` (aleatorio, el resultado cambia entre ejecuciones) y `layoutRemoveOverlaps` (tras otra estrategia, quita primero la etiqueta con más área de solape). — [d3fc-label-layout README](https://cdn.jsdelivr.net/npm/d3fc-label-layout@5.1.0/README.md)
- PAV (pool adjacent violators) resuelve la regresión isotónica: recorre los valores ordenados, junta los pares adyacentes que violan la monotonía en un bloque con su media y retrocede; las implementaciones eficientes son lineales. — [Isotonic Regression](https://zeroentropy.dev/concepts/isotonic-regression/); [Spark MLlib](https://apache.googlesource.com/spark/+/refs/heads/master/docs/mllib-isotonic-regression.md)

### Inferences
- **Reducción a isotónica (deducción propia, no citada):** con las etiquetas ordenadas por y ideal `y_i`, alturas iguales `h` (más el hueco), se busca minimizar Σ(p_i − y_i)² con p_{i+1} − p_i ≥ h. Con el cambio z_i = y_i − i·h y q_i = p_i − i·h, la restricción pasa a q_{i+1} ≥ q_i: es una regresión isotónica de z, que PAV resuelve. Resultado: p_i = q_i + i·h. Cada bloque juntado queda centrado en la media de sus ideales, un resultado más equilibrado que el codicioso, que solo empuja hacia un lado.
- Pseudocódigo para TS (~30 líneas, sin dependencias):
  ```
  ordenar por y ideal; z[i] = y[i] - i*h
  bloques = []  // {suma, n}
  para cada z: push {z,1}; mientras haya ≥2 bloques y media(penúltimo) > media(último): fusionar
  expandir: q[i] = media del bloque de i; p[i] = q[i] + i*h
  encajar en [top, bottom]: si p[0] < top, desplazar todo; si p[n-1] > bottom, desplazar todo (si no cabe, ver sección 3)
  ```
  Para anclar «Precio» (que no se mueva, como en lightweight-charts), se puede darle un peso muy grande (PAV ponderado) o aplicar el barrido de lightweight-charts en dos mitades desde el ancla.
- Hay que medir el texto de verdad (`getBBox()` o `getComputedTextLength()` en un `<text>` oculto, o `canvas.measureText`) en lugar de estimar la anchura; en una columna de insignias con anchura fija solo importa la altura.
- Cuando una insignia queda a más de ~4 px de su nivel, conviene dibujar una guía corta (codo horizontal-vertical) del final de la línea a la insignia, al estilo de los segmentos de ggrepel con `min.segment.length`.
- Para 2-D (cajas de patrón) un codicioso por prioridad con 4 a 8 posiciones candidatas por caja (esquinas dentro y fuera) y descarte si no cabe (como `layoutGreedy` + `layoutRemoveOverlaps`) es suficiente; el recocido no compensa a esta escala.

### Gaps
- No encontré una referencia publicada que presente la reducción a regresión isotónica para etiquetas; es deducción propia y conviene probarla con tests.
- No pude leer el código de unclutter1d (403) para confirmar su algoritmo exacto.
- Observable Plot `dodge` (codicioso 1-D por orden) no se pudo leer (429).

## 3. Priorizar, ocultar y enlazar con una lista lateral

### Takeaway
Ninguna plataforma intenta mostrar todo a la vez: hay jerarquía (el precio siempre; los niveles, según su relevancia), etiquetas que se descartan cuando chocan demasiado, opciones para ocultar por elemento, y texto largo solo bajo demanda.

### Cited Findings
- lightweight-charts separa la visibilidad de la línea (`lineVisible`) de la de la insignia (`axisLabelVisible`) y del título (`title`), de modo que cada nivel puede tener solo línea, línea con insignia, o todo. — [PriceLineOptions](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/PriceLineOptions)
- TradingView permite ocultar la etiqueta de escala y los valores de cada indicador por separado, con ajustes globales por encima. — [Blog TradingView](https://www.tradingview.com/blog/en/hide-individual-indicator-values-29316)
- En la herramienta de línea horizontal, el texto junto a la línea es opcional («Show Text»). — [TradingView Wiki](https://www.tradingview.com/wiki/Horizontal_Line)
- ggrepel descarta las etiquetas que chocan con más de `max.overlaps` elementos; las etiquetas vacías no se dibujan, pero sus puntos siguen repeliendo. — [ggrepel](https://ggrepel.slowkow.com/articles/examples.html)
- d3fc `layoutRemoveOverlaps` oculta en lugar de recolocar, empezando por la de más solape. — [d3fc-label-layout](https://cdn.jsdelivr.net/npm/d3fc-label-layout@5.1.0/README.md)
- Datawrapper coloca las etiquetas de valor en los puntos más interesantes (picos y valles) a medida que se añaden, y dice que no se solapan entre sí ni con las líneas, también en móvil. — [Datawrapper blog](https://www.datawrapper.de/blog/automatically-label-values-in-line-charts)
- La guía de visualización de la UE avisa de que, con muchos elementos juntos, etiquetar cada uno directamente genera texto solapado. — [data.europa.eu: direct labelling](https://data.europa.eu/apps/data-visualisation-guide/direct-labelling)

### Inferences
- Prioridad propuesta para Dineros (de mayor a menor): Precio > Confirmación/Anulación del patrón activo > soporte/resistencia más cercanos al precio > Media 50/200 > resto de niveles. Si la columna no cabe tras el apilado, se ocultan las de menor prioridad, que quedan solo como línea y se ven al pasar el ratón.
- Patrones: marcador numerado (①②) en la caja y una lista lateral o leyenda bajo la gráfica («1 · Doble suelo · confirmado 12/03»). Al pasar el ratón o enfocar un elemento de la lista se resalta la caja (y se atenúa el resto, opacidad ~0,3); funciona en ambos sentidos. Así el nombre largo sale del área de datos.
- Textos cortos en las insignias: «S 182,40», «R 195,10», «Conf.», «Anul.», «M50», «M200»; el texto completo en `<title>`/tooltip y en la lista.

### Gaps
- No encontré documentación de plataformas financieras sobre el patrón «número en la gráfica + lista lateral con resaltado mutuo»; es una recomendación de diseño propia.

## 4. Accesibilidad y legibilidad (contraste, halo, espaciado, pantallas pequeñas)

### Takeaway
El texto que deba quedarse sobre datos necesita un halo (`paint-order: stroke`) o una insignia con fondo opaco, y tiene que cumplir 4,5:1 de contraste con lo que tenga detrás. Lo más sencillo es no poner texto sobre velas.

### Cited Findings
- `paint-order="stroke"` pinta el trazo antes que el relleno: solo queda visible la mitad exterior y forma un halo que mantiene el texto legible sobre fondos cargados sin adelgazar las letras. Funciona en `<text>` y es «Baseline widely available» desde enero de 2020. Ejemplo: `stroke="white" stroke-width="6" stroke-linejoin="round" paint-order="stroke"`. — [MDN paint-order](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/paint-order)
- WCAG 1.4.3: 4,5:1 para texto normal y 3:1 para texto grande (≥18 pt, o ≥14 pt en negrita, unos 24 px / 18,5 px). Se mide contra el fondo sobre el que se dibuja el texto, incluido el texto que aparece al pasar el ratón o al enfocar; un fondo sin contraste suficiente es un fallo (F83). — [WCAG 2.2 Understanding 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
- ggrepel usa `box.padding` (0,25 líneas por defecto) como espacio mínimo alrededor de cada etiqueta. — [ggrepel](https://ggrepel.slowkow.com/articles/examples.html)
- En móvil, Datawrapper mueve las etiquetas directas encima de la gráfica y muestra menos etiquetas en el eje X. — [Datawrapper line charts](https://datawrapper.de/charts/lines)
- Las etiquetas de Datawrapper se ajustan solas en la vista móvil. — [Datawrapper blog](https://www.datawrapper.de/blog/automatically-label-values-in-line-charts)

### Inferences
- Insignia: `<rect rx=3>` del color del nivel con texto blanco o negro, elegido calculando el contraste ≥4,5:1 con ese color (las insignias amarillas o verde claro necesitan texto oscuro). Altura ~16 px con fuente de 11 px; hueco mínimo de 2 px entre insignias (h = 18 en el apilador).
- Si algún texto se queda dentro del área (p. ej. el número de patrón), hay que darle halo con el color de fondo del tema (variable CSS, cambia en modo oscuro) y `pointer-events: none`.
- Bandas: relleno con opacidad baja (~0,08–0,12) y sin texto encima; el nombre va en la insignia.
- En anchuras pequeñas (<480 px): solo insignias de prioridad alta, y patrones en la lista bajo la gráfica.

### Gaps
- No encontré guías específicas de plataformas financieras sobre contraste de texto sobre velas.

## 5. Guías de visualización: etiquetado directo frente a leyenda

### Takeaway
La literatura de visualización prefiere el etiquetado directo (texto junto a la serie) a las leyendas, siempre que no genere solapes. Cuando hay demasiados elementos juntos, lo aceptado es apilar con guías, reducir el número de etiquetas o volver a una leyenda.

### Cited Findings
- Lisa Charlotte Muth (Datawrapper) sostiene que a menudo sobra la leyenda de colores porque las etiquetas directas explican los elementos de color; Datawrapper trae etiquetas directas en las gráficas de líneas. — [Datawrapper: color keys](https://www.datawrapper.de/blog/color-keys-for-data-visualizations)
- Gregor Aisch (vis4) considera las leyendas separadas el peor caso en gráficas de líneas. — [vis4: doing the line charts right](https://www.vis4.net/blog/doing-the-line-charts-right/) (según el resumen del buscador; no la leí entera)
- La guía de la UE describe dos opciones, leyenda de color o etiquetas junto a cada línea, y avisa de que con muchos elementos juntos el etiquetado directo se solapa; la mayoría de herramientas no lo ofrecen de serie. — [data.europa.eu: direct labelling](https://data.europa.eu/apps/data-visualisation-guide/direct-labelling); [labels and marks](https://data.europa.eu/apps/data-visualisation-guide/labels-and-marks)
- Jon Schwabish repasa estrategias de etiquetado de gráficas. — [Graph labeling strategies](https://jschwabish.substack.com/p/graph-labeling-strategies)
- Usuarios de Microsoft Fabric describen apilar o desplazar etiquetas, o volver a la leyenda, cuando varias líneas acaban en el mismo punto. — [Fabric Ideas](https://community.fabric.microsoft.com/idea/fbc_ideas/direct-labeling/4425869)

### Inferences
- En una gráfica financiera, las insignias de la escala derecha son una forma de etiquetado directo (alineadas con el nivel y del mismo color) que no estorba a los datos. Es la síntesis más limpia entre etiqueta directa y leyenda, y es lo que hace TradingView.
- Los patrones, al ser regiones con nombre largo, se parecen más a anotaciones: marcador y lista, o texto directo solo para el patrón activo o seleccionado.

### Gaps
- No leí el artículo de vis4 ni el de Schwabish completos; solo cito su tesis general según el buscador.
- No encontré estudios empíricos (artículos de investigación) que comparen etiqueta en el eje y etiqueta sobre la línea en gráficas financieras.
