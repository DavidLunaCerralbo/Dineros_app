# Algoritmos para detectar y puntuar zonas de soporte/resistencia sobre todo el histórico diario

Nota sobre el alcance: búsqueda limitada (unas 20 llamadas). Varios PDF académicos (Osler 2000, Osler 2001/2003, Garzarelli et al., Chung & Bellotti) no se pudieron leer completos por estar comprimidos; de ellos solo se usan resúmenes y fragmentos verificables. Lo que no tiene fuente se marca como inferencia o laguna.

## 1. Detección de pivotes a varias escalas (fractal k grande, ZigZag, prominencia, pivotes semanales/mensuales)

### Takeaway
No he encontrado ninguna fuente que diga qué escala da niveles «mayores» en 10 años de datos diarios. Lo que sí hay son herramientas prácticas: `scipy.signal.find_peaks` con `prominence` y `distance`, y pivotes con fuerza izquierda/derecha mayor para recoger estructura macro. La escala hay que calibrarla. Por inferencia, la prominencia relativa (en %) es el filtro natural para separar giros mayores de giros menores.

### Cited Findings
- `find_peaks` admite `prominence` (umbral mínimo o el par mín/máx), `distance` (separación horizontal mínima en muestras; si dos picos están más cerca, elimina primero el menor), `width` y `wlen`, que limita la ventana del cálculo de prominencia y lo acelera en series largas. Las condiciones se evalúan en este orden: plateau_size, height, threshold, distance, prominence, width — [SciPy find_peaks](https://docs.scipy.org/doc/scipy/reference/generated/scipy.signal.find_peaks.html)
- Un tutorial en Python combina máximos y mínimos de `scipy.signal` con una KDE y detecta picos con `argrelextrema(..., order=20)`, es decir, ±20 muestras, en una rejilla de 2000 puntos — [DEV Community, Algorithmically identifying S/R in Python](https://dev.to/ayratmurtazin/algorithmically-identifying-stock-price-support-and-resistance-in-python-4l5d)
- En el indicador «Support & Resistance KDE» de TradingView, la fuerza izquierda/derecha del pivote es un parámetro, y su documentación dice que valores más altos capturan estructura más macro — [TradingView, Support-Resistance-KDE](https://www.tradingview.com/script/4XYcYFbA-Support-Resistance-KDE/)
- Según ChartSchool, los rangos estrechos y cortos (menos de unos dos meses) se prestan a niveles exactos, y los rangos largos y anchos (de muchos meses) a zonas — [StockCharts ChartSchool, Support & Resistance](https://chartschool.stockcharts.com/table-of-contents/chart-analysis/support-and-resistance)

### Inferences
- Con ±5 sesiones salen pivotes de swing semanal. Hay muchísimos en 10 años (cientos o miles), y casi cualquier nivel cercano al precio reúne 2 toques, lo que explica las zonas triviales a 0,02–0,4 ATR. Para niveles mayores conviene pasar a fractales de k≈20–60 sesiones (más o menos de 1 a 3 meses), a un ZigZag con umbral porcentual (por ejemplo 8–15 %, o un múltiplo de la volatilidad), o a `find_peaks` sobre log(precio) con prominencia mínima de X % (en log, la prominencia es directamente un porcentaje). Los valores concretos no tienen fuente; son puntos de partida que hay que calibrar.
- Calcular en log-precio hace que la prominencia sea comparable a lo largo de 10 años, cuando el precio puede haberse multiplicado varias veces.
- Un esquema multiescala razonable: pivotes menores (k=5) solo para la zona cercana al precio, y pivotes mayores (k grande o prominencia alta) para el histórico. A cada pivote se le asigna un peso según su escala.

### Gaps
- No encontré estudios que comparen el poder predictivo de los pivotes según su escala (k=5 frente a k=20 frente a pivotes mensuales).
- No encontré una fuente primaria con parámetros estándar de ZigZag (umbral en % o en ATR) para acciones en diario.

## 2. Agrupar pivotes en zonas: ancho fijo, relativo al ATR o en %; KDE, DBSCAN, k-means, aglomerativo, MeanShift

### Takeaway
La técnica con más implementaciones públicas es la KDE sobre el precio con detección de picos por prominencia. Varias de esas implementaciones trabajan en log-precio o escalan el ancho de banda con ATR o con el rango de la vela. En todas, el ancho de banda es lo que más condiciona cuántos niveles salen. No encontré evidencia formal que compare KDE, DBSCAN, k-means, aglomerativo o MeanShift.

### Cited Findings
- KDE con `scipy.stats.gaussian_kde`, `bw_method=0.015` (un factor sobre la desviación típica de los datos), picos con `argrelextrema(order=20)` en una rejilla de 2000 puntos y un filtro de separación mínima para que no salgan dos niveles casi idénticos. Un ancho de banda menor da clusters más finos; uno mayor fusiona zonas cercanas — [DEV Community](https://dev.to/ayratmurtazin/algorithmically-identifying-stock-price-support-and-resistance-in-python-4l5d)
- Estrategia de Freqtrade (velas de 12 h, cripto), detalles del código:
  - KDE ponderada sobre los últimos 365 log-cierres.
  - `bw_method = ATR(log H, log L, log C; 365) × atr_mult`, con `atr_mult` por defecto 3,2 y rango 2–4. Al ser un escalar, scipy lo aplica como factor sobre la covarianza de los datos.
  - Densidad evaluada en una rejilla de 200 puntos.
  - Picos con `find_peaks(pdf, prominence = 0,25 × max(pdf))`.
  - Pesos lineales de `first_w` = 1,6 (el más antiguo) a 1,0 (el más reciente). Con esos valores por defecto los precios antiguos pesan más, no menos.

  — [GitHub djienne, SUPPORT_RESISTANCE.py](https://raw.githubusercontent.com/djienne/YOUTUBE_STRATEGIES_FREQTRADE/5c660dd6211bab4ea894f6078b8ac99ed8014144/Experiences/SUPPORT_RESISTANCE/user_data/strategies/SUPPORT_RESISTANCE.py)
- Indicador «Support & Resistance KDE» de TradingView:
  - Cada pivote se convierte en un kernel lineal (triangular) cuyo ancho es el rango high−low de su vela, así que los pivotes volátiles reparten su peso en una banda más ancha.
  - Se suman los kernels y se toman los máximos locales.
  - Los candidatos se ordenan por densidad.
  - Se fusionan los niveles más cercanos que una distancia mínima (múltiplo del ATR).
  - Se muestran los N primeros, con un grosor de zona también en múltiplos del ATR.

  — [TradingView, Support-Resistance-KDE](https://www.tradingview.com/script/4XYcYFbA-Support-Resistance-KDE/)

### Inferences
- Ancho fijo en ATR actual frente a ancho en %: con 10 años de precios ajustados por dividendos y splits, el ATR actual en unidades de precio no representa la escala de los pivotes antiguos. Si el precio ajustado de 2016 era 1/4 del actual, 0,5 ATR actuales equivalen a un ancho porcentual 4 veces mayor en aquella zona. Agrupar en log-precio (ancho en %) o con el ATR de la fecha de cada pivote dividido por su precio (ATR% local) evita el problema. La implementación de Freqtrade lo hace en parte al calcular el ATR sobre log-precios. Esto es inferencia, sin estudio comparativo.
- Una KDE en log-precio ponderada por toque (peso = escala del pivote × reacción × decaimiento temporal) equivale a un clustering suave y da la «fuerza» directamente como altura del pico. La prominencia del pico en la densidad, como en Freqtrade, filtra niveles débiles.
- El aglomerativo con enlace completo y umbral de distancia en log-precio (por ejemplo 1–2 %) garantiza que ninguna zona sea más ancha que el umbral. Es determinista y no pide fijar el número de clusters, a diferencia de k-means. DBSCAN tiene parámetros parecidos (eps = ancho, min_samples = toques mínimos) y descarta el ruido de forma natural. Ninguna de estas preferencias tiene fuente.

### Gaps
- No encontré comparación empírica entre métodos de clustering para S/R, ni anchos de banda óptimos con respaldo estadístico.

## 3. Puntuación de fuerza: toques, recencia, volumen, reacción, tiempo cerca, cambios de polaridad, máximos y mínimos, números redondos

### Takeaway
La evidencia académica más directa (FX e intradía) respalda dos variables: el número de rebotes previos, que aumenta la probabilidad de un nuevo rebote, y el decaimiento con el tiempo. Los números redondos tienen apoyo microestructural (Osler, FX). En acciones, los niveles de S/R de los analistas coinciden con la profundidad del libro de órdenes (Kavajecz & Odders-White, RFS 2004). Para volumen en el toque, tamaño de la reacción, tiempo cerca del nivel y cambio de polaridad no encontré evidencia cuantitativa.

### Cited Findings
- Chung & Bellotti (2021), con datos intradía: un algoritmo heurístico encuentra niveles de S/R que invierten la tendencia a una tasa estadísticamente significativa. Los niveles con más rebotes previos tienen más probabilidad de volver a rebotar, y la probabilidad de rebote baja con el tiempo transcurrido. Los niveles no se explican por procesos AR(1) — [arXiv 2101.07410](https://arxiv.org/abs/2101.07410)
- Chung & Bellotti siguen el marco de evaluación de Garzarelli et al. (2014): un rebote es que el precio entra en el nivel y sale por el mismo lado — [resumen de búsqueda de arXiv 2101.07410 / EconPapers](https://econpapers.repec.org/paper/arxpapers/2101.07410.htm)
- Garzarelli, Cristelli, Zaccaria & Pietronero (Scientific Reports 2014; arXiv 2011), con acciones: definen un criterio cuantitativo para candidatos a soporte (mínimo local) y resistencia (máximo local). En esos niveles el precio tiene más probabilidad de rebotar que de cruzar, lo que interpretan como una «profecía autocumplida» — [RePEc arXiv 1110.5197](https://ideas.repec.org/p/arx/papers/1110.5197.html); [PDF LIMS](https://lims.ac.uk/wp-content/uploads/garzarelli2014memory.pdf)
- Osler (2000), FX intradía: niveles publicados por 6 firmas, contrastados con cotizaciones minuto a minuto (9:00–16:00 NY) frente a 10.000 conjuntos de niveles arbitrarios. Los niveles publicados ayudan a predecir interrupciones de tendencia intradía. El poder varía según divisa y firma, las firmas coinciden poco entre sí, y el poder predictivo dura al menos 5 días hábiles — [FRBNY EPR, Support for Resistance (PDF)](https://resources.newyorkfed.org/medialibrary/media/research/epr/00v06n2/0007osle.pdf); [resumen FRBNY](https://www.newyorkfed.org/research/epr/00v06n2/0007osle.html)
- Cifra de una fuente secundaria, sin verificar en el original: 60,8 % de rebotes en los niveles publicados frente a 56,2 % en los arbitrarios — [energyexch.com (secundaria)](https://www.energyexch.com/thread/post/1776200). Contrastar con el PDF de la FRBNY.
- Osler (2001, Staff Report 125; publicado en el Journal of Finance en 2003), órdenes condicionales de un gran banco de FX:
  - Las órdenes take-profit y stop-loss se agrupan fuertemente en números redondos, que se usan con frecuencia como S/R.
  - Los take-profit tienden a frenar la tendencia (reversión); los stop-loss tienden a intensificarla (aceleración tras la ruptura).
  - El patrón difiere entre los dos tipos de orden y entre stops de compra y de venta.

  — [Fed in Print, SR 125](https://fedinprint.org/item/fednsr/12305); [IDEAS SR 125](https://ideas.repec.org/p/fip/fednsr/125.html)
- Detalle de Osler 2003 según resumen secundario: los take-profit se agrupan en el propio número redondo y los stop-loss justo más allá. El 9,9 % del valor de los take-profit ejecutados terminaba en 00, frente al 3,8 % de los stop-loss y al 1 % esperado con una distribución uniforme — [resumen vía búsqueda; JF 10.1111/1540-6261.00588](https://zendy.io/title/10.1111/1540-6261.00588). Cifras no verificadas en el original.
- Kavajecz & Odders-White (RFS 2004, acciones): los niveles de S/R coinciden con picos de profundidad en el libro de órdenes limitadas, y las señales de medias móviles informan de dónde está esa profundidad respecto a la cotización. Los autores concluyen que el análisis técnico localiza liquidez que ya existe en el libro — [IDEAS RFS 17(4) 1043-1071](https://ideas.repec.org/a/oup/rfinst/v17y2004i4p1043-1071.html)
- ChartSchool: un soporte queda «bien establecido» tras una segunda prueba exitosa, y los soportes y resistencias rotos pueden invertir su papel. No da números — [ChartSchool](https://chartschool.stockcharts.com/table-of-contents/chart-analysis/support-and-resistance)
- Fuentes divulgativas tratan los números redondos como zonas, no líneas, y avisan de que «fallan con regularidad» — [LuxAlgo, Round Numbers](https://www.luxalgo.com/library/concept/round-numbers/)

### Inferences
Fórmula de puntuación propuesta (sin fuente; combina las variables con respaldo):

score = Σ_toques w_escala · w_reacción · exp(−ln2 · edad / H) + bonus_extremos + bonus_redondo + bonus_volumen

- w_escala: mayor para pivotes mayores (prominencia alta).
- w_reacción: el movimiento posterior al toque medido en % o en ATR% local, recortado (por ejemplo, a 3).
- H: vida media, quizá de 1 a 3 años en diario, para que los niveles de hace 8 años no desaparezcan del todo. Chung & Bellotti justifican el decaimiento, pero su escala es intradía y no da la vida media para diario.
- bonus_extremos: máximo o mínimo histórico, de 52 semanas, etc.
- bonus_redondo: solo un bonus pequeño, porque la evidencia de Osler es de FX y los precios ajustados desplazan los redondos del pasado.
- bonus_volumen: volumen de la sesión del toque relativo a su media.

Matices:
- Los números redondos deben evaluarse sobre el precio sin ajustar, que es el que veían los operadores. En precios ajustados por dividendos, un 50,00 de 2017 ya no aparece como 50,00. En el gráfico ajustado, el bonus de número redondo solo tiene sentido para los niveles cercanos al precio actual (sin ajuste reciente).
- Un cambio de polaridad (el nivel actuó como soporte y como resistencia) puede contarse como toques de ambos lados. Es práctica habitual de los chartistas, no evidencia cuantitativa.

### Gaps
- No encontré evidencia cuantitativa sobre volumen en el toque, tamaño de la reacción, tiempo cerca del nivel ni cambio de polaridad como predictores de rebote.
- No obtuve las tablas de probabilidad condicional de rebote de Garzarelli et al. ni de Chung & Bellotti: no pude leer los PDF.
- Toda la evidencia de números redondos es de FX (Osler). Para acciones en diario no encontré estudio.

## 4. Perfil de volumen (VPVR, nodos de alto volumen, POC, área de valor) a partir de barras diarias

### Takeaway
Se aproxima repartiendo el volumen de cada barra diaria entre los cajones de precio que toca su rango high−low, de forma proporcional o equitativa, o asignándolo entero al precio típico. El POC es el cajón con más volumen y el área de valor se obtiene expandiendo desde el POC hasta reunir alrededor del 70 % del volumen. No encontré evidencia empírica revisada por pares de que los nodos de alto volumen o el POC funcionen como S/R; solo afirmaciones de divulgadores y vendedores de indicadores.

### Cited Findings
- Reparto proporcional: el volumen de cada barra se reparte entre las filas en proporción al solapamiento de cada fila con el rango high−low (peso = solape / rango × volumen). Otro modo asigna todo el volumen a un cajón usando el precio típico (H+L+C)/3. El área de valor se fija por defecto en el 70 % — [TradingView, Fixed Range Volume Profile ApexFlow](https://www.tradingview.com/script/MKcYFqdB-Fixed-Range-Volume-Profile-ApexFlow/)
- Reparto equitativo: Wealth-Lab divide el volumen de la barra a partes iguales entre los cajones que toca. Por ejemplo, 100.000 de volumen sobre 4 cajones da 25.000 en cada uno — [Wealth-Lab, VolumeProfile API](https://www.wealth-lab.com/Support/ApiReference/VolumeProfile)
- La aproximación con barras diarias puede cometer errores grandes en sesiones volátiles; los datos intradía son más precisos — [Wealth-Lab forum, Volume Profiles Completed](https://wealth-lab.com/Discussion/Volume-Profiles-Completed-7296)
- AmiBroker ofrece un histograma «Volume At Price» (VAP) — [AmiBroker guide](https://www.amibroker.com/guide/t_vap.html)
- Afirmaciones divulgativas sin contraste: los nodos de alto volumen reflejan «aceptación» y frenan el precio; se suele considerar el POC el nivel de S/R más importante; los nodos de alto volumen se correlacionan con los swings que definen los S/R — [LuxAlgo, Volume Profile](https://www.luxalgo.com/library/concept/volume-profile.md); [Topstep](https://topstep.com/?p=16051)
- Evidencia indirecta en acciones: los S/R coinciden con la profundidad del libro (Kavajecz & Odders-White). Es profundidad de órdenes, no volumen negociado — [IDEAS](https://ideas.repec.org/a/oup/rfinst/v17y2004i4p1043-1071.html)

### Inferences
- Sobre 10 años, el perfil debe construirse en log-precio con cajones de ancho porcentual fijo (por ejemplo 0,5–1 %) y con el volumen en unidades monetarias (volumen × precio típico). Si no, los splits ajustados inflan el volumen en acciones de los años antiguos. Además conviene aplicar decaimiento temporal. Sin fuente.
- El perfil sirve como señal de confirmación: un bonus en la puntuación para las zonas de pivotes que caen en un nodo de alto volumen. No conviene usarlo como fuente principal de niveles, porque falta evidencia.

### Gaps
- No encontré ningún estudio académico que mida rebotes en nodos de alto volumen o en el POC frente a niveles aleatorios.

## 5. Rupturas e invalidación: cuándo una zona está rota y cuándo ha cambiado de polaridad

### Takeaway
Las fuentes encontradas no cuantifican la ruptura. ChartSchool solo dice que una perforación mínima (un cierre «un octavo» por debajo) no debería contar como ruptura, que tras romperse el nivel puede invertir su papel y que tras la ruptura hay que fijar niveles nuevos. Osler da el mecanismo de la aceleración tras la ruptura: se disparan los stop-loss agrupados justo más allá del nivel.

### Cited Findings
- ChartSchool: no parece lógico considerar roto un soporte porque cierre un octavo por debajo; describe rupturas falsas anuladas después; tras la ruptura, el soporte puede pasar a ser resistencia — [ChartSchool](https://chartschool.stockcharts.com/table-of-contents/chart-analysis/support-and-resistance)
- Los stop-loss se agrupan justo más allá de los números redondos y aceleran el movimiento cuando el nivel se cruza (FX) — [Fed in Print SR 125](https://fedinprint.org/item/fednsr/12305)
- La definición operativa de Garzarelli y de Chung & Bellotti: rebote si el precio entra en la franja del nivel y sale por el mismo lado; cruce si sale por el lado opuesto — [EconPapers 2101.07410](https://econpapers.repec.org/paper/arxpapers/2101.07410.htm)

### Inferences
Regla propuesta (sin fuente):
- Ruptura: N ≥ 2 cierres consecutivos más allá del borde exterior de la zona, o un cierre a más de m × ATR% local (por ejemplo, m = 1) del borde.
- Cambio de polaridad: tras la ruptura, el nivel no se borra; pasa al otro lado con sus toques conservados, quizá con un bonus si luego se confirma un rebote desde el nuevo lado.
- Invalidación: dos rupturas en sentidos opuestos sin reacción, porque el nivel ha pasado a ser zona de congestión.

Esta regla es coherente con la definición entra/sale de la literatura de bounce.

### Gaps
- No encontré estudios que fijen el número de cierres o el porcentaje de perforación óptimos en acciones en diario.

## 6. Selección para mostrar: cuántas zonas, ventana de precio, deduplicación, cercanas frente a históricas

### Takeaway
Las implementaciones públicas ordenan por densidad o puntuación, fusionan los niveles más cercanos que una distancia mínima (en ATR) y muestran los N primeros. Ninguna fuente justifica un N concreto. El fallo actual de la app, quedarse con los 2 más cercanos por distancia, es justo lo contrario: ordena por cercanía en lugar de por fuerza.

### Cited Findings
- TradingView KDE: ordena por densidad, fusiona por distancia mínima en múltiplos de ATR y muestra los N primeros, con N configurable — [TradingView](https://www.tradingview.com/script/4XYcYFbA-Support-Resistance-KDE/)
- Tutorial DEV: filtro de separación mínima entre niveles para no duplicar — [DEV Community](https://dev.to/ayratmurtazin/algorithmically-identifying-stock-price-support-and-resistance-in-python-4l5d)
- Freqtrade: solo se quedan los picos con prominencia ≥ 25 % del máximo de densidad, un umbral relativo en lugar de un N fijo — [GitHub djienne](https://raw.githubusercontent.com/djienne/YOUTUBE_STRATEGIES_FREQTRADE/5c660dd6211bab4ea894f6078b8ac99ed8014144/Experiences/SUPPORT_RESISTANCE/user_data/strategies/SUPPORT_RESISTANCE.py)

### Inferences
Algoritmo de selección propuesto (sin fuente):
1. Calcular todas las zonas con su puntuación.
2. Deduplicar: fusionar las que estén a menos de d % (por ejemplo, 1,5–3 % en log-precio), quedándose con la de mayor puntuación.
3. Descartar las zonas a menos de ~0,5 ATR del precio actual: el precio ya está dentro de ellas y no informan. Opcionalmente, marcar «precio en zona».
4. Elegir el top N por puntuación (N ≈ 6–8 en total) dentro del rango visible del gráfico, o dentro de ±X % (por ejemplo ±30 %).
5. Garantizar al menos 1–2 zonas por encima y 1–2 por debajo: la de mayor puntuación de cada lado, no la más cercana.
6. Añadir siempre los extremos mayores (máximo y mínimo histórico, de 52 semanas) si caen en el rango visible.

Mostrar la puntuación (grosor u opacidad) ayuda a distinguir las zonas mayores de las menores.

### Gaps
- No hay evidencia sobre el número óptimo de zonas que mostrar ni sobre el tamaño de la ventana.

## 7. Evidencia académica: qué rasgos hacen un nivel más predictivo que uno aleatorio

### Takeaway
Con evidencia, los niveles predicen rebotes por encima del azar:
- Osler 2000, FX intradía: rebote en ~61 % frente a ~56 % en niveles aleatorios (dato secundario).
- Garzarelli 2014, acciones intradía.
- Chung & Bellotti 2021, intradía.

Lo que aumenta la probabilidad de rebote es el número de rebotes previos y la recencia (decaimiento). Los números redondos y la profundidad del libro (Osler; Kavajecz & Odders-White) explican el mecanismo. La evidencia es casi toda FX o intradía; no encontré estudios con 10 años de datos diarios de acciones.

### Cited Findings
- Osler 2000: los niveles publicados predicen interrupciones intradía frente a 10.000 conjuntos de niveles arbitrarios; poder heterogéneo; persiste al menos 5 días — [FRBNY PDF](https://resources.newyorkfed.org/medialibrary/media/research/epr/00v06n2/0007osle.pdf)
- Garzarelli et al.: rebotar es más probable que cruzar en los niveles seleccionados; efecto memoria y autocumplido — [IDEAS](https://ideas.repec.org/p/arx/papers/1110.5197.html)
- Chung & Bellotti: más rebotes previos implica más probabilidad de rebote; la probabilidad decae con el tiempo; los niveles no se explican por AR(1) — [arXiv 2101.07410](https://arxiv.org/abs/2101.07410)
- Kavajecz & Odders-White 2004: los S/R coinciden con la profundidad del libro en acciones — [IDEAS](https://ideas.repec.org/a/oup/rfinst/v17y2004i4p1043-1071.html)
- Osler 2001/2003: agrupamiento de órdenes en números redondos; los take-profit producen reversión y los stops aceleración — [Fed in Print](https://fedinprint.org/item/fednsr/12305)
- Hay trabajos de ML posteriores (Chan et al., Mathematics 2022: añadir variables de S/R aumentó la rentabilidad agregada un 65 % en 8 pares de divisas; DeepSupp, arXiv 2507.01971, autoencoder con atención para soportes). Solo los vi en un resumen de búsqueda y no los verifiqué — [DOAJ Mathematics 2022](https://doaj.org/article/6d6d219ab2254ef083d1bfe309fe9bd7); [emergentmind 2507.01971](https://www.emergentmind.com/papers/2507.01971)

### Inferences
- Las dos variables con mejor respaldo, número de toques y decaimiento temporal, son justo las que la app ya tiene (toques) o le faltan (decaimiento). Lo que falla es la selección por cercanía, no tanto la detección.
- Trasladar a diario resultados de rebote medidos en intradía y FX es una extrapolación.

### Gaps
- No pude leer las tablas de los PDF de Osler 2000, Garzarelli 2014 ni Chung & Bellotti; faltan cifras exactas y anchos de franja.
- Atención: arXiv 1805.12153, que salió en la búsqueda como «Machine learning for bounce calculation», es un artículo de física (efecto túnel cuántico), no de S/R. No debe citarse.
- No encontré estudios sobre acciones en diario a 10 años que comparen pivotes mayores frente a menores, volumen en el toque o cambios de polaridad.
