# le-rem-est-en-panne — Claude Code

Monitor de statut du REM de Montréal. Next.js + TypeScript + Firestore + next-intl, bilingue FR/EN.

## Règles git

- Ne JAMAIS pousser directement sur `main` : toujours créer une branche, pousser celle-ci, et ouvrir une PR.

## Structure

- Types TypeScript : `src/lib/types.ts`
- Stations/sections : `data/rem-stations.json`
- Routes API : `src/app/api/`
- Strings i18n : `messages/fr.json` et `messages/en.json` (toujours mettre à jour les deux)
- Ne jamais modifier les fichiers dans `scripts/`

## Routine de développement autonome

Pour traiter les issues `todo` en attente :

1. Lister les issues ouvertes avec le label `todo`, triées par numéro croissant (la plus ancienne en premier).
2. Pour chaque issue (de la plus ancienne à la plus récente), vérifier si une PR ouverte existe déjà sur la branche `fix/issue-<number>`. Si oui, passer à la suivante. Sinon, choisir cette issue.
3. Si aucune issue disponible (toutes ont une PR ou il n'y en a aucune), s'arrêter sans rien faire.
4. Lire l'issue choisie en détail.
5. Créer une branche depuis `main` : `git checkout -b fix/issue-<number>`.
6. Implémenter les changements demandés dans l'issue.
7. Commit et push : `git push -u origin fix/issue-<number>`.
8. Créer la PR : titre clair, body avec `Closes #<number>` et description des changements.
9. Poster un commentaire sur l'issue avec un résumé des changements et le lien vers la PR.
