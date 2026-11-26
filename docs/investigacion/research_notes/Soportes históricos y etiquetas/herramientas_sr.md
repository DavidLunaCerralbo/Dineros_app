# Cómo detectan soportes y resistencias (S/R) automáticos los productos de gráficos y las librerías de código abierto

## 1. TradingView: scripts integrados y de la comunidad (parámetros y cálculo de la fuerza)

### Takeaway
El patrón dominante en TradingView es: detectar pivotes (máximos y mínimos con N barras a cada lado), agruparlos en canales de anchura limitada (un % del rango reciente), puntuar cada canal por el número de pivotes y de barras que lo tocan, y mostrar solo los K más fuertes (6 por defecto en «Support Resistance Channels»), descartando los que se solapan. Las rupturas se marcan con cruces del cierre, a veces filtradas por volumen.

### Cited Findings
**«Support Resistance Channels» (LonesomeTheBlue), código Pine:**
- Parámetros y sus valores por defecto: `prd` («Pivot Period») = 10 (rango 4–30); `ppsrc` («Source») = 'High/Low' (o 'Close/Open'); `ChannelW` («Maximum Channel Width %») = 5 (rango 1–8); `minstrength` («Minimum Strength») = 1; `maxnumsr` («Maximum Number of S/R») = 6 (rango 1–10); `loopback` («Loopback Period») = 180 (rango 100–400). La descripción en prosa de la página habla de 290 de loopback, pero el código dice 180. — [Copia del código Pine en cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136)
- La anchura máxima del canal es un % del rango entre el máximo y el mínimo de las últimas 300 barras: `cwidth = (ta.highest(300) - ta.lowest(300)) * ChannelW / 100`. Un pivote solo entra en un canal si la anchura resultante cumple `wdth <= cwidth`. — [cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136); [página del script en TradingView](https://www.tradingview.com/script/Ej53t8Wv-Support-Resistance-Channels/)
- Fuerza = 20 puntos por cada pivote dentro del canal (`numpp := numpp + 20`) más 1 punto por cada barra del loopback cuyo high o low cae dentro del canal (`if high[y] <= h and high[y] >= l or low[y] <= h and low[y] >= l`). — [cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136)
- La selección es voraz: se toma el candidato más fuerte que cumpla `strength >= minstrength * 20`, se guarda su high y su low, se anulan (`-1`) los candidatos cuyos pivotes caen dentro de ese rango (así se eliminan los solapes) y se repite hasta un máximo de 10. Después se ordenan por fuerza. — [cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136)
- Con «Show Weak S/R levels» desactivado solo se muestran canales con al menos 2 pivotes. Cada vez que aparece un pivote nuevo se recalculan los canales. — [TradingView](https://www.tradingview.com/script/Ej53t8Wv-Support-Resistance-Channels/)
- Rupturas: solo se comprueban cuando el precio está fuera de todos los canales. Hay ruptura de resistencia con `close[1] <= top and close > top` y de soporte con `close[1] >= bottom and close < bottom`. Cada ruptura dispara una alerta y dibuja un triángulo. No hay lógica explícita de inversión de papel (flip): como el canal es una zona de precio, pasa a ser soporte o resistencia solo según quede por debajo o por encima del precio. — [cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136); [TradingView](https://www.tradingview.com/script/Ej53t8Wv-Support-Resistance-Channels/)
- Licencia MPL-2.0 según el port a Indie. — [Indie Script portal](https://indie-script.github.io/indicators/Support%20Resistance%20Channels/)

**LuxAlgo «Support and Resistance Levels with Breaks»:**
- Dibuja niveles de pivote simples con `Left Bars`, `Right Bars` y `Volume Threshold` (en %, aplicado a un oscilador de volumen). La «B» marca una ruptura con volumen por encima del umbral, y además se etiquetan las rupturas con mecha larga (Bull/Bear Wick). — [TradingView](https://www.tradingview.com/script/JDFoWQbL-Support-and-Resistance-Levels-with-Breaks/); [LuxAlgo library](https://www.luxalgo.com/library/indicator/support-and-resistance-levels-with-breaks.md)
- Valores por defecto según el port a ProRealTime (fuente secundaria): leftBars = 15, rightBars = 15, volumeThresh = 20. El oscilador compara una EMA rápida y una lenta del volumen, de 5 y 10 periodos. — [ProRealCode](https://www.prorealcode.com/prorealtime-indicators/support-and-resistance-levels-with-breaks/)

**Pivot Points High Low / Pivot Points Standard:**
- Los scripts de pivotes de máximos y mínimos usan `ta.pivothigh()` / `ta.pivotlow()` con longitudes izquierda y derecha. Varios scripts de la comunidad usan 10/10 por defecto, y «Smart High low Pivot Points» usa 15/15 para los máximos y 7/7 para los mínimos. No he podido confirmar el valor por defecto del indicador integrado. — [WONTON script](https://in.tradingview.com/script/jySWPxv0-Traditional-Pivots-Historical-painted-on-Real-Time-WONTON); [Smart High low Pivot Points](https://it.tradingview.com/script/77feH4a2-Smart-High-low-Pivot-Points); [LuxAlgo Pivot Points High Low](https://www.luxalgo.com/library/indicator/fcIyc96d-pivot-points-high-low-with-confirm-bar/)
- «Pivot Points Standard» no detecta S/R históricos: aplica fórmulas sobre la barra anterior del timeframe del pivote. Tradicional: P = (H+L+C)/3, R1 = 2P−L, S1 = 2P−H, R2 = P+(H−L), S2 = P−(H−L), hasta R5/S5. Tipos disponibles: Traditional, Fibonacci, Woodie, Classic, DM y Camarilla. En modo Auto usa pivotes mensuales en gráficos de 1D o más. «Number of Pivots Back» = 15, con un máximo de 500 líneas. — [TradingView Help: Pivot Points Standard](https://www.tradingview.com/support/solutions/43000521824-pivot-points-standard/)

**Volume Profile (VPVR / Visible Range):**
- POC = el precio con más volumen del periodo. HVN = picos de volumen (zonas de consolidación). LVN = valles de volumen, que el precio atraviesa rápido. La Value Area es el 70 % del volumen por defecto, delimitada por VAH y VAL. — [TradingView Help: Volume profile basic concepts](https://www.tradingview.com/support/solutions/43000502040-volume-profile-indicators-basic-concepts/)
- Visible Range: el perfil cubre el rango visible del gráfico. «Rows Layout» puede ser «Number of Rows» (con Row Size = número de filas) o «Ticks Per Row». Para los datos usa el primer timeframe de la secuencia 1, 5, 15, 30, 60, 240, 1D que dé menos de 5.000 barras. — [TradingView Help: VRVP](https://www.tradingview.com/support/solutions/43000703076-visible-range-volume-profile/)

### Inferences
- El esquema de LonesomeTheBlue se traslada directamente a 10 años de velas diarias en pandas: pivotes con `prd` de 10 a 20, anchura relativa al rango y K = 6, y puntuación «20·pivotes + toques». Ojo: el rango de 300 barras (~1,2 años) es una ventana local, y sobre 10 años convendría usar ATR o % del precio para que las zonas antiguas no salgan enormes o diminutas.
- La selección voraz con eliminación de solapes evita zonas duplicadas sin necesidad de un algoritmo de clustering.
- El tope de 6 niveles en total (no por lado) es la referencia más concreta de cuántos niveles mostrar.

### Gaps
- No he encontrado la fuente de «Auto Support Resistance» ni el valor por defecto exacto de «Pivot Points High Low» integrado.
- El valor por defecto de filas del VPVR (se suele citar 24) no aparece en la ayuda oficial que he consultado.

## 2. Productos comerciales: TrendSpider, Autochartist, pivotes de portales

### Takeaway
Los productos comerciales documentan poco el algoritmo. TrendSpider presenta los S/R horizontales como un mapa de calor (heatmap) de confluencia en una rejilla, más líneas de tendencia puntuadas por fórmulas. Autochartist exige al menos 3 toques en una banda estrecha. Los «pivot points» de portales como Investing.com o Barchart son fórmulas sobre el periodo anterior, no S/R históricos.

### Cited Findings
- TrendSpider, heatmaps: se coloca una rejilla fija de 40×60 celdas sobre el gráfico y el «calor» de cada celda depende del número de puntos que caen en ella. Más rojo significa más S/R. No funciona en escala logarítmica ni se refresca automáticamente. — [TrendSpider: Horizontal S/R Heatmaps](https://help.trendspider.com/kb/heatmaps/horizontal-support-and-resistance-heatmaps); [TrendSpider: Heatmaps](https://help.trendspider.com/kb/charting/heatmaps)
- La documentación de TrendSpider es inconsistente sobre la entrada del heatmap: unas páginas hablan de sumar las líneas de tendencia detectadas y otras de contar clusters de velas. — [How heatmaps are generated](https://help.trendspider.com/kb/heatmaps/how-heatmaps-are-generated-on-price-charts); [Types of automated analysis](https://help.trendspider.com/kb/charting/types-of-automated-analysis)
- TrendSpider, líneas de tendencia automáticas. «Analysis Type» puede ser Original (menos líneas, de largo plazo), Enhanced (más líneas) o Standard (mezcla). «Drawing Input» puede ser Wick (H/L) o Body (O/C). «Island (Gaps)» puede ser Respect (no cruzar gaps) o Ignore. «Quality» puede ser Most Relevant («the top one per cent» de las líneas), More Lines o All. Se descartan del filtro Most Relevant las líneas más alejadas del precio que un múltiplo del ATR(14), y las fórmulas de puntuación son editables. — [TrendSpider: Customization and tuning](https://help.trendspider.com/kb/automated-technical-analysis/customization-and-tuning)
- Autochartist, Key Levels: hacen falta al menos 3 toques dentro de un rango estrecho, y la importancia crece con el número de toques. — [Autochartist trader support](https://tradersupport.autochartist.com/en/knowledgebase/article/horizontal-support-resistance-levels)
- Autochartist, señales de ruptura (manual posiblemente antiguo): el objetivo es el propio key level y el stop es el último giro antes de la ruptura. — [Scribd: manual de señales Autochartist](https://www.scribd.com/document/341530759/trade-signals-EN-master-pdf)
- Los pivotes clásicos son fórmulas sobre el H/L/C de la barra anterior del periodo (ver la sección 1) y no tienen en cuenta toques históricos. — [TradingView Help: Pivot Points Standard](https://www.tradingview.com/support/solutions/43000521824-pivot-points-standard/)

### Inferences
- El heatmap de TrendSpider es, de hecho, un histograma 2D de densidad de puntos. Un equivalente barato es un histograma o KDE de pivotes por precio, que permite mostrar zonas «calientes» lejanas sin dibujar muchas líneas.
- La regla de Autochartist (≥ 3 toques) sirve como umbral mínimo para considerar «mayor» un nivel histórico.

### Gaps
- No he encontrado documentación pública de thinkorswim, TC2000 ni Koyfin sobre S/R automáticos; no he podido verificarlo dentro del presupuesto de búsquedas.
- La tolerancia exacta de los «toques» de Autochartist no está publicada.
- No he podido leer la página de Barchart sobre pivot points (el contenido llegó vacío).

## 3. Librerías y tutoriales de Python de código abierto

### Takeaway
Hay tres familias: (a) extremos locales más agrupación por distancia (aglomerativo con `merge_percent`, o un filtro voraz de separación), (b) densidad (KDE o histograma) sobre los precios de los pivotes, quedándose con los N picos, y (c) líneas de tendencia ajustadas (trendln, con Hough). Las librerías SMC añaden el estado «roto/barrido» con el índice de la vela que lo rompe.

### Cited Findings
- Tutorial con KDE (DEV Community): datos de 1 año de SPY diario ajustado. Los swings salen de `argrelextrema(highs, np.greater_equal, order=10)` y de los lows con `np.less_equal`. Después: `gaussian_kde(extremos, bw_method=0.015)`, una rejilla `np.linspace(min*0.98, max*1.02, 2000)` y los picos de densidad con `argrelextrema(density, np.greater, order=20)`, ordenados por densidad. Un pico se descarta si `abs(p - s)/precio_actual < 0.005` respecto a algún nivel ya elegido. `TOP_N_LEVELS = 6`, y cada nivel es soporte si está por debajo del precio actual y resistencia si no. Advertencia: en SciPy, `bw_method` escala la desviación típica de los datos, no está en unidades de precio. — [DEV Community](https://dev.to/ayratmurtazin/algorithmically-identifying-stock-price-support-and-resistance-in-python-4l5d)
- `day0market/support_resistance`: agrupa los pivotes con `AgglomerativeClustering`. `ZigZagClusterLevels` admite `peak_percent_delta`, `merge_distance`/`merge_percent`, `min_bars_between_peaks`, `peaks='All'` y `level_selector='median'`. `RawPriceClusterLevels` admite `bars_for_peak=21` y `use_maximums=True`. Un `TouchScorer` opcional puntúa los toques, cruces y pivotes cercanos; el README avisa de que es lento y de que sus pesos solo están en el código. — [GitHub day0market/support_resistance](https://www.github.com/day0market/support_resistance)
- `etnfrank/support_resistance` y una app en Hugging Face también usan clustering aglomerativo, y en la app el número de clusters (es decir, de niveles) es un deslizador. — [GitHub etnfrank](https://github.com/etnfrank/support_resistance); [Hugging Face](https://huggingface.co/spaces/Raaniel/Support-and-resistance/blob/main/app.py) (según el resumen del buscador; no he leído el código)
- K-Means: un notebook de nbshare elige K con el método del codo (`kneed.KneeLocator`) y avisa de que los niveles cambian con el rango de datos y con K. — [nbshare](https://www.nbshare.io/notebook/190163492/How-To-Calculate-Stocks-Support-And-Resistance-Using-Clustering) (según el resumen del buscador; no lo he leído entero)
- `trendln`: `calc_support_resistance(h, extmethod=METHOD_NUMDIFF, method=METHOD_NSQUREDLOGN, window=125, errpct=0.005, hough_scale=0.01, hough_prob_iter=10, sortError=False, accuracy=2)`. Métodos disponibles: NCUBED, NSQUREDLOGN, HOUGHPOINTS, HOUGHLINES y PROBHOUGH. Devuelve líneas con pendiente (no niveles horizontales), ordenadas por error estándar de la pendiente o por el área en el lado equivocado. — [PyPI trendln](https://pypi.org/project/trendln/)
- `smartmoneyconcepts`: `swing_highs_lows(ohlc, swing_length=50)`, `bos_choch(ohlc, swing_highs_lows, close_break=True)` (ruptura por cierre o por high/low, y devuelve `BrokenIndex`), `liquidity(ohlc, swing_highs_lows, range_percent=0.01)` (agrupa máximos o mínimos a menos del 1 % y devuelve `Swept`, el índice de la vela que barre el nivel) y `ob(..., close_mitigation=False)`. — [GitHub joshyattridge/smart-money-concepts](https://github.com/joshyattridge/smart-money-concepts)

### Inferences
- Para 10 años de datos diarios, KDE sobre pivotes con un filtro de separación relativa y top-N es simple, determinista y rápido. Encaja con pandas y SciPy, que ya hay en el backend.
- Para no perder niveles mayores, en vez de quedarse con «los 2 más cercanos por lado», se puede elegir el top-N global por fuerza (densidad o toques) y después repartirlo por lado: por ejemplo, los 2 más cercanos más los 2 o 3 más fuertes de cada lado.
- El campo `BrokenIndex`/`Swept` de smartmoneyconcepts es un buen modelo para guardar el estado de ruptura de cada zona.

### Gaps
- No he revisado `pandas-ta` (no tiene un indicador de S/R horizontales que yo conozca, sin verificar) ni `stock-pattern`.
- No he verificado las implementaciones con DBSCAN.

## 4. Heurísticas prácticas comunes (número de niveles, fusión, anchura, recencia, peso)

### Takeaway
En las fuentes revisadas se repiten: mostrar unos 6 niveles, fusionar o eliminar los cercanos (0,5 %–1 % del precio, o anchura ≤ 5 % del rango), exigir ≥ 2–3 toques, puntuar por pivotes y toques (o por densidad o volumen) y limitar la búsqueda con una ventana (loopback) o con la distancia al precio en ATR.

### Cited Findings
- Número de niveles: 6 por defecto (máximo 10) en LonesomeTheBlue; `TOP_N_LEVELS = 6` en el tutorial de KDE; «Most Relevant» = el 1 % superior de las líneas en TrendSpider. — [cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136); [DEV](https://dev.to/ayratmurtazin/algorithmically-identifying-stock-price-support-and-resistance-in-python-4l5d); [TrendSpider](https://help.trendspider.com/kb/automated-technical-analysis/customization-and-tuning)
- Fusión y anchura: canal ≤ 5 % del rango de 300 barras; separación mínima del 0,5 % del precio; `range_percent = 0.01`; `merge_percent` en el clustering aglomerativo. — [cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136); [DEV](https://dev.to/ayratmurtazin/algorithmically-identifying-stock-price-support-and-resistance-in-python-4l5d); [smartmoneyconcepts](https://github.com/joshyattridge/smart-money-concepts); [day0market](https://www.github.com/day0market/support_resistance)
- Fuerza mínima: ≥ 2 pivotes («Show Weak» desactivado) y ≥ 3 toques en Autochartist. — [TradingView](https://www.tradingview.com/script/Ej53t8Wv-Support-Resistance-Channels/); [Autochartist](https://tradersupport.autochartist.com/en/knowledgebase/article/horizontal-support-resistance-levels)
- Recencia y relevancia: loopback de 180 barras; descarte de líneas lejanas por múltiplos del ATR(14) en TrendSpider; las rupturas solo cuentan con volumen por encima de un umbral en LuxAlgo. — [cnblogs](https://www.cnblogs.com/lsgxeva/p/19063136); [TrendSpider](https://help.trendspider.com/kb/automated-technical-analysis/customization-and-tuning); [ProRealCode](https://www.prorealcode.com/prorealtime-indicators/support-and-resistance-levels-with-breaks/)
- Peso por volumen: el Volume Profile mide la importancia por el volumen negociado a cada precio (POC/HVN, Value Area del 70 %). — [TradingView Help](https://www.tradingview.com/support/solutions/43000502040-volume-profile-indicators-basic-concepts/)

### Inferences
- Propuesta trasladable (inferencia, no la usa ninguna fuente tal cual): (1) pivotes con order de 10 a 20 sobre 10 años; (2) zonas de anchura del 1 %–2 % del precio o de 0,5–1 ATR, con selección voraz y eliminación de solapes; (3) puntuación de 20 por pivote más 1 por toque, multiplicada opcionalmente por el volumen relativo y con un decaimiento suave por antigüedad; (4) fuerza mínima de ≥ 2–3 pivotes; (5) mostrar unas 6–8 zonas en total, garantizando las más cercanas de cada lado y añadiendo las «mayores» de toda la historia aunque estén lejos; (6) inversión de papel implícita: el papel de soporte o resistencia se recalcula según la posición del precio, y la ruptura se marca por cierre con su índice.
- Ninguna fuente revisada implementa una inversión de papel explícita con historial (por ejemplo, contar las veces que una zona cambió de papel). Esto podría ser un diferenciador, o simplemente innecesario.

### Gaps
- No he encontrado fuentes con evidencia empírica de qué K o qué anchura funcionan mejor; los valores son convenciones de los autores.
