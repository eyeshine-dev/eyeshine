---

title: Relire ce que l’IA a sauvé
description: Approuver, rejeter et mettre à jour ; l’interface de relecture et l’éditeur de régions.
source: 4d850c508439
---

Avec `ai.rescue: "review"`, une vérification qui échoue à la comparaison des pixels, mais que l’IA juge équivalente, devient **`ai-rescued`** : le test passe (en ambre dans les rapports) et l’exécution note une **relecture en attente**.

```sh
eyeshine update <checkId...>               # le changement reste : la capture devient la baseline
eyeshine approve <checkId...>              # une différence ponctuelle : la baseline est conservée
eyeshine approve --all-pending --reason "anti-aliasing only"
eyeshine reject <checkId...> --reason "the badge is cut"   # c’est un bug : les exécutions suivantes échouent
```

`approve` ne change pas la baseline, contrairement à d’autres outils. L’approbation est gardée dans `.eyeshine`, qui n’est pas dans Git : la CI et les autres personnes seront donc de nouveau interrogées tant que la différence est là. Quand un changement reste, utilisez `update` et versionnez la nouvelle image.

- **Changer d’avis :** décidez de nouveau, avec une autre commande ou un autre bouton ; c’est la dernière décision qui compte. Après `update`, l’image précédente est dans Git tant que vous n’avez pas versionné la nouvelle : `git restore <baseline>`.
- Les commandes agissent sur la dernière exécution (`--run <id>` pour une autre) et réécrivent son manifeste et son rapport HTML.
- Le nom de la personne qui relit vient de `--by`, de `EYESHINE_REVIEWER` ou de `git config user.name`.
- Les décisions sont liées aux preuves : la baseline et les pixels modifiés qu’aucune région ne couvre. Elles sont gardées dans `.eyeshine/reviews.json` et valent pour les exécutions suivantes tant que ces différences sont les mêmes. Ce qui change dans une région qui passe (une horloge ignorée, une promotion acceptée par l’IA) ne les annule pas ; tout autre changement demande une nouvelle relecture. Quand la taille de la capture change, la preuve est la capture entière.
- Un sauvetage rejeté compte comme un échec dans tous les résumés, et fait échouer le test lors des exécutions suivantes avec les mêmes preuves.
- `update` fonctionne aussi pour les vérifications `failed` et `ai-rejected`.

## Vérifications qui n’ont pas pu s’exécuter

Une vérification qui casse avant de pouvoir être comparée (la capture dépasse le délai, l’élément n’existe pas, un fichier de régions n’est pas valide, la baseline n’est pas une image lisible) est enregistrée avec le statut **`error`** et la raison, et l’exécution est rouge partout : terminal, résumé du job, commentaire de la pull request, rapport et interface de relecture. Il n’y a rien à approuver ni à rejeter : corrigez la cause et relancez. Une nouvelle tentative réussie remplace l’erreur. Si un test échoue avant d’atteindre sa vérification visuelle (par exemple dans `page.goto`), il n’y a aucune vérification à enregistrer : c’est le runner qui le signale.

## Interface de relecture

```sh
eyeshine ui            # affiche http://127.0.0.1:<port>/?token=… (ajoutez --open pour ouvrir le navigateur)
```

- Liste des exécutions → vérifications qui demandent de l’attention (filtres, recherche ; `/` va au champ de recherche) → détail de la vérification.
- Quatre vues pour comparer : côte à côte, avec curseur, superposées (opacité) et différences (`1`–`4`).
- Résultats des régions, avertissements (sélecteurs de région qui ne trouvent aucun élément), verdicts de l’IA et état de relecture de chaque vérification.
- **Approve and make it the new baseline** (`u`), **Approve only this time, keep the current baseline** (`a`) et **Reject, it is a bug** (`r`), avec une raison facultative ; « Approve N pending only this time » pour toute l’exécution. `j` / `k` passent à la vérification suivante / précédente.
- Depuis une vérification, **Edit regions** ouvre l’éditeur de régions sur la capture de l’exécution (section suivante) ; il permet aussi d’essayer des règles d’IA.
- Seule cette machine peut atteindre le serveur ; le jeton de l’URL donne accès pendant la session du navigateur (DECISIONS.md D-022).

### Modifier les régions

Depuis une vérification, **Edit regions** ouvre l’éditeur sur la capture de l’exécution (route `#/runs/<run>/checks/<check>/regions`).

- Choisissez un type dans la barre d’outils (Ignore, Tolerance, Displacement, AI rule) et glissez sur la capture pour dessiner une région. Glissez une région pour la déplacer et ses poignées pour la redimensionner ; les flèches déplacent la région sélectionnée de 1 px (avec Maj, 10 px) ; Suppr ou Retour arrière l’efface.
- Le panneau latéral énumère les régions dans l’ordre où elles s’appliquent ; le formulaire modifie celle qui est sélectionnée : nom, type et réglages de ce type (Maximum shift pour le déplacement, Allowed difference pour la tolérance et le déplacement, Rule for the AI pour l’IA). La marge (Padding) se trouve sous **More options**. Pour une région de déplacement, un cadre en pointillé montre jusqu’où elle peut bouger. Les règles écrites dans le code du test ou dans la configuration ne sont pas dans la liste ; les régions de l’exécution sont dessinées en pointillé, pour donner le contexte.
- Les zones modifiées de l’exécution ont un contour : rouge = non couverte, ambre = couverte en partie, vert = couverte par les régions que vous modifiez. La ligne au-dessus de la capture les compte. L’aperçu est purement géométrique : les régions s’appliquent à l’exécution suivante.
- **Suggest from changes** ajoute une région d’IA par zone modifiée qui n’est pas encore couverte ; il faut écrire la règle de chacune avant d’enregistrer.
- **Save** écrit `<regionsDir>/<checkId>.json` (`eyeshine/regions/` par défaut), le même fichier de régions que les runners chargent pour cette vérification ; versionnez-le avec les tests. Enregistrer une liste vide supprime le fichier. Impossible d’enregistrer tant qu’une région a un problème (par exemple, une région d’IA sans règle). **Revert** revient au dernier état enregistré ; si vous quittez l’éditeur avec des changements non enregistrés, il vous demande d’abord confirmation.

#### Essayer une règle d’IA

Pour la région d’IA sélectionnée, **Try this rule** interroge le modèle configuré (la section `ai` de la configuration) sur cette région des captures de l’exécution, avant d’enregistrer. Le bouton s’active quand la région a une règle.

La réponse montre le résultat (Accepted ; Rejected ; Unsure, avec une confiance inférieure à `ai.minConfidence` ; No change, quand aucun pixel n’a changé dans la région et que le modèle n’est pas interrogé ; ou Error), avec la confiance, l’explication du modèle, le fournisseur, le modèle et la durée (ou « from the cache »), et la requête exacte envoyée.

L’essai envoie la même requête que le runner pour cette région (même extrait, même prompt, même modèle) et garde la réponse dans le même cache de verdicts. Avec `ai.cache` activé (par défaut), l’exécution suivante la réutilise donc ; avec le cache désactivé, le modèle est de nouveau interrogé et peut répondre autre chose. Avec les [réponses enregistrées](docs/recorded-answers.md), ce cache n’existe pas : la réponse est enregistrée et l’exécution suivante la répète. Donnez un nom à la région : celles qui n’en ont pas sont étiquetées différemment dans un essai et dans une exécution, et ne partagent donc pas la réponse. Les régions du code qui chevauchent celle que vous essayez peuvent changer l’image des différences que voit le modèle.

Changer la règle (ou la région) efface la réponse ; revenir au texte essayé la fait réapparaître.

Chaque essai est une vraie requête au modèle avec votre clé, lancée uniquement par le bouton ; le serveur fait un essai à la fois. Sans section `ai`, le bouton explique que l’IA n’est pas configurée ; une clé manquante est signalée par le nom de sa variable.

Exemple vérifié : sur l’exécution `price-change` de la démo, avec le modèle local, la règle « The prices must not change. » a été rejetée (confiance 0,99) et « Prices may change; the item name and the layout must stay the same. » a été acceptée (0,97). Avec la seconde règle enregistrée, l’exécution suivante est passée en rejouant la réponse enregistrée, sans modèle ni clé.

Exemple vérifié : dans la variante `price-change` de la démo, le prix du latte change ; une région Ignore dessinée par-dessus et enregistrée a fait passer l’exécution suivante, la région absorbant les 66 pixels modifiés. Ignorer un prix ne sert ici qu’à la démonstration ; dans un vrai projet, un changement de prix est une régression à corriger ou à accepter comme nouvelle baseline.

L’éditeur n’écrit que le fichier de régions d’une vérification qui appartient à une exécution, avec le même schéma que les runners, et demande le même jeton et les mêmes protections d’origine que les décisions de relecture.

### Relire sur votre machine une exécution de la CI

Téléchargez l’artefact de l’exécution (le dossier `.eyeshine` envoyé par votre workflow) et ouvrez-le depuis votre copie du dépôt :

```sh
eyeshine ui --from ~/Downloads/eyeshine-report.zip   # ou un dossier déjà extrait
```

Les exécutions sont lues dans l’artefact (un ZIP est extrait dans un dossier temporaire, supprimé à la fermeture de l’interface) ; accepter une capture comme nouvelle baseline l’écrit dans **votre copie du dépôt**, sous l’empreinte de la machine de CI (`eyeshine/baselines/chromium-…-linux/`), prête à être versionnée. Les entrées du ZIP sont vérifiées avant l’extraction (ni chemin absolu ni `..`, et des limites de taille et de taux de compression).

Un bruit que vous approuvez encore et encore devrait devenir une règle de région (une région d’IA pour le contenu dynamique, une région de tolérance pour le bruit de rendu) plutôt qu’une relecture.
