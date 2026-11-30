# ASMR Cut Simulator

Simulateur de découpe 3D façon vidéo TikTok ASMR (« X coupes / Y cubes »), Three.js + Vite + TypeScript, format vertical 9:16.

```bash
npm install
npm run dev      # http://localhost:5173  (aussi exposé sur le réseau local pour tester sur téléphone)
npm run build
```

`?q=0..3` force le niveau de qualité de départ (`&lockq` le fige) (0 = Basse … 3 = Ultra) ; sinon il est choisi automatiquement
(mobile : Moyenne, desktop : Ultra) puis ajusté en continu selon les fps.

## Version Unity

Un portage Unity (URP) avec le même déroulé est dans [`unity/`](unity/README.md) : copier `unity/Assets/AsmrCut` dans un projet URP,
poser le composant `AsmrCutGame` sur un objet vide et lancer.

## Contrôles

- **Tap sur l'aliment / Espace** : 1 coupe (son ASMR propre à l'aliment).
- **Auto** : enchaîne des parties de plus en plus longues (50 → 100 → 250 → 500 → 1 000 → 2 500 → 5 000 → 10 000), comme dans les vidéos.
- **69 / 895 / 4 134 / 10 000** : lance une partie jusqu'à ce nombre de coupes (comme dans les vidéos). **Reset**, **Aliment**, **REC** (export d'un clip vertical 1080×1920 avec compteurs et son).

## Architecture

| Fichier | Rôle |
|---|---|
| `src/foods/*.ts` | **Un fichier par aliment** : géométrie, matériaux extérieur/intérieur, couleur du jus, profil sonore, facteur de remplissage |
| `src/foods/index.ts` | Registre des aliments (ajouter une ligne pour un nouvel aliment) |
| `src/materials/procedural.ts` | Matériaux PBR procéduraux volumétriques (GLSL injecté dans `MeshPhysicalMaterial`) |
| `src/counter.ts` | Déroulé d'une partie : 2/3 des coupes alternent X/Y (quadrillage d'entailles, 0 cube), le dernier tiers coupe le 3ᵉ axe couche par couche ; vitesse qui accélère |
| `src/cutting/foodBody.ts`, `planeSplit.ts` | Partie restante de l'aliment : chaque coupe du 3ᵉ axe retire la couche avant (découpe plane exacte + bouchage), la face coupée montre l'intérieur |
| `src/cutting/dicePile.ts` | Les couches retirées tombent en cubes instanciés qui s'empilent (éboulement façon sable) ; coupes très fines → tas de « poudre » |
| `src/stage.ts` | Rendu : HDRI, ombres douces, ACES, GTAO, profondeur de champ, niveaux de qualité |
| `src/cleaver.ts`, `juice.ts`, `audio.ts`, `recorder.ts`, `counter.ts` | Couperet, gouttelettes, sons Web Audio, export vidéo, compteurs |

### Ajouter un aliment

Créer `src/foods/monAliment.ts` qui exporte un `FoodDef` (voir `types.ts`) puis l'ajouter à `FOODS` dans `src/foods/index.ts`.
L'intérieur se décrit par une fonction GLSL `surf(p, col, rough, h, emit)` de la position 3D : elle sert à la fois pour les faces
coupées, les entailles et la chair hachée.

### Compteurs

Calés sur la vidéo de référence : les 2/3 des coupes alternent X/Y (0 cube), le dernier tiers coupe le 3ᵉ axe.
Pendant cette phase, CUBES compte les cubes réellement tombés ((a+1)(b+1)(Z+1) × remplissage × part du volume déjà découpée) ;
en fin de partie il vaut `(a+1)(b+1)(c+1) × remplissage`. « ≈ » et arrondi au millier dès 20 000.
Rythme d'une partie : ~6 à 9 s de quadrillage puis ~6 s de cubes.
