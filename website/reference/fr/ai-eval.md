---

title: Évaluation de l’IA
description: Mesurer un modèle de vision sur vos propres captures.
source: 6af9c05cfc67
---

`eyeshine eval` mesure comment un modèle de vision juge des paires de captures étiquetées **avec le vrai processus** : la même comparaison, les mêmes règles de région, les mêmes extraits, prompts et politiques que lors d’une exécution de tests. Les résultats prédisent donc ce que le modèle fera dans votre suite, et non dans un benchmark générique.

```sh
eyeshine eval eval/dataset.json --runs 3 --json eval/results/<model>.json
```

- Le fournisseur configuré est utilisé (pour un fournisseur `replay`, celui de son `record`). La politique de sauvetage est forcée à `pass` ; les explications et le cache des verdicts sont désactivés.
- La `temperature` de la configuration est utilisée aussi : pour en choisir une, changez-la et mesurez de nouveau.
- `--runs N` répète chaque cas : un cas est **instable** quand la décision (accepter, rejeter, pas de réponse) change d’une fois à l’autre. Les modèles locaux peuvent changer d’avis avec des prompts ambigus, et c’est exactement ce que cela détecte.
- Mesures : exactitude sur les cas ayant reçu une réponse, **taux de faux sauvetages** (les régressions que le modèle accepterait : la mesure qui compte pour lui faire confiance), faux rejets, erreurs et latence moyenne.

## Format du jeu de données

`version: 1` et une liste de cas. Chaque cas indique une baseline et une capture PNG (relatives au fichier du jeu de données), des règles de région facultatives avec des zones `rect` en pixels de l’image, ce qui est jugé (`"rescue"` ou `{ "region": "<name>" }`) et la réponse attendue (`"equivalent"` ou `"different"`).

## Jeu de données de la démo

`apps/demo/eval/dataset.json` est généré par `pnpm eval:dataset` à partir de la démo Whisker Café : une exécution normale et les dix variantes avec régressions de `regressions.json`, un cas par verdict distinct de l’IA (19 cas : 4 équivalents, 15 différents).

| Type                              | Cas                                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Régions d’IA qui doivent accepter | horloge 09:30:00 → 17:45:12, promotion différente, date de réservation différente                                                                                                                            |
| Région d’IA qui doit rejeter      | promotion remplacée par un avis de fermeture                                                                                                                                                                 |
| Sauvetage qui doit accepter       | bruit de rendu du titre (0,01 px d’interlettrage, anticrénelage seulement)                                                                                                                                   |
| Sauvetages qui doivent rejeter    | décalage de la mise en page, bouton flottant déplacé de 200 px (2 pages), changement de couleur, taille de police (6 vérifications), plat absent du menu, changement de prix, image cassée (2 vérifications) |

## Résultats

| Modèle           | Exactitude | Faux sauvetages | Faux rejets | Latence moyenne | Stables |
| ---------------- | ---------: | --------------: | ----------: | --------------: | ------: |
| `nemochonk-nano` |    100,0 % |    0,0 % (0/45) |           0 |         1941 ms |   19/19 |
| `qwen4-35b`      |    100,0 % |    0,0 % (0/45) |           0 |          896 ms |   19/19 |

Chaque modèle a jugé les 19 cas trois fois, sans erreur et avec une température de `0`. Les deux ont été mesurés sur le même ordinateur (RTX 5090), derrière un serveur compatible OpenAI : `nemochonk-nano` le 29/12/2026 et `qwen4-35b` le 14/12/2026. Résultats bruts : `apps/demo/eval/results`.

### Limites de ces résultats

- Le jeu de données est petit et vient de la démo sur laquelle les prompts ont été réglés : voyez-y un test de régression des prompts, pas une affirmation générale d’exactitude. Lancez `eyeshine eval` sur des paires de votre propre application avant de confier `rescue: "pass"` à un modèle.
- Il penche vers les vraies régressions (15 sur 19), ce qui est voulu pour le taux de faux sauvetages mais dit peu de choses des faux rejets quand le rendu est bruité.
- Pendant le développement, le premier prompt de sauvetage acceptait aussi « les données dynamiques, comme les dates », et le verdict sur une date différente changeait d’un enregistrement à l’autre. La correction (DECISIONS.md D-019) explique pourquoi le contenu dynamique se décrit avec des régions d’IA et pourquoi le sauvetage n’accepte que des différences invisibles.
