using System.Collections.Generic;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace AsmrCut
{
    /// <summary>
    /// ASMR cutting simulator ("X cuts / Y cubes"), reproducing the reference videos:
    ///  - every run goes to a target: 2/3 of the cuts alternate X/Y (grid of grooves, 0 cubes),
    ///    the last 1/3 cut the third axis layer by layer and each layer falls apart into cubes;
    ///  - CUBES counts the cubes that really fell, and ends at (a+1)(b+1)(c+1) × fill;
    ///  - Auto chains ever longer runs: 50 → 100 → 250 → … → 10 000.
    ///
    /// Drop this component on an empty GameObject of an empty URP scene and press Play:
    /// it builds the camera, light, board, wall, knife and UI if they are not assigned.
    ///
    /// Controls: Space / tap = 1 cut · A = Auto · R = Reset · 1-4 = 69 / 895 / 4 134 / 10 000 · F = next food.
    /// </summary>
    public class AsmrCutGame : MonoBehaviour
    {
        [Header("Food")]
        public List<FoodProfile> foods = new List<FoodProfile>();
        [Tooltip("Assign AsmrCut/FoodSurface (needed in builds; found by name in the editor)")]
        public Shader foodShader;

        [Header("Scene (built automatically when empty)")]
        public Transform boardFrame;
        public KnifeAnimator knife;
        public Text cutsText;
        public Text cubesText;
        public AudioSource audioSource;
        public ParticleSystem juice;
        [Tooltip("Board angle, like the videos (3/4 view)")]
        public float boardYaw = 22f;

        [Header("Runs")]
        public int[] shortcuts = { 69, 895, 4134, 10000 };
        [Tooltip("Cuts planned when the player taps without starting a run")]
        public int manualTarget = 30;
        [Tooltip("Cubes kept as individual instances; above that the heap turns into powder")]
        public int cubeCapacity = 9000;

        // food state
        FoodProfile profile;
        int foodIndex;
        Material skinMat, interiorMat, cubeMat, heapMat;
        GameObject body;
        MeshFilter bodyFilter;
        Mesh bodyMesh;
        SliceMesh remainder;
        FoodVolume volume;
        CubeHeap heap;
        Bounds bb;
        float lift, zCut;

        // run state
        CutPlan plan;
        RunSchedule schedule;
        float runT;
        bool running;
        int autoStep = -1;
        float autoPause;
        int pending;
        int cuts;
        float rate;
        bool countersDirty;
        float shake;
        Vector3 camBase;
        AudioClip[] chopClips;
        float lastSound;

        // ------------------------------------------------------------ setup
        void Start()
        {
            if (foodShader == null) foodShader = Shader.Find("AsmrCut/FoodSurface");
            if (foods.Count == 0)
            {
                foods.Add(FoodProfile.DragonFruit());
                foods.Add(FoodProfile.Watermelon());
                foods.Add(FoodProfile.Kiwi());
                foods.Add(FoodProfile.Orange());
            }
            BuildSceneIfNeeded();
            skinMat = NewFoodMaterial(0);
            interiorMat = NewFoodMaterial(1);
            cubeMat = NewFoodMaterial(2);
            cubeMat.enableInstancing = true;
            heapMat = NewFoodMaterial(3);
            BuildFood(foods[0]);
        }

        Material NewFoodMaterial(float mode)
        {
            var m = new Material(foodShader) { name = "Food mode " + mode };
            m.SetFloat("_Mode", mode);
            return m;
        }

        void BuildFood(FoodProfile p)
        {
            knife.Clear();
            pending = 0;
            running = false;
            knife.transform.SetParent(boardFrame, false); // the knife lives in the food frame: keep it
            if (body != null) Destroy(body);
            if (heap != null) Destroy(heap.gameObject);
            if (bodyMesh != null) Destroy(bodyMesh);

            profile = p;
            foreach (var m in new[] { skinMat, interiorMat, cubeMat, heapMat }) p.ApplyTo(m);
            Mesh source = p.BuildMesh();
            remainder = SliceMesh.FromMesh(source);
            Destroy(source);
            volume = new FoodVolume(remainder);
            bb = volume.Bounds;
            lift = -bb.min.y + 0.002f;
            zCut = bb.min.z - 1e-3f; // front (toward the camera) is -Z
            foreach (var m in new[] { skinMat, interiorMat, cubeMat, heapMat })
            {
                m.SetVector("_BoxMin", bb.min);
                m.SetVector("_BoxSize", bb.size);
                m.SetVector("_Counts", Vector4.zero);
            }

            body = new GameObject(p.displayName);
            body.transform.SetParent(boardFrame, false);
            body.transform.localPosition = new Vector3(0f, lift, 0f);
            bodyFilter = body.AddComponent<MeshFilter>();
            bodyMesh = remainder.ToMesh();
            bodyFilter.sharedMesh = bodyMesh;
            body.AddComponent<MeshRenderer>().sharedMaterials = new[] { skinMat, interiorMat };

            var heapGo = new GameObject("Cubes");
            heapGo.transform.SetParent(boardFrame, false);
            heap = heapGo.AddComponent<CubeHeap>();
            heap.cubeMaterial = cubeMat;
            heap.pileMaterial = heapMat;
            heap.Init(volume, lift, cubeCapacity);

            knife.transform.SetParent(body.transform, false);
            knife.floorY = bb.min.y;
            knife.depth = bb.size.z;
            if (juice != null)
            {
                var main = juice.main;
                main.startColor = p.juiceColor;
            }
            chopClips = new[] { MakeChop(p, 1), MakeChop(p, 2), MakeChop(p, 3) };

            cuts = 0;
            plan = CutPlan.Make(manualTarget);
            countersDirty = true;
        }

        // ------------------------------------------------------------ cutting
        struct CutPos { public int Axis; public float Pos; }

        /// <summary>local position of the plane of the n-th cut (for the blade and the fx)</summary>
        CutPos PositionOf(int n)
        {
            int axis = plan.AxisOf(n);
            float lo = bb.min[axis], hi = bb.max[axis];
            Vector3Int c = plan.CountsFor(n);
            if (axis == 2 && n <= plan.Target)
                return new CutPos { Axis = 2, Pos = lo + c.z * (hi - lo) / (plan.Z + 1) }; // layers come off from the front (-Z)
            int cnt = axis == 0 ? c.x : axis == 1 ? c.y : c.z;
            int k = 1 + Random.Range(0, Mathf.Max(1, cnt));
            return new CutPos { Axis = axis, Pos = lo + (hi - lo) * k / (cnt + 1) };
        }

        /// <summary>advance to `target` cuts at once; effects for the last one</summary>
        void AdvanceTo(int target, bool fx = true)
        {
            if (target <= cuts) return;
            int zBefore = Mathf.Min(plan.CountsFor(cuts).z, plan.Z);
            CutPos last = PositionOf(target);
            cuts = target;
            Vector3Int c = plan.CountsFor(cuts);
            var counts = new Vector4(c.x, c.y, 0, 0);
            skinMat.SetVector("_Counts", counts);
            interiorMat.SetVector("_Counts", counts);

            // third-axis layers fall apart into cubes
            int cPlanned = Mathf.Min(c.z, plan.Z);
            if (cPlanned > zBefore)
            {
                float sz = bb.size.z;
                bool done = cPlanned >= plan.Z;
                // the last cut also lets the back layer fall
                float zNew = done ? bb.max.z + 1e-3f : bb.min.z + cPlanned * sz / (plan.Z + 1);
                int layers = (done ? plan.Z + 1 : cPlanned) - zBefore;
                if (zBefore == 0) heap.coarse = plan.CubesFor(plan.Target, profile.fillFactor, 1f) <= cubeCapacity * 0.95f;
                float cell = Mathf.Pow(bb.size.x / (c.x + 1) * (bb.size.y / (c.y + 1)) * (sz / (plan.Z + 1)), 1f / 3f);
                heapMat.SetFloat("_Grain", Mathf.Clamp(cell, 0.005f, 0.03f));
                heap.Release(Mathf.Max(zCut, bb.min.z), Mathf.Min(zNew, bb.max.z), c.x, c.y, layers, cell);
                CutBody(zNew);
                heap.UpdateBlocked(zNew);
            }
            if (fx) Effects(last);
            countersDirty = true;
        }

        /// <summary>remove everything in front of z (z smaller than the value)</summary>
        void CutBody(float z)
        {
            if (z <= zCut) return;
            zCut = z;
            if (z >= bb.max.z - 1e-3f)
            {
                body.GetComponent<MeshRenderer>().enabled = false;
                return;
            }
            if (MeshSlicer.Split(remainder, 2, z, out _, out var above))
            {
                remainder = above;
                remainder.ToMesh(bodyMesh);
            }
        }

        void Effects(CutPos c)
        {
            Vector3 local = new Vector3(0f, bb.max.y * 0.6f, 0f);
            local[c.Axis] = c.Pos;
            if (c.Axis == 2) local.y = bb.max.y * 0.3f;
            Vector3 p = body.transform.TransformPoint(local);
            Vector3 n = boardFrame.TransformDirection(c.Axis == 0 ? Vector3.right : Vector3.forward);
            bool fast = rate > 8f;
            if (juice != null)
            {
                int count = fast ? 3 : 10;
                for (int i = 0; i < count; i++)
                {
                    var e = new ParticleSystem.EmitParams
                    {
                        position = p + Random.insideUnitSphere * 0.15f,
                        velocity = n * (Random.value < 0.5f ? -1f : 1f) * Random.Range(0.8f, 2.4f) + Vector3.up * Random.Range(0.8f, 2.6f),
                        startSize = Random.Range(0.015f, 0.05f),
                        startLifetime = Random.Range(0.8f, 1.4f),
                        startColor = profile.juiceColor,
                    };
                    juice.Emit(e, 1);
                }
            }
            shake = Mathf.Min(1f, shake + (fast ? 0.1f : 0.4f));
            // sounds are thinned out at high speed
            float gap = rate > 20f ? 1f / 28f : 0.015f;
            if (audioSource != null && Time.time - lastSound > gap)
            {
                lastSound = Time.time;
                audioSource.PlayOneShot(chopClips[Random.Range(0, chopClips.Length)], fast ? 0.55f : 1f);
            }
        }

        // ------------------------------------------------------------ player actions
        public void ManualCut()
        {
            if (running || pending >= 2) return;
            CutPos next = PositionOf(cuts + 1 + pending);
            pending++;
            rate = 2.5f;
            knife.Chop(next.Axis, next.Pos, next.Axis == 1 ? 0.5f : 0.38f, () =>
            {
                pending--;
                AdvanceTo(cuts + 1);
            });
        }

        public void StartRun(int target) => StartRun(target, false);

        void StartRun(int target, bool isAuto)
        {
            int keep = isAuto ? autoStep : -1;
            if (cuts > 0 || pending > 0) BuildFood(profile);
            autoStep = keep;
            plan = CutPlan.Make(target);
            schedule = new RunSchedule(plan);
            runT = 0f;
            running = true;
        }

        public void ToggleAuto()
        {
            if (autoStep >= 0) { StopRun(); return; }
            autoStep = 0;
            StartRun(AutoTargets.Values[0], true);
        }

        public void ResetFood()
        {
            StopRun();
            BuildFood(profile);
        }

        public void NextFood()
        {
            StopRun();
            foodIndex = (foodIndex + 1) % foods.Count;
            BuildFood(foods[foodIndex]);
        }

        void StopRun()
        {
            running = false;
            autoStep = -1;
        }

        // ------------------------------------------------------------ loop
        void Update()
        {
            HandleInput();
            float dt = Mathf.Min(Time.deltaTime, 0.05f);
            if (running)
            {
                runT += dt;
                int due = Mathf.Min(plan.Target, schedule.CutsAt(runT));
                rate = schedule.RateAt(runT);
                if (due > cuts)
                {
                    CutPos next = PositionOf(cuts + 1);
                    if (rate < 5f)
                    {
                        // slow pace: every cut gets its own swing, applied on impact
                        if (!knife.Busy && pending == 0)
                        {
                            pending++;
                            knife.Chop(next.Axis, next.Pos, Mathf.Clamp(1f / Mathf.Max(rate, 1f), 0.22f, 0.4f), () =>
                            {
                                pending--;
                                AdvanceTo(cuts + 1);
                            });
                        }
                    }
                    else
                    {
                        AdvanceTo(due);
                        if (!knife.Busy) knife.Chop(next.Axis, next.Pos, Mathf.Clamp(1.2f / rate, 0.06f, 0.3f), null);
                    }
                }
                if (cuts >= plan.Target && pending == 0)
                {
                    int step = autoStep;
                    StopRun();
                    rate = 0f;
                    // auto: the next, longer run starts after a short look at the heap
                    if (step >= 0 && step + 1 < AutoTargets.Values.Length)
                    {
                        autoStep = step + 1;
                        autoPause = 1.2f;
                    }
                }
            }
            else
            {
                rate = Mathf.Max(0f, rate - dt * 10f);
                if (autoStep >= 0 && (autoPause -= dt) <= 0f) StartRun(AutoTargets.Values[autoStep], true);
            }

            if (countersDirty)
            {
                countersDirty = false;
                long cubes = plan.CubesFor(cuts, profile.fillFactor, heap.ReleasedFraction(zCut));
                if (cutsText != null) cutsText.text = CutFormat.Format(cuts) + "\n<size=40><color=#E9C46A>COUPES</color></size>";
                if (cubesText != null) cubesText.text = CutFormat.Format(cubes) + "\n<size=40><color=#E9C46A>CUBES</color></size>";
            }

            // light camera shake on impacts
            shake = Mathf.Max(0f, shake - dt * 4f);
            var cam = Camera.main;
            if (cam != null)
            {
                float s = shake * shake * 0.05f, t = Time.time * 50f;
                cam.transform.position = camBase + new Vector3(Mathf.Sin(t * 1.3f), Mathf.Sin(t * 1.7f + 1f), 0f) * s;
            }
        }

        void HandleInput()
        {
            bool cut = false, click = false;
#if ENABLE_INPUT_SYSTEM
            var kb = Keyboard.current;
            if (kb != null)
            {
                cut = kb.spaceKey.wasPressedThisFrame;
                if (kb.aKey.wasPressedThisFrame) ToggleAuto();
                if (kb.rKey.wasPressedThisFrame) ResetFood();
                if (kb.fKey.wasPressedThisFrame) NextFood();
                if (kb.digit1Key.wasPressedThisFrame) StartRun(shortcuts[0]);
                if (kb.digit2Key.wasPressedThisFrame) StartRun(shortcuts[1]);
                if (kb.digit3Key.wasPressedThisFrame) StartRun(shortcuts[2]);
                if (kb.digit4Key.wasPressedThisFrame) StartRun(shortcuts[3]);
            }
            click = Pointer.current != null && Pointer.current.press.wasPressedThisFrame;
#else
            cut = Input.GetKeyDown(KeyCode.Space);
            if (Input.GetKeyDown(KeyCode.A)) ToggleAuto();
            if (Input.GetKeyDown(KeyCode.R)) ResetFood();
            if (Input.GetKeyDown(KeyCode.F)) NextFood();
            if (Input.GetKeyDown(KeyCode.Alpha1)) StartRun(shortcuts[0]);
            if (Input.GetKeyDown(KeyCode.Alpha2)) StartRun(shortcuts[1]);
            if (Input.GetKeyDown(KeyCode.Alpha3)) StartRun(shortcuts[2]);
            if (Input.GetKeyDown(KeyCode.Alpha4)) StartRun(shortcuts[3]);
            click = Input.GetMouseButtonDown(0);
#endif
            // a tap on the screen cuts, unless it hits a UI button
            if (click && (EventSystem.current == null || !EventSystem.current.IsPointerOverGameObject())) cut = true;
            if (cut) ManualCut();
        }

        // ------------------------------------------------------------ sound
        /// <summary>ASMR chop synthesised once per food: board thud + knock + crunch + juicy squelch</summary>
        AudioClip MakeChop(FoodProfile p, int seed)
        {
            const int sr = 44100;
            int n = (int)(sr * 0.32f);
            var d = new float[n];
            var rng = new System.Random(seed * 7919);
            float Noise() => (float)rng.NextDouble() * 2f - 1f;
            float vary = 0.9f + seed * 0.07f;
            double phase = 0;
            float lp = 0f, bp1 = 0f, bp2 = 0f;
            // crunch grains
            int grains = Mathf.RoundToInt(p.crunch * 14f);
            var grainStart = new int[grains];
            for (int g = 0; g < grains; g++) grainStart[g] = (int)(rng.NextDouble() * 0.08 * sr);
            for (int i = 0; i < n; i++)
            {
                float t = i / (float)sr;
                // 1. thud: pitch drops from 2.4x to 0.6x the fundamental
                float f = p.thud * vary * Mathf.Lerp(2.4f, 0.6f, Mathf.Clamp01(t / 0.09f));
                phase += 2 * Mathf.PI * f / sr;
                float s = Mathf.Sin((float)phase) * 0.7f * Mathf.Exp(-t * 28f);
                // 2. knock on the wooden board: short filtered noise
                float nz = Noise();
                bp1 += (nz - bp1) * 0.25f;
                s += (nz - bp1) * 0.35f * Mathf.Exp(-t * 120f);
                // 3. crunch: tiny bright crackles
                for (int g = 0; g < grains; g++)
                {
                    int k = i - grainStart[g];
                    if (k >= 0 && k < 400) s += (nz - bp1) * 0.5f * p.crunch * Mathf.Exp(-k / 90f);
                }
                // 4. juicy squelch: low-passed noise with a falling cutoff
                float cutoff = Mathf.Lerp(0.35f, 0.04f, Mathf.Clamp01(t / 0.2f));
                lp += (nz - lp) * cutoff;
                bp2 += (lp - bp2) * 0.2f;
                s += (lp - bp2) * 1.6f * p.juicy * Mathf.Exp(-t * 14f) * Mathf.Clamp01(t / 0.01f);
                d[i] = Mathf.Clamp(s, -1f, 1f) * 0.8f;
            }
            var clip = AudioClip.Create("chop" + seed, n, 1, sr, false);
            clip.SetData(d, 0);
            return clip;
        }

        // ------------------------------------------------------------ scene
        void BuildSceneIfNeeded()
        {
            var lit = Shader.Find("Universal Render Pipeline/Lit");
            Material Lit(Color c, float smooth)
            {
                var m = new Material(lit);
                m.SetColor("_BaseColor", c);
                m.SetFloat("_Smoothness", smooth);
                return m;
            }

            // camera, vertical 3/4 view like the videos
            var cam = Camera.main;
            if (cam == null)
            {
                cam = new GameObject("Main Camera").AddComponent<Camera>();
                cam.tag = "MainCamera";
                cam.gameObject.AddComponent<AudioListener>();
            }
            // Unity looks along +Z: the camera stands at -Z so +X (the stem end) is on the right
            cam.transform.position = new Vector3(0.15f, 3.4f, -5.6f);
            cam.transform.LookAt(new Vector3(0f, 0.5f, 0f));
            cam.fieldOfView = 42f;
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = new Color(0.54f, 0.545f, 0.553f);
            camBase = cam.transform.position;

            if (FindObjectOfType<Light>() == null)
            {
                var sun = new GameObject("Key light").AddComponent<Light>();
                sun.type = LightType.Directional;
                sun.intensity = 1.6f;
                sun.color = new Color(1f, 0.96f, 0.9f);
                sun.shadows = LightShadows.Soft;
                sun.transform.position = new Vector3(-2.2f, 5.5f, -3.2f);
                sun.transform.LookAt(Vector3.zero);
            }
            RenderSettings.ambientMode = UnityEngine.Rendering.AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.75f, 0.76f, 0.8f);
            RenderSettings.ambientEquatorColor = new Color(0.55f, 0.53f, 0.5f);
            RenderSettings.ambientGroundColor = new Color(0.25f, 0.23f, 0.2f);

            if (boardFrame == null)
            {
                boardFrame = new GameObject("Board frame").transform;
                boardFrame.rotation = Quaternion.Euler(0f, -boardYaw, 0f);
                var board = GameObject.CreatePrimitive(PrimitiveType.Cube);
                board.name = "Cutting board";
                board.transform.SetParent(boardFrame, false);
                board.transform.localScale = new Vector3(3.4f, 0.14f, 2.6f);
                board.transform.localPosition = new Vector3(0f, -0.07f, 0f);
                var wood = Lit(Color.white, 0.25f);
                wood.SetTexture("_BaseMap", WoodTexture());
                board.GetComponent<MeshRenderer>().sharedMaterial = wood;

                var counter = GameObject.CreatePrimitive(PrimitiveType.Plane);
                counter.name = "Counter";
                counter.transform.position = new Vector3(0f, -0.14f, 0f);
                counter.transform.localScale = new Vector3(2f, 1f, 2f);
                counter.GetComponent<MeshRenderer>().sharedMaterial = Lit(new Color(0.17f, 0.16f, 0.15f), 0.3f);

                var wall = GameObject.CreatePrimitive(PrimitiveType.Quad);
                wall.name = "Wall";
                wall.transform.position = new Vector3(0f, 3f, 2.2f);
                wall.transform.localScale = new Vector3(14f, 9f, 1f);
                wall.GetComponent<MeshRenderer>().sharedMaterial = Lit(new Color(0.52f, 0.53f, 0.55f), 0.1f);
            }

            if (knife == null)
            {
                var k = new GameObject("Knife");
                k.SetActive(false);
                knife = k.AddComponent<KnifeAnimator>();
                knife.bladeMaterial = new Material(lit);
                knife.bladeMaterial.SetColor("_BaseColor", new Color(0.82f, 0.83f, 0.85f));
                knife.bladeMaterial.SetFloat("_Metallic", 1f);
                knife.bladeMaterial.SetFloat("_Smoothness", 0.72f);
                knife.handleMaterial = Lit(new Color(0.35f, 0.19f, 0.09f), 0.45f);
                k.SetActive(true); // Awake runs now, with the materials set
            }

            if (audioSource == null) audioSource = gameObject.AddComponent<AudioSource>();
            if (juice == null) juice = BuildJuice();
            if (cutsText == null || cubesText == null) BuildUi();
        }

        ParticleSystem BuildJuice()
        {
            var go = new GameObject("Juice");
            go.transform.SetParent(transform, false);
            var ps = go.AddComponent<ParticleSystem>();
            ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
            var main = ps.main;
            main.playOnAwake = false;
            main.loop = false;
            main.gravityModifier = 1f;
            main.simulationSpace = ParticleSystemSimulationSpace.World;
            main.maxParticles = 600;
            var emission = ps.emission;
            emission.enabled = false;
            var shape = ps.shape;
            shape.enabled = false;
            var collision = ps.collision;
            collision.enabled = true;
            collision.type = ParticleSystemCollisionType.Planes;
            var plane = new GameObject("Juice floor").transform;
            plane.SetParent(go.transform, false);
            collision.SetPlane(0, plane);
            collision.dampen = 0.9f;
            collision.bounce = 0.05f;
            var r = go.GetComponent<ParticleSystemRenderer>();
            var sh = Shader.Find("Universal Render Pipeline/Particles/Unlit");
            if (sh != null) r.sharedMaterial = new Material(sh);
            ps.Play();
            return ps;
        }

        static Texture2D WoodTexture()
        {
            const int w = 512, h = 256;
            var tex = new Texture2D(w, h, TextureFormat.RGBA32, true);
            var px = new Color[w * h];
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                {
                    float grain = Mathf.PerlinNoise(x * 0.01f, y * 0.25f) * 0.6f + Mathf.PerlinNoise(x * 0.05f, y * 0.9f) * 0.4f;
                    float rings = Mathf.Sin((y + Mathf.PerlinNoise(x * 0.004f, y * 0.02f) * 40f) * 0.35f) * 0.5f + 0.5f;
                    float v = 0.8f + 0.12f * grain - 0.06f * rings;
                    px[y * w + x] = new Color(0.86f * v, 0.68f * v, 0.48f * v);
                }
            tex.SetPixels(px);
            tex.Apply();
            return tex;
        }

        void BuildUi()
        {
            var canvasGo = new GameObject("UI");
            var canvas = canvasGo.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = canvasGo.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1080, 1920);
            scaler.matchWidthOrHeight = 0.5f;
            canvasGo.AddComponent<GraphicRaycaster>();
            Font font = LoadFont();

            Text MakeText(string name, Vector2 anchor, Vector2 pos, int size)
            {
                var go = new GameObject(name);
                go.transform.SetParent(canvasGo.transform, false);
                var t = go.AddComponent<Text>();
                t.font = font;
                t.fontSize = size;
                t.fontStyle = FontStyle.Bold;
                t.alignment = TextAnchor.MiddleCenter;
                t.color = Color.white;
                t.supportRichText = true;
                t.horizontalOverflow = HorizontalWrapMode.Overflow;
                t.verticalOverflow = VerticalWrapMode.Overflow;
                var rt = t.rectTransform;
                rt.anchorMin = rt.anchorMax = anchor;
                rt.anchoredPosition = pos;
                rt.sizeDelta = new Vector2(1000, 260);
                go.AddComponent<Shadow>().effectDistance = new Vector2(0, -6);
                return t;
            }
            cutsText = MakeText("Cuts", new Vector2(0.5f, 1f), new Vector2(0, -230), 120);
            cubesText = MakeText("Cubes", new Vector2(0.5f, 0f), new Vector2(0, 470), 120);

            // buttons: shortcuts on one row, tools on another
            void AddButton(string label, Vector2 pos, UnityEngine.Events.UnityAction action)
            {
                var go = new GameObject(label);
                go.transform.SetParent(canvasGo.transform, false);
                var img = go.AddComponent<Image>();
                img.color = new Color(0.08f, 0.08f, 0.09f, 0.55f);
                var b = go.AddComponent<Button>();
                b.onClick.AddListener(action);
                var rt = go.GetComponent<RectTransform>();
                rt.anchorMin = rt.anchorMax = new Vector2(0.5f, 0f);
                rt.anchoredPosition = pos;
                rt.sizeDelta = new Vector2(230, 90);
                var t = new GameObject("Label").AddComponent<Text>();
                t.transform.SetParent(go.transform, false);
                t.font = font;
                t.fontSize = 40;
                t.fontStyle = FontStyle.Bold;
                t.alignment = TextAnchor.MiddleCenter;
                t.color = new Color(0.91f, 0.77f, 0.42f);
                t.text = label;
                var trt = t.rectTransform;
                trt.anchorMin = Vector2.zero;
                trt.anchorMax = Vector2.one;
                trt.offsetMin = trt.offsetMax = Vector2.zero;
            }
            for (int i = 0; i < shortcuts.Length && i < 4; i++)
            {
                int target = shortcuts[i];
                AddButton(CutFormat.Format(target), new Vector2(-375 + i * 250, 200), () => StartRun(target));
            }
            AddButton("Auto", new Vector2(-375, 90), ToggleAuto);
            AddButton("Reset", new Vector2(-125, 90), ResetFood);
            AddButton("Aliment", new Vector2(125, 90), NextFood);

            if (FindObjectOfType<EventSystem>() == null)
            {
                var es = new GameObject("EventSystem");
                es.AddComponent<EventSystem>();
#if ENABLE_INPUT_SYSTEM
                es.AddComponent<UnityEngine.InputSystem.UI.InputSystemUIInputModule>();
#else
                es.AddComponent<StandaloneInputModule>();
#endif
            }
        }

        static Font LoadFont()
        {
            Font f = null;
            try { f = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf"); } catch { /* older Unity */ }
            if (f == null)
            {
                try { f = Resources.GetBuiltinResource<Font>("Arial.ttf"); } catch { /* ignore */ }
            }
            return f;
        }
    }
}
