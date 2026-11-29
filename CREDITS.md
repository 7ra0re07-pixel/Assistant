# Crédits

Tous les assets externes proviennent de **Poly Haven** (https://polyhaven.com), sous licence **CC0** (domaine public).

| Asset | Fichier | Auteur(s) |
|---|---|---|
| HDRI « Brown Photostudio 02 » | `public/hdri/brown_photostudio_02_1k.hdr` | Sergej Majboroda |
| Texture « Ash Veneer » (planche en bois clair) | `public/textures/ash_veneer_*_1k.jpg` | Jenelle van Heerden |
| Texture « Concrete Wall 004 » (mur gris) | `public/textures/concrete_wall_004_*_1k.jpg` | Dario Barresi (traitement), Charlotte Baglioni (photo) |

## Modèles 3D

Les aliments (dinde, pastèque, orange, pomme, kiwi, ananas) et le couperet sont **modélisés de façon procédurale**
dans le code (`src/foods/*.ts`, `src/cleaver.ts`). Les modèles scannés (Poly Haven `food_apple_01`, `food_kiwi_01`…)
ne sont pas étanches et ne permettent pas de découpe booléenne fiable ni d'intérieur cohérent : chaque aliment est
donc un maillage fermé, avec des matériaux PBR procéduraux « volumétriques » (la couleur dépend de la position 3D),
ce qui fait apparaître l'intérieur crédible sur chaque face coupée.

Police : **Anton** (Vernon Adams), SIL Open Font License, via Google Fonts.

Bibliothèques : three.js (MIT), three-bvh-csg / three-mesh-bvh (MIT), Rapier (Apache-2.0), Vite (MIT).
