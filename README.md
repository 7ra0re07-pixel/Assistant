# ASMR Cut Simulator

Simulateur de découpe 3D façon vidéo TikTok ASMR (« X coupes / Y cubes »), Three.js + Vite + TypeScript, format vertical 9:16.

```bash
npm install
npm run dev      # http://localhost:5173  (aussi exposé sur le réseau local pour tester sur téléphone)
npm run build
```

`?q=0..3` force le niveau de qualité de départ (0 = Basse … 3 = Ultra) ; sinon il est choisi automatiquement
(mobile : Moyenne, desktop : Ultra) puis ajusté en continu selon les fps.

## Contrôles

- **Tap sur l'aliment / Espace** : 1 coupe (son ASMR propre à l'aliment).
- **Auto** : accélération exponentielle jusqu'à 10 000 coupes (flou de mouvement sur le couperet).
- **69 / 895 / 4 134 / 10 000** : raccourcis. **Reset**, **Aliment**, **REC** (export d'un clip vertical 1080×1920 avec compteurs et son).

## Architecture

| Fichier | Rôle |
|---|---|
| `src/foods/*.ts` | **Un fichier par aliment** : géométrie, matériaux extérieur/intérieur, couleur du jus, profil sonore, facteur de remplissage |
| `src/foods/index.ts` | Registre des aliments (ajouter une ligne pour un nouvel aliment) |
| `src/materials/procedural.ts` | Matériaux PBR procéduraux volumétriques (GLSL injecté dans `MeshPhysicalMaterial`) |
| `src/cutting/csgFood.ts` | Vraie découpe booléenne (three-bvh-csg) + physique Rapier, jusqu'à 200 coupes |
| `src/cutting/diceFood.ts` | Au-delà : `InstancedMesh` de dés texturés → tas → purée |
| `src/stage.ts` | Rendu : HDRI, ombres douces, ACES, GTAO, profondeur de champ, niveaux de qualité |
| `src/cleaver.ts`, `juice.ts`, `audio.ts`, `recorder.ts`, `counter.ts` | Couperet, gouttelettes, sons Web Audio, export vidéo, compteurs |

### Ajouter un aliment

Créer `src/foods/monAliment.ts` qui exporte un `FoodDef` (voir `types.ts`) puis l'ajouter à `FOODS` dans `src/foods/index.ts`.
L'intérieur se décrit par une fonction GLSL `surf(p, col, rough, h, emit)` de la position 3D : elle sert à la fois pour les faces
coupées, les dés et la purée.

### Compteurs

Les coupes alternent X, Z puis Y. `Cubes = (a+1)(b+1)(c+1) × facteur de remplissage`, 0 tant que le 3ᵉ axe n'est pas entamé,
préfixe « ≈ » au-delà de 100 000.
