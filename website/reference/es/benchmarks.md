---

title: Benchmarks
description: Lo rápido que es el motor de comparación.
source: 01e93df283f4
---

Estos benchmarks miden el motor de comparación: la diferencia de píxeles, las regiones, el dibujo de la imagen de diferencias y la codificación y decodificación de PNG. Es la parte de una comprobación que no depende del navegador. Lo que tarda la captura depende de la página y del runner, y aquí no se mide. Las imágenes son sintéticas, parecidas a páginas (líneas de texto sobre blanco) y generadas con una semilla fija, así que los resultados se pueden comparar entre máquinas y entre commits.

## Cómo ejecutarlos

```sh
pnpm --filter eyeshine build
cd apps/demo && node scripts/bench.mjs [--runs 15] [--json bench.json]
```

La matriz completa de CI (`.github/workflows/matrix.yml`, D-029) los ejecuta en una máquina Linux de GitHub y enseña la tabla en el resumen del job.

## Escenarios

Los casos de comparación (`compare`) se ejecutan con todos los tamaños de la tabla; los adicionales, a 1920×1080:

- **identical**: sin cambios.
- **small-change**: un bloque de 120×20 px invertido, como una palabra distinta.
- **large-change**: la mitad inferior invertida.
- **noise**: un 1 % de los píxeles desplazado 3 niveles, como el temblor del suavizado de bordes; está por debajo del umbral por defecto, así que hay 0 píxeles distintos.
- **«20 ignore regions»**: el cambio pequeño con 20 rectángulos ignorados.
- **«diff image»**: el dibujo de la imagen de diferencias.
- **PNG encode/decode**: codificar en PNG una imagen de 1920×1080 y volver a decodificarla.

## Resultados

### Estación de trabajo

Node v22.22.0 · linux-x64 · AMD Ryzen 7 7800X3D 8-Core Processor · 15 ejecuciones por caso (mediana y p95, en ms)

{table 1: Caso | Tamaño | Megapíxeles | Mediana (ms) | p95 (ms) | Megapíxeles/s}

### Máquina de GitHub (ubuntu-latest)

Node v24.22.3 · linux-x64 · AMD EPYC 9V45 96-Core Processor · 15 ejecuciones por caso (mediana y p95, en ms)

{table 2: Caso | Tamaño | Megapíxeles | Mediana (ms) | p95 (ms) | Megapíxeles/s}

Es una máquina virtual compartida: su columna p95 varía más de una ejecución a otra que la de la estación de trabajo.

## Cómo leer los números

- Las imágenes idénticas son el camino rápido: unos 175 megapíxeles/s a partir de 2 megapíxeles (11,9 ms a 1920×1080, 43,8 ms a 1280×6000 y 47,9 ms a 3840×2160).
- El coste crece con la cantidad de cambio: large-change es el caso más lento, unos 16 megapíxeles/s (545,8 ms a 3840×2160), porque cada píxel distinto se clasifica y se agrupa.
- Comprobar un viewport típico de 1280×800 tarda unos 10 ms si no ha cambiado nada (9,6 ms) y unos 25 ms con un cambio pequeño (24,3 ms).
- Codificar en PNG una captura Full HD (unos 78 ms) cuesta más que compararla: 11,9 ms con imágenes idénticas y 50,6 ms con un cambio pequeño, a 1920×1080.
- Las dos máquinas están cerca. En los casos con cambios, la de GitHub (Node 24) tarda entre un 9 % (1280×800) y un 42 % (cambio pequeño a 1920×1080) menos que la estación de trabajo (Node 22). La versión de Node es una razón probable, pero no se ha medido por separado.
