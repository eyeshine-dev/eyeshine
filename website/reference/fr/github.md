---

title: Intégration avec GitHub
description: Workflows, cases de relecture, changements de baseline, forks et modèle de sécurité.
source: e21d857bb3c6
---

eyeshine publie ses résultats dans les pull requests et permet de décider des changements sauvés par l’IA sans quitter GitHub :

- un **résumé du job** et un **commentaire** avec les résultats de chaque exécution : les explications complètes de l’IA et, côte à côte, **la baseline, la capture et les différences** ;
- un **statut de commit distinct, `eyeshine/review`** : rouge tant qu’un changement sauvé par l’IA attend une relecture ou a été rejeté, vert quand des personnes ont tout approuvé (rendez-le obligatoire avec la protection de branche) ;
- **une case par décision** dans le commentaire (nouvelle baseline, seulement cette fois ou bug) et les commentaires `/eyeshine update`, `approve` et `reject`, vérifiés selon les droits de la personne sur le dépôt. Une nouvelle baseline est ajoutée à la branche de la pull request, et les tests visuels sont relancés.

Le job de test ne change pas : les vérifications sauvées par l’IA ne le font pas échouer. La relecture est un signal à part : une horloge capricieuse ne bloque jamais une fusion, et un vrai changement n’est jamais fusionné sans que personne l’ait vu.

## Workflows

### 1. Vos tests visuels (pull_request)

```yaml
name: visual
on:
  pull_request:
  workflow_dispatch: # teste les baselines acceptées dans la pull request
permissions:
  contents: write # images du commentaire (branche eyeshine-images) ; "read" suffit aussi, sans images
  pull-requests: write
  issues: write
  statuses: write
jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with: { node-version: 22 }
      - run: npm ci && npx playwright install --with-deps chromium
      - uses: eyeshine-dev/eyeshine@v1
        with:
          command: decisions # ce qui a déjà été décidé dans la pull request est respecté
      - run: npx playwright test
      - if: ${{ !cancelled() }}
        uses: eyeshine-dev/eyeshine@v1
```

`eyeshine github` (ce que lance l’action) écrit le résumé du job, publie `eyeshine/review` sur le dernier commit de la pull request et commente les résultats. Les décisions déjà prises dans la pull request s’appliquent à la nouvelle exécution quand les preuves n’ont pas changé (les mêmes différences par rapport à la même baseline, quoi que montrent les zones ignorées) ; tout le reste demande une nouvelle relecture.

**Un commentaire par exécution.** Des résultats différents des précédents vont dans un nouveau commentaire, qui dit ce qui a changé depuis (`home` : ai-rescued → passed). Le commentaire précédent reste comme historique, avec ses images et qui a décidé quoi, mais sans cases et avec un lien vers le suivant. Une exécution aux résultats identiques met à jour le dernier commentaire : les commits qui ne changent rien de visuel ne remplissent donc pas la conversation.

**Les décisions avant les tests.** `command: decisions` (`eyeshine github decisions`) récupère les décisions prises dans la pull request. Tant que les différences sont les mêmes, l’IA n’est plus interrogée à leur sujet : un modèle peut répondre autre chose la seconde fois, et un changement approuvé échouerait. Sans cette étape, tout fonctionne, mais cela peut arriver.

**Images.** GitHub n’a pas d’API pour joindre des images aux commentaires ; eyeshine ajoute donc la baseline, la capture et les différences des vérifications affichées dans le commentaire à une branche dédiée (`eyeshine-images`, créée à la première utilisation ; un commit par exécution) et y renvoie par le sha du commit. Dans un dépôt privé, elles sont visibles par les personnes qui y ont accès. Sans `contents: write`, le commentaire est publié sans images. La branche ne contient que des images : supprimez-la ou videz-la quand vous voulez (les anciens commentaires perdent alors les leurs). `images: "false"` les désactive.

**Rapport.** L’action envoie le rapport HTML de l’exécution, un seul fichier avec ses images à l’intérieur, comme un artefact qui s’ouvre dans le navigateur, et le commentaire y renvoie (`Open the full report`). Il faut avoir accès au dépôt pour l’ouvrir. Quand plusieurs jobs d’un workflow utilisent l’action, donnez à chacun son propre `report-name`. `report: "false"` le désactive, et `report-url` renvoie vers un rapport que vous publiez vous-même. Le même rapport est dans chaque exécution : `.eyeshine/runs/<id>/report.html`. Il a un index et une recherche ; sur un serveur qui bloque les scripts, seul l’index fonctionne.

Une exécution `workflow_dispatch` retrouve sa pull request à partir de la branche.

**Pull requests depuis des forks.** GitHub leur donne un jeton en lecture seule, quoi que disent les `permissions` ; eyeshine ne peut donc publier ni le commentaire, ni les images, ni le statut `eyeshine/review`. Les résultats sont dans le résumé du job ; envoyez `.eyeshine/runs` comme artefact pour voir les images. Ce qui change :

- L’étape échoue tant que l’exécution a des changements sauvés par l’IA en attente de relecture : sans le statut, rien d’autre n’empêcherait de fusionner un changement que personne n’a relu. S’il n’y a rien à relire, elle réussit.
- Pour accepter un tel changement, une personne du projet ouvre l’artefact avec `eyeshine ui --from <artifact.zip>`, accepte la capture comme nouvelle baseline et l’ajoute à la branche de la pull request.
- Ne rendez pas `eyeshine/review` obligatoire si vous acceptez des pull requests depuis des forks : il n’arriverait jamais. Exigez plutôt le job des tests visuels.
- Ne passez pas le workflow à `pull_request_target` pour obtenir un jeton en écriture : il exécuterait le code du fork avec ce jeton.

Dans les pull requests du dépôt lui-même, un jeton sans les droits nécessaires reste une erreur : corrigez `permissions`.

### GitHub Copilot sur GitHub Actions

GitHub ne peut pas atteindre un modèle installé sur votre machine. Copilot, si, même avec son offre gratuite (`provider: { type: "github-copilot", model: "auto" }`) :

1. Créez un [jeton à droits précis](https://github.com/settings/personal-access-tokens/new?name=eyeshine&description=Copilot+for+visual+tests&expires_in=90&user_copilot_requests=read) de votre compte personnel. La seule autorisation nécessaire est **Copilot Requests** (autorisations du compte).
2. Enregistrez-le comme secret `COPILOT_GITHUB_TOKEN` du dépôt.
3. Ajoutez-le à l’étape qui lance les tests, et à aucune autre :

   ```yaml
   - run: npx playwright test
     env:
       COPILOT_GITHUB_TOKEN: ${{ secrets.COPILOT_GITHUB_TOKEN }}
   ```

- Les questions sont décomptées de l’offre de la personne qui a créé le jeton. Quand le quota est épuisé, les régions d’IA modifiées échouent : elles ne sont jamais acceptées sans réponse.
- Dans le dépôt d’une organisation qui paie Copilot, aucun jeton n’est nécessaire : ajoutez `copilot-requests: write` aux `permissions` et `GITHUB_TOKEN: ${{ github.token }}` à l’`env` de l’étape.
- Les pull requests depuis des forks ne reçoivent pas les secrets. Utilisez pour elles des [réponses enregistrées](docs/recorded-answers.md), ou pour toutes les exécutions si vous voulez toujours le même résultat. Ce dépôt fait les deux : `.github/workflows/visual.yml`.

### Un modèle sur votre propre machine

Avec les [réponses enregistrées](docs/recorded-answers.md), votre modèle répond sur votre machine et GitHub répète ce qu’il a dit. Quand un changement n’a pas encore de réponse, sa vérification échoue et l’action envoie les questions dans l’artefact `<report-name>-questions`. Le commentaire et le résumé du job donnent le lien et disent comment répondre :

```sh
npx eyeshine record --from ~/Downloads/eyeshine-report-questions.zip
```

Dans un monorepo, indiquez dans `working-directory` de l’action le dossier qui contient les tests visuels.

### 2. Cases et commandes de relecture (issue_comment)

```yaml
name: visual review
on:
  issue_comment:
    types: [created, edited]
permissions:
  contents: write # changements de baseline : un commit sur la branche de la pull request
  actions: write # lance les tests visuels d’une nouvelle baseline
  pull-requests: write
  issues: write
  statuses: write
concurrency:
  group: eyeshine-review-${{ github.event.issue.number }}
jobs:
  review:
    if: github.event.issue.pull_request && contains(github.event.comment.body, '/eyeshine')
    runs-on: ubuntu-latest
    steps:
      - uses: eyeshine-dev/eyeshine@v1
        with:
          command: review
          dispatch-workflow: visual.yml # nom du fichier du premier workflow
```

`created` traite les commandes ; `edited`, les cases (cocher une case modifie le commentaire). Ce workflow **ne récupère ni n’exécute jamais le code de la pull request** : il lance le paquet publié et lit ce dont il a besoin dans le commentaire du bot. C’est important, car les workflows `issue_comment` s’exécutent avec un jeton en écriture, y compris pour les pull requests depuis des forks.

## Relire

Dans le commentaire de la dernière exécution, chaque vérification sauvée par l’IA montre l’explication de l’IA, les trois images et :

```text
Review: ⏳ awaiting review
- [ ] Approve and make it the new baseline
- [ ] Approve only this time, keep the current baseline
- [ ] Reject, it is a bug
```

- **Nouvelle baseline** (la première), pour un changement qui reste : voir [Accepter une nouvelle baseline](#accepting-a-new-baseline).
- **Seulement cette fois** (la deuxième), pour une différence ponctuelle. La baseline ne change pas et la décision est gardée dans cette pull request : si la différence est toujours là, la pull request suivante posera de nouveau la question.

Cochez **Approve only this time** ou **Reject** : le bot note la décision et met à jour la ligne (`✅ approved by …`) et `eyeshine/review`. La case reste cochée : elle montre la décision actuelle.

**Changer d’avis.** Décochez la case pour retirer la décision, ou cochez-en une autre pour la remplacer. Une nouvelle baseline fonctionne de la même façon : voir [Annuler une baseline](#taking-a-baseline-back). Utilisez le dernier commentaire : les précédents n’ont plus de cases. Vous pouvez aussi commenter :

```text
/eyeshine approve                         approuve, seulement cette fois, tous les changements sauvés en attente
/eyeshine approve <check-id> [...]        approuve certaines vérifications (leurs identifiants sont dans le commentaire)
/eyeshine update <check-id> [...]         fait des nouvelles captures les baselines
/eyeshine reject <check-id> -- <reason>   rejette avec une raison : le statut de relecture reste rouge
/eyeshine undo <check-id> [...]           retire la décision ou rétablit la baseline précédente
```

- Seules les personnes ayant le droit **write**, **maintain** ou **admin** décident. Les bots jamais, et l’IA non plus.
- L’auteur de la pull request peut relire ses propres changements visuels : une seule personne peut donc terminer le travail. Exiger qu’une autre personne approuve la pull request est le rôle de la protection de branche ; pour l’exiger aussi des changements visuels, utilisez `allow-self-approval: "false"`.
- Une décision est liée à l’empreinte des preuves de la vérification. Si un push ultérieur change les différences, la décision ne vaut plus et la vérification attend de nouveau une relecture.
- Le titre et les totaux du commentaire suivent chaque décision.
- Une vérification qui échoue (`failed`, `ai-rejected`) n’a pas de « seulement cette fois » : corrigez-la ou acceptez la capture comme nouvelle baseline.

### Accepter une nouvelle baseline

Les vérifications qui échouent, rejetées, sauvées ou nouvelles ont une case **Approve and make it the new baseline** (quand les images ont été publiées). Cochez-la, ou commentez `/eyeshine update <check-id> [...]` : le bot ajoute la capture à la branche de la pull request comme nouvelle baseline (un commit, `eyeshine: accept … new baseline(s)`), marque la case `committed in <sha> by <you>` et met `eyeshine/review` en attente sur le nouveau commit. Vous pouvez accepter d’autres baselines sans attendre les tests.

GitHub ne lance jamais de lui-même les workflows d’un commit créé par un autre workflow : ils attendent qu’une personne ayant un accès en écriture clique sur **Approve workflows to run**, à la fin de la pull request. Avec `dispatch-workflow`, eyeshine lance lui-même les tests visuels (ce workflow a besoin de l’événement `workflow_dispatch`, et celui de relecture, de `actions: write`). Vos autres workflows attendent toujours ce bouton ; si vous cliquez dessus, les tests visuels s’exécutent une seconde fois. Sans `dispatch-workflow`, le commentaire vous demande de cliquer.

- Il faut le droit **write** (l’auteur peut mettre à jour sa propre pull request) et `contents: write` dans le workflow de relecture. Des règles de protection de branche qui interdisent les push de GitHub Actions l’en empêchent (le bot dit pourquoi).
- Refusé pour les pull requests depuis des **forks** (le jeton ne peut rien y envoyer) : téléchargez l’artefact de l’exécution et utilisez `eyeshine ui --from <artifact.zip>` sur votre machine.
- Refusé quand la branche a des commits plus récents que les résultats : attendez la nouvelle exécution.
- La capture est l’image déjà publiée dans le commentaire : ce qui est ajouté est exactement ce que vous avez vu.

### Annuler une baseline

Décochez la case, cochez-en une autre pour la même vérification ou commentez `/eyeshine undo <check-id>` : le bot rétablit l’image précédente avec un autre commit (ou supprime la nouvelle, s’il n’y en avait pas) et relance les tests visuels.

Une fois que les tests passent avec la nouvelle baseline, sa vérification n’est plus dans les résultats. Le commentaire énumère alors les **baselines acceptées dans cette pull request**, chacune avec sa case, jusqu’à la fusion. Ensuite, modifiez-les avec Git.

- Il faut le même droit que pour l’accepter.
- Refusé quand le fichier n’est plus la capture acceptée, parce qu’un autre commit l’a changé : ce changement serait perdu.

## Modèle de sécurité

- Le commentaire n’est pris en compte que si le bot l’a écrit : ceux d’autres personnes qui l’imitent sont ignorés, et personne ne peut donc falsifier une approbation avec un commentaire.
- Quand une case est cochée ou décochée, seules les cases sont lues dans le commentaire modifié. Les décisions sont notées sur le commentaire tel que le bot l’a écrit, qui est d’abord rétabli : modifier les données cachées en cochant une case ne change donc rien. Les cases cochées sans autorisation, ou Approve et Reject cochées ensemble, sont annulées et reçoivent une réponse.
- Les décisions sont gardées sous forme codée dans le commentaire de la dernière exécution, avec la liste des vérifications à relire et le commit testé. Une relecture ne met jamais au vert un commit qui n’a pas encore été testé : si vous poussez un commit pendant qu’une décision est notée, l’exécution suivante l’applique.
- Les explications de l’IA sont affichées comme du texte brut (une page testée pourrait essayer d’amener le modèle à écrire des liens, des images ou des mentions). Le texte des commentaires apparaît comme du code dans les réponses du bot.
- Les personnes ayant un accès en écriture peuvent modifier n’importe quel commentaire, y compris ceux du bot ; l’historique du commentaire est aussi fiable que votre liste de personnes ayant cet accès.
- Les changements de baseline n’écrivent que des fichiers `.png`, aux chemins calculés par le job de test (validés : pas de `..`, rien sous `.github/` ni `.git/`), seulement sur la branche de la pull request de ce dépôt, seulement pour le commit testé et seulement en avance rapide.
- L’action transmet ses paramètres au script par des variables d’environnement, jamais par interpolation.

## Sans l’action

```sh
npx eyeshine github [--report-url <url>] [--no-comment] [--no-images] [--images-branch <name>] [--bot-login <login>]
npx eyeshine github decisions [--bot-login <login>]
npx eyeshine github review [--disallow-self-approval] [--bot-login <login>] [--dispatch-workflow <file>]
```

Indiquez `--bot-login` (ou `EYESHINE_BOT_LOGIN`) quand les commentaires sont écrits par une GitHub App ou un jeton personnel plutôt que par `github-actions[bot]`.
