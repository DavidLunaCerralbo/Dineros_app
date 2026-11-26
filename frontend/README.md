# Frontend de Dineros

- Arrancar: `npm ci` la primera vez y `npm run dev` (puerto 5173); `/api` se redirige al backend en el 8000.
- Probar: `npx vitest run` (con `TZ=America/New_York` fijada en `vite.config.ts`).
- Linter: `npm run lint` (`oxlint --deny-warnings`: cualquier aviso falla).
- Los espaciados salen de `--space-*` y `--pad-*` (`src/styles/base.css`); `src/test/spacing-guard.test.ts` falla si un CSS lleva uno escrito a mano.
- Las fuentes (IBM Plex Sans y Mono) salen de `@fontsource`: tras `npm ci` funcionan sin internet.
