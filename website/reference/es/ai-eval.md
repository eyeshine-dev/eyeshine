---

title: Evaluación de la IA
description: Mide un modelo de visión con tus propias capturas.
source: 6af9c05cfc67
---

`eyeshine eval` mide cómo juzga un modelo de visión pares de capturas etiquetados **con el proceso real**: la misma comparación, las mismas reglas de región, los mismos recortes, prompts y políticas que en una ejecución de tests. Por eso los resultados predicen lo que hará el modelo en tu suite, no en un benchmark genérico.

```sh
eyeshine eval eval/dataset.json --runs 3 --json eval/results/<model>.json
```

- Se usa el proveedor configurado (con un proveedor `replay`, el de su `record`). La política de rescate se fuerza a `pass`; las explicaciones y la caché de veredictos se desactivan.
- También se usa la `temperature` de la configuración: para elegir una, cámbiala y vuelve a medir.
- `--runs N` repite cada caso: un caso es **inestable** cuando la decisión (aceptar, rechazar, sin respuesta) cambia de una vez a otra. Los modelos locales pueden cambiar de opinión con prompts ambiguos, y esto es justo lo que detecta.
- Métricas: aciertos sobre los casos respondidos, **tasa de falsos rescates** (regresiones que el modelo aceptaría: la métrica que importa para fiarse), falsos rechazos, errores y latencia media.

## Formato del conjunto de datos

`version: 1` y una lista de casos. Cada caso indica una baseline y una captura PNG (relativas al archivo del conjunto), reglas de región opcionales con zonas `rect` en píxeles de la imagen, qué se juzga (`"rescue"` o `{ "region": "<name>" }`) y la respuesta esperada (`"equivalent"` o `"different"`).

## Conjunto de datos de la demo

`apps/demo/eval/dataset.json` se genera con `pnpm eval:dataset` a partir de la demo Whisker Café: una ejecución normal y las diez variantes con regresiones de `regressions.json`, un caso por cada veredicto distinto de la IA (19 casos: 4 equivalentes y 15 distintos).

| Tipo                             | Casos                                                                                                                                                                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regiones de IA que deben aceptar | reloj 09:30:00 → 17:45:12, oferta distinta, fecha de reserva distinta                                                                                                                                     |
| Región de IA que debe rechazar   | oferta sustituida por un aviso de cierre                                                                                                                                                                  |
| Rescate que debe aceptar         | ruido de dibujado en el título (0,01 px de espaciado, solo suavizado de bordes)                                                                                                                           |
| Rescates que deben rechazar      | desplazamiento de la página, botón flotante movido 200 px (2 páginas), cambio de color, tamaño de letra (6 comprobaciones), plato que falta en la carta, cambio de precio, imagen rota (2 comprobaciones) |

## Resultados

| Modelo           | Aciertos | Falsos rescates | Falsos rechazos | Latencia media | Estables |
| ---------------- | -------: | --------------: | --------------: | -------------: | -------: |
| `nemochonk-nano` |  100,0 % |    0,0 % (0/45) |               0 |        1941 ms |    19/19 |
| `qwen4-35b`      |  100,0 % |    0,0 % (0/45) |               0 |         896 ms |    19/19 |

Cada modelo juzgó los 19 casos tres veces, sin errores y con temperatura `0`. Los dos se midieron en el mismo ordenador (RTX 5090), detrás de un servidor compatible con OpenAI: `nemochonk-nano` el 29-12-2026 y `qwen4-35b` el 14-12-2026. Resultados en bruto: `apps/demo/eval/results`.

### Límites de estos resultados

- El conjunto es pequeño y sale de la misma demo con la que se ajustaron los prompts: tómalo como un test de regresión de los prompts, no como una afirmación general de acierto. Ejecuta `eyeshine eval` con pares de tu propia aplicación antes de confiar un modelo a `rescue: "pass"`.
- Tiene muchas más regresiones reales que cambios inofensivos (15 de 19). Es a propósito, por la tasa de falsos rescates, pero dice poco de los falsos rechazos con dibujado ruidoso.
- Durante el desarrollo, el primer prompt de rescate también aceptaba «datos dinámicos, como las fechas», y el veredicto sobre una fecha distinta cambiaba de una grabación a otra. La solución (DECISIONS.md D-019) es la razón de que el contenido dinámico se describa con regiones de IA y de que el rescate solo acepte diferencias invisibles.
