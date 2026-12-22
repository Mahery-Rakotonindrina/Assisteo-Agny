# Relecture du malgache

Le malgache de l’app (`locales/mg.json`) a été traduit depuis le français. Avant
de l’ouvrir à tout le monde (fonctionnalité « malagasy » dans Admin → Offres),
une personne de langue maternelle le relit.

## 1. Préparer le fichier de relecture

```bash
node scripts/mg-review.mjs export relecture-malgache.xlsx
```

Le fichier Excel a un onglet d’explications, puis trois onglets : les écrans
arrivés depuis l’arrivée du malgache (à relire d’abord), le reste de l’app, et
l’administration (facultatif). Chaque ligne montre le français, le malgache
actuel, une colonne « Correction » à remplir et une colonne « Remarque ».

Pour ne relire que ce qui est arrivé depuis une date, donne un commit :
`node scripts/mg-review.mjs export relecture.xlsx <commit>`.

## 2. Appliquer les corrections

Quand le fichier revient rempli :

```bash
node scripts/mg-review.mjs import relecture-malgache.xlsx          # ce qui change, sans rien écrire
node scripts/mg-review.mjs import relecture-malgache.xlsx --write  # écrit locales/mg.json
```

Chaque correction est vérifiée comme `node scripts/mg-locale.mjs check` : les
`{placeholders}` et les noms protégés (MVola, JIRAMA, WhatsApp, Lite, Premium…)
doivent rester. Une correction qui en perd un, ou dont la clé n’existe pas, est
refusée et listée. Les remarques du relecteur sont affichées aussi.

Ensuite : `npm test`, puis une PR vers `develop` comme d’habitude.
