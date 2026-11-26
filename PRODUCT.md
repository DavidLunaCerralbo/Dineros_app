# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Una sola persona: un inversor particular. Usa Dineros a diario solo en ordenador, en pantallas de 1728 px y 2560 px de ancho, nunca en móvil ni tableta, para mirar cómo van los valores que sigue, su cartera y sus operaciones pasadas, y para comparar fondos antes de decidir.

## Product Purpose

Una app personal de seguimiento de acciones y fondos con datos de Yahoo Finance. Sirve para decidir con datos y con su grado de confianza: la app enseña datos, mide si una idea se distingue del azar y no recomienda. Cuatro propósitos de primer orden: ver de un vistazo qué valores de su lista cumplen sus umbrales (caída desde máximos, PER bajo) y seguirlos, ver cuánto vale y gana su cartera real, aprender de sus operaciones cerradas y probar si una idea aguanta frente al azar. Además, comparar fondos parecidos por rendimiento, riesgo y coste. Éxito: abrirla y saber en segundos cómo está todo y cuánto fiarse de cada cifra.

## Positioning

Hecha a la medida de una sola persona y de sus reglas: sus umbrales de oportunidad, su cartera con aportaciones y apuntes a mano, sus viajes de entrada y salida emparejados, sus fondos agrupados como él los piensa. Mi cartera e Histórico son parte central, igual que Seguimiento y Pruebas: se usan con operaciones reales.

## Operating Context

- Pestañas, una línea cada una:
  - Seguimiento: su lista de valores con métricas y minigráficas.
  - Novedades: los mayores movimientos del día en el S&P 500 o el IBEX 35, a elegir.
  - Oportunidades: valores que cumplen sus umbrales sobre Mi lista, IBEX 35 y S&P 500, con las pruebas vigiladas.
  - Mi cartera: posiciones vivas y cerradas por separado, con totales y series en euros.
  - Histórico: operaciones cerradas, entrada y salida emparejadas.
  - Fondos: búsqueda, ficha y comparación de fondos.
  - Pruebas: ideas probadas contra el azar, ejecutadas y guardadas, con la evidencia de patrones.
  - Comparar: valores o grupos (sectores e industrias) en una misma gráfica y tabla.
- La ficha de empresa se abre desde todas: gráfica con indicadores (medias 50/200, Bollinger, volumen, RSI, MACD), análisis técnico con «sin evidencia» cuando no se distingue del azar y rango esperado.
- Datos: Yahoo Finance, almacén de precios propio y tareas nocturnas (`nightly_update`).
- Uso local: backend Django en el 8000 y frontend Vite en el 5173, sin despliegue público.

## Capabilities and Constraints

- Backend Django + DRF (SQLite) y frontend React + Vite + TypeScript con CSS propio.
- Los datos vienen de Yahoo Finance (yfinance); Yahoo limita con HTTP 429 si se le pide mucho seguido, por eso las descargas van en bloque, cacheadas y guardadas en un almacén de precios propio que se refresca de noche.
- Todo en español, importes en euros salvo el precio de cada valor en su moneda.
- La app no recomienda comprar ni vender: enseña datos. Se dice «cumple tus umbrales», sin lenguaje de compra.
- Lo que Yahoo no da sale como «—».

## Brand Commitments

- Nombre: «Dineros».
- Identidad visual: la «terminal sobria», oscura y con movimiento, solo tema oscuro.

## Evidence on Hand

Los datos son los que cada instalación guarda en su base local. Mi cartera separa las posiciones cerradas de las vivas. No hay logo, fotos ni testimonios, y no se deben inventar.

## Product Principles

1. El dato manda: cada pantalla responde primero a «¿cómo está esto hoy?».
2. Nada se inventa: lo que Yahoo no da sale como «—».
3. Una sola app coherente: todas las pestañas hablan el mismo lenguaje visual.
4. El movimiento acompaña, nunca retrasa leer un dato.
5. Cada cifra dice cuánto fiarse de ella (casos, periodos, tramo reservado, sin evidencia).

## Accessibility & Inclusion

Contraste AA, foco visible, objetivos de al menos 24 px y respeto a «reducir movimiento».
