---

title: Benchmarks
description: La vitesse du moteur de comparaison.
source: 01e93df283f4
---

Ces benchmarks mesurent le moteur de comparaison : la différence de pixels, le traitement des régions, le rendu de l’image des différences, l’encodage et le décodage PNG. C’est la partie d’une vérification qui ne dépend pas du navigateur. La durée de la capture dépend de la page et du runner, et n’est pas mesurée ici. Les images sont synthétiques, semblables à des pages (des lignes de texte sur fond blanc) et générées avec une graine fixe : les résultats se comparent donc d’une machine et d’un commit à l’autre.

## Les lancer

```sh
pnpm --filter eyeshine build
cd apps/demo && node scripts/bench.mjs [--runs 15] [--json bench.json]
```

La matrice complète de CI (`.github/workflows/matrix.yml`, D-029) les lance sur une machine Linux hébergée par GitHub et affiche le tableau dans le résumé du job.

## Scénarios

Les cas de comparaison (`compare`) sont exécutés dans toutes les tailles du tableau ; les cas supplémentaires, en 1920×1080 :

- **identical** : aucun changement.
- **small-change** : un bloc de 120×20 px inversé, comme un mot modifié.
- **large-change** : la moitié inférieure inversée.
- **noise** : 1 % des pixels décalés de 3 niveaux, comme une variation d’anticrénelage ; c’est sous le seuil par défaut, donc 0 pixel différent.
- **« 20 ignore regions »** : le petit changement avec 20 rectangles ignorés.
- **« diff image »** : le rendu de l’image des différences.
- **PNG encode/decode** : encoder une image de 1920×1080 en PNG, puis la décoder.

## Résultats

### Station de travail

Node v22.22.0 · linux-x64 · AMD Ryzen 7 7800X3D 8-Core Processor · 15 exécutions par cas (médiane et p95, en ms)

{table 1: Cas | Taille | Mégapixels | Médiane (ms) | p95 (ms) | Mégapixels/s}

### Machine hébergée par GitHub (ubuntu-latest)

Node v24.22.3 · linux-x64 · AMD EPYC 9V45 96-Core Processor · 15 exécutions par cas (médiane et p95, en ms)

{table 2: Cas | Taille | Mégapixels | Médiane (ms) | p95 (ms) | Mégapixels/s}

C’est une machine virtuelle partagée : sa colonne p95 varie davantage d’une exécution à l’autre que celle de la station de travail.

## Lire les chiffres

- Les images identiques suivent le chemin rapide : environ 175 mégapixels/s à partir de 2 mégapixels (11,9 ms en 1920×1080, 43,8 ms en 1280×6000, 47,9 ms en 3840×2160).
- Le coût augmente avec la quantité de changement : large-change est le cas le plus lent, environ 16 mégapixels/s (545,8 ms en 3840×2160), car chaque pixel différent est classé et regroupé.
- Vérifier un viewport typique de 1280×800 prend environ 10 ms quand rien n’a changé (9,6 ms) et environ 25 ms pour un petit changement (24,3 ms).
- Encoder en PNG une capture Full HD (environ 78 ms) coûte plus cher que la comparer : 11,9 ms pour des images identiques et 50,6 ms pour un petit changement, en 1920×1080.
- Les deux machines sont proches. Dans les cas avec changements, celle de GitHub (Node 24) met de 9 % (1280×800) à 42 % (petit changement en 1920×1080) de temps en moins que la station de travail (Node 22) ; la version de Node est une raison probable, mais elle n’a pas été mesurée séparément.
