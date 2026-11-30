# ASMR Cut Simulator — version Unity

Portage Unity de l'app web, avec le même déroulé que les vidéos de référence :

1. **Les 2/3 des coupes alternent X et Y** : quadrillage d'entailles régulier sur l'aliment, **0 cube**.
2. **Le dernier tiers coupe le 3ᵉ axe couche par couche, de l'avant vers l'arrière** : chaque couche s'effondre en cubes
   qui tombent et s'empilent. La partie restante montre une face coupée plate (intérieur + quadrillage).
3. **CUBES** compte les cubes réellement tombés, puis finit à `(a+1)(b+1)(c+1) × remplissage`.
   « ≈ » et arrondi au millier dès 20 000.
4. **Auto** enchaîne des parties de plus en plus longues : 50 → 100 → 250 → 500 → 1 000 → 2 500 → 5 000 → 10 000.

Rythme et compteurs calés sur le relevé de la vidéo (ex. partie à 1 000 : ≈ 14 486 000 cubes à la fin).

## Installation (Unity 2022.3 LTS ou Unity 6, URP)

1. Créer un projet **Universal 3D (URP)**.
2. Copier le dossier `Assets/AsmrCut` dans le dossier `Assets` du projet.
3. Créer une scène vide, ajouter un GameObject vide et lui mettre le composant **AsmrCutGame**.
4. Dans l'inspecteur, glisser le shader `AsmrCut/FoodSurface` (dossier `Shaders`) dans **Food Shader**
   (indispensable pour un build ; dans l'éditeur il est aussi trouvé par son nom).
5. **Play**. Le script construit tout seul la caméra verticale, la lumière, la planche, le mur, le couteau et l'interface.

Pour un build mobile vertical : *Player Settings ▸ Resolution and Presentation ▸ Default Orientation = Portrait*.

## Contrôles

| Action | Clavier / souris | Bouton |
|---|---|---|
| 1 coupe | Espace, clic ou tap | — |
| Auto (parties enchaînées) | A | Auto |
| Partie à 69 / 895 / 4 134 / 10 000 | 1 / 2 / 3 / 4 | 69 · 895 · 4 134 · 10 000 |
| Recommencer | R | Reset |
| Aliment suivant | F | Aliment |

Les deux systèmes d'entrée sont gérés (ancien `Input` et nouveau *Input System*).

## Fichiers

| Fichier | Rôle |
|---|---|
| `Scripts/AsmrCutGame.cs` | Contrôleur : parties, auto, raccourcis, compteurs, son, jus, construction de la scène |
| `Scripts/CutPlan.cs` | Logique pure : axe de chaque coupe, comptes par axe, formule des cubes, rythme d'une partie |
| `Scripts/MeshSlicer.cs` | Découpe plane exacte d'un mesh fermé + bouchage de la section (2 sous-meshes : peau / face coupée) |
| `Scripts/FoodVolume.cs` | Test « point dans l'aliment » et profil de volume (pour compter les cubes tombés) |
| `Scripts/CubeHeap.cs` | Cubes qui tombent et s'empilent (éboulement façon sable), tas de poudre quand les cubes sont fins ; rendu instancié par lots de 1 023 |
| `Scripts/KnifeAnimator.cs` | Couteau de chef procédural et ses 3 gestes (hacher en X, glisser à plat en Y, hacher en Z) |
| `Scripts/FoodProfile.cs` | Un aliment = un profil (forme, couleurs peau/chair/pépins, remplissage, son) + préréglages |
| `Shaders/FoodSurface.shader` | Shader URP « volumétrique » : la couleur dépend de la position 3D dans l'aliment |

## Ajouter un aliment

*Assets ▸ Create ▸ ASMR Cut ▸ Food Profile*, régler les couleurs et la forme, puis l'ajouter à la liste **Foods**
du composant. On peut aussi donner un mesh à **Custom Mesh** : il doit être **fermé** (étanche), centré sur l'origine,
avec l'axe long sur X. Le remplissage (`fillFactor`) règle le nombre de cubes : 0,388 pour le fruit du dragon de la vidéo.

## Notes

- Repère : Unity regarde vers +Z, la caméra est donc côté −Z et l'avant de l'aliment (d'où partent les couches) est −Z.
- Au-delà de `Cube Capacity` cubes (9 000 par défaut), les cubes sont trop fins pour être affichés un par un :
  ils tombent en grains qui forment un dôme de « poudre », comme à 500 et 1 000 coupes dans la vidéo.
- Le son est synthétisé au lancement (choc sur la planche, croquant, juteux selon l'aliment) ; on peut le remplacer
  par ses propres clips via l'`AudioSource`.
