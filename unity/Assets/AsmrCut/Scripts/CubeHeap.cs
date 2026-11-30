using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace AsmrCut
{
    /// <summary>
    /// Cubes released by the cuts on the third axis. They fall from the removed
    /// layer and pile up on the board. Coarse cuts keep every cube as an instance;
    /// fine cuts send grains that melt into a heap surface (heightfield), which
    /// gives the "powder" dome of the videos.
    /// Lives in the board frame: local y = 0 is the top of the board.
    /// The camera looks along +Z: the front of the food (toward the camera) is -Z.
    /// </summary>
    public class CubeHeap : MonoBehaviour
    {
        public Material cubeMaterial;
        public Material pileMaterial;
        public Mesh cubeMesh;
        public Vector2 area = new Vector2(3.4f, 2.6f);
        /// <summary>max height difference between neighbour cells, in cells (≈ angle of repose)</summary>
        public float repose = 1.15f;
        /// <summary>true while every cube is shown individually</summary>
        public bool coarse = true;

        const float Cell = 0.022f;
        const int BatchSize = 1023; // Graphics.DrawMeshInstanced limit
        static readonly int OriginId = Shader.PropertyToID("_Origin");
        static readonly int SizeId = Shader.PropertyToID("_Size");
        static readonly int[,] NB8 = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 }, { 1, 1 }, { -1, -1 }, { 1, -1 }, { -1, 1 } };

        class Batch
        {
            public readonly Matrix4x4[] M = new Matrix4x4[BatchSize];
            public readonly Vector4[] Origin = new Vector4[BatchSize];
            public readonly Vector4[] Size = new Vector4[BatchSize];
            public readonly MaterialPropertyBlock Mpb = new MaterialPropertyBlock();
            public int Count;
            public bool Dirty = true;
        }

        class Falling
        {
            public bool Grain;
            public int Index;
            public Vector3 Pos, Vel, Spin, Size;
            public Quaternion Rot = Quaternion.identity;
            public float Delay, Vol;
        }

        FoodVolume food;
        float lift;
        int capacity;
        readonly List<Batch> dice = new List<Batch>();
        int diceCount;
        readonly Batch grains = new Batch();
        int nextGrain;
        readonly List<Falling> falling = new List<Falling>();
        readonly List<(Transform t, Vector3 vel)> objects = new List<(Transform, Vector3)>();
        System.Random rnd = new System.Random(3);

        int nx, nz;
        float[] h;
        bool[] blocked;
        int minI = int.MaxValue, maxI = -1, minK = int.MaxValue, maxK = -1, relaxFrames;
        Mesh pileMesh;
        Vector3[] pileVerts;
        bool pileDirty;
        float pileTimer;
        MeshRenderer pileRenderer;

        float R() => (float)rnd.NextDouble();

        public void Init(FoodVolume volume, float liftY, int maxCubes)
        {
            food = volume;
            lift = liftY;
            capacity = maxCubes;
            if (cubeMesh == null) cubeMesh = BuiltinCube();
            if (cubeMaterial != null) cubeMaterial.enableInstancing = true;

            nx = Mathf.RoundToInt(area.x / Cell);
            nz = Mathf.RoundToInt(area.y / Cell);
            h = new float[nx * nz];
            blocked = new bool[nx * nz];

            // heap surface mesh (hidden below the board until something lands)
            pileMesh = new Mesh { indexFormat = IndexFormat.UInt32, name = "Heap" };
            pileVerts = new Vector3[nx * nz];
            for (int k = 0; k < nz; k++)
                for (int i = 0; i < nx; i++)
                    pileVerts[k * nx + i] = new Vector3(-area.x / 2 + (i + 0.5f) * Cell, -0.01f, -area.y / 2 + (k + 0.5f) * Cell);
            var tris = new int[(nx - 1) * (nz - 1) * 6];
            int t = 0;
            for (int k = 0; k < nz - 1; k++)
                for (int i = 0; i < nx - 1; i++)
                {
                    int a = k * nx + i, b = a + 1, c = a + nx, d = c + 1;
                    tris[t++] = a; tris[t++] = c; tris[t++] = b;
                    tris[t++] = b; tris[t++] = c; tris[t++] = d;
                }
            pileMesh.vertices = pileVerts;
            pileMesh.triangles = tris;
            pileMesh.RecalculateNormals();
            var go = new GameObject("Heap surface");
            go.transform.SetParent(transform, false);
            go.AddComponent<MeshFilter>().sharedMesh = pileMesh;
            pileRenderer = go.AddComponent<MeshRenderer>();
            pileRenderer.sharedMaterial = pileMaterial;
            pileRenderer.enabled = false;

            for (int i = 0; i < BatchSize; i++) grains.M[i] = Matrix4x4.zero;
            grains.Count = BatchSize;
            InitBlocked();
        }

        static Mesh BuiltinCube()
        {
            var tmp = GameObject.CreatePrimitive(PrimitiveType.Cube);
            var m = tmp.GetComponent<MeshFilter>().sharedMesh;
            Destroy(tmp);
            return m;
        }

        // ------------------------------------------------------------ heightfield
        int CellOf(float x, float z)
        {
            int i = Mathf.FloorToInt((x + area.x / 2) / Cell);
            int k = Mathf.FloorToInt((z + area.y / 2) / Cell);
            if (i < 0 || k < 0 || i >= nx || k >= nz) return -1;
            return k * nx + i;
        }

        /// <summary>board under the remaining food: the heap must not slide into it</summary>
        void InitBlocked()
        {
            for (int k = 0; k < nz; k++)
            {
                float z = -area.y / 2 + (k + 0.5f) * Cell;
                for (int i = 0; i < nx; i++)
                {
                    float x = -area.x / 2 + (i + 0.5f) * Cell;
                    blocked[k * nx + i] = food.Footprint(x, z);
                }
            }
        }

        /// <summary>everything with z &lt; zCut has been cut off: the board there is free again</summary>
        public void UpdateBlocked(float zCut)
        {
            for (int k = 0; k < nz; k++)
            {
                float z = -area.y / 2 + (k + 0.5f) * Cell;
                if (z > zCut + 0.02f) continue;
                for (int i = 0; i < nx; i++) blocked[k * nx + i] = false;
            }
        }

        float GroundAt(float x, float z, out bool isBlocked)
        {
            int c = CellOf(x, z);
            isBlocked = c >= 0 && blocked[c];
            return c >= 0 ? h[c] : 0f;
        }

        /// <summary>add volume to the heap; it rolls downhill first. Returns the cell it settled in.</summary>
        int AddVolume(float x, float z, float vol)
        {
            int c = CellOf(x, z);
            if (c < 0) return -1;
            for (int it = 0; it < 12; it++)
            {
                int i = c % nx, k = c / nx, best = c;
                float bh = h[c] - Cell * 0.5f;
                for (int q = 0; q < 8; q++)
                {
                    int ii = i + NB8[q, 0], kk = k + NB8[q, 1];
                    if (ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue;
                    int n = kk * nx + ii;
                    if (!blocked[n] && h[n] < bh) { best = n; bh = h[n]; }
                }
                if (best == c) break;
                c = best;
            }
            // spread on a small disc so a single grain never makes a spike
            int ci = c % nx, ck = c / nx;
            int r = Mathf.Clamp(Mathf.CeilToInt(Mathf.Sqrt(vol / (Mathf.PI * 0.003f)) / Cell), 1, 8);
            float wsum = 0f;
            for (int dk = -r; dk <= r; dk++)
                for (int di = -r; di <= r; di++)
                {
                    float d2 = (di * di + dk * dk) / (float)(r * r);
                    int ii = ci + di, kk = ck + dk;
                    if (d2 > 1f || ii < 0 || kk < 0 || ii >= nx || kk >= nz || blocked[kk * nx + ii]) continue;
                    wsum += 1f - d2 * 0.7f;
                }
            if (wsum <= 0f) return c;
            float per = vol / (Cell * Cell) / wsum;
            for (int dk = -r; dk <= r; dk++)
                for (int di = -r; di <= r; di++)
                {
                    float d2 = (di * di + dk * dk) / (float)(r * r);
                    int ii = ci + di, kk = ck + dk;
                    if (d2 > 1f || ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue;
                    int n = kk * nx + ii;
                    if (!blocked[n]) h[n] += per * (1f - d2 * 0.7f);
                }
            minI = Mathf.Min(minI, ci - r - 1); maxI = Mathf.Max(maxI, ci + r + 1);
            minK = Mathf.Min(minK, ck - r - 1); maxK = Mathf.Max(maxK, ck + r + 1);
            pileDirty = true;
            relaxFrames = 90;
            return c;
        }

        /// <summary>sand toppling: slopes steeper than the angle of repose flow downhill</summary>
        void Relax()
        {
            float slope = Cell * repose;
            int i0 = Mathf.Max(1, minI), i1 = Mathf.Min(nx - 2, maxI);
            int k0 = Mathf.Max(1, minK), k1 = Mathf.Min(nz - 2, maxK);
            bool moved = false;
            for (int k = k0; k <= k1; k++)
                for (int i = i0; i <= i1; i++)
                {
                    int c = k * nx + i;
                    if (h[c] <= 0f || blocked[c]) continue;
                    moved |= Flow(c, c + 1, slope);
                    moved |= Flow(c, c - 1, slope);
                    moved |= Flow(c, c + nx, slope);
                    moved |= Flow(c, c - nx, slope);
                }
            if (moved)
            {
                pileDirty = true;
                minI = Mathf.Max(0, minI - 1); maxI = Mathf.Min(nx - 1, maxI + 1);
                minK = Mathf.Max(0, minK - 1); maxK = Mathf.Min(nz - 1, maxK + 1);
            }
        }

        bool Flow(int c, int n, float slope)
        {
            if (blocked[n]) return false;
            float d = h[c] - h[n] - slope;
            if (d <= 1e-4f) return false;
            float t = d * 0.2f;
            h[c] -= t;
            h[n] += t;
            return true;
        }

        void RefreshPile()
        {
            for (int k = 0; k < nz; k++)
                for (int i = 0; i < nx; i++)
                {
                    int c = k * nx + i;
                    float s = h[c] * 4f, w = 4f;
                    if (i > 0) { s += h[c - 1]; w++; }
                    if (i < nx - 1) { s += h[c + 1]; w++; }
                    if (k > 0) { s += h[c - nx]; w++; }
                    if (k < nz - 1) { s += h[c + nx]; w++; }
                    float hh = s / w;
                    pileVerts[c].y = hh > 0.002f ? hh : -0.01f;
                }
            pileMesh.vertices = pileVerts;
            pileMesh.RecalculateNormals();
            pileMesh.RecalculateBounds();
            pileRenderer.enabled = true;
        }

        // ------------------------------------------------------------ spawning
        /// <summary>
        /// Release the layer between local z1 &lt; z0 (just cut off the front), with a grid of
        /// (a+1) × (b+1) cells in x/y and `layers` cells in z.
        /// </summary>
        public void Release(float z1, float z0, int a, int b, int layers, float grainSize)
        {
            Bounds bb = food.Bounds;
            float sx = bb.size.x, sy = bb.size.y;
            layers = Mathf.Max(1, layers);
            float dx = sx / (a + 1), dy = sy / (b + 1), dz = (z0 - z1) / layers;
            long candidates = (long)(a + 1) * (b + 1) * layers;
            if (coarse && candidates <= 6000 && diceCount + candidates * 0.7f < capacity)
            {
                for (int l = 0; l < layers; l++)
                    for (int j = 0; j <= b; j++)
                        for (int i = 0; i <= a; i++)
                        {
                            var c = new Vector3(bb.min.x + (i + 0.5f) * dx, bb.min.y + (j + 0.5f) * dy, z1 + (l + 0.5f) * dz);
                            if (!food.Inside(c)) continue;
                            if (diceCount >= capacity) return;
                            Spawn(c, new Vector3(dx, dy, dz), false, 0f, (c.y - bb.min.y) / sy);
                        }
                return;
            }
            // powder: a few grains carry the volume to the heap
            coarse = false;
            const int tries = 160;
            var pts = new List<Vector3>();
            for (int t = 0; t < tries; t++)
            {
                var p = new Vector3(bb.min.x + R() * sx, bb.min.y + R() * sy, z1 + R() * (z0 - z1));
                if (food.Inside(p)) pts.Add(p);
            }
            if (pts.Count == 0) return;
            float vol = sx * sy * (z0 - z1) * pts.Count / tries;
            float g = Mathf.Max(grainSize, 0.016f);
            int n = Mathf.Min(pts.Count, Mathf.Max(1, Mathf.RoundToInt(vol / (g * g * g) * 0.25f)), 90);
            for (int k = 0; k < n; k++)
            {
                float s = g * (0.7f + R() * 0.6f);
                Spawn(pts[k], new Vector3(s, s, s), true, vol / n, (pts[k].y - bb.min.y) / sy);
            }
        }

        void Spawn(Vector3 local, Vector3 size, bool grain, float vol, float hNorm)
        {
            int index;
            Batch batch;
            if (grain)
            {
                index = nextGrain;
                nextGrain = (nextGrain + 1) % BatchSize;
                batch = grains;
            }
            else
            {
                index = diceCount++;
                int bi = index / BatchSize;
                while (dice.Count <= bi) dice.Add(new Batch());
                batch = dice[bi];
                batch.Count = Mathf.Max(batch.Count, index % BatchSize + 1);
            }
            int slot = index % BatchSize;
            batch.Origin[slot] = local;
            batch.Size[slot] = size;
            var f = new Falling
            {
                Grain = grain,
                Index = index,
                Pos = new Vector3(local.x, local.y + lift, local.z),
                Size = size,
                Vol = vol,
                Delay = R() * 0.12f + (1f - hNorm) * 0.06f,
            };
            float big = Mathf.Min(1f, size.x / 0.12f);
            // cubes tumble forward, toward the camera (-Z)
            f.Vel = new Vector3((R() - 0.5f) * 0.25f, R() * 0.15f, -(0.1f + R() * 0.5f) * (0.45f + big * 1.4f) * (0.5f + hNorm));
            f.Spin = new Vector3((R() - 0.5f) * 9f, (R() - 0.5f) * 4f, (R() - 0.5f) * 9f);
            falling.Add(f);
            SetMatrix(f); // placed right away: the frame may render before the next update
        }

        void SetMatrix(Falling f)
        {
            Batch b = f.Grain ? grains : dice[f.Index / BatchSize];
            b.M[f.Index % BatchSize] = transform.localToWorldMatrix * Matrix4x4.TRS(f.Pos, f.Rot, f.Size * 0.96f);
            b.Dirty = true;
        }

        /// <summary>a decoration (stem, crown...) that lost its support falls on the heap</summary>
        public void Drop(Transform t)
        {
            t.SetParent(transform, true);
            objects.Add((t, new Vector3(0f, 0.3f, -0.4f)));
        }

        /// <summary>share of the food volume already cut off (z &lt; zCut)</summary>
        public float ReleasedFraction(float zCut) => 1f - food.FractionInFront(zCut);

        // ------------------------------------------------------------ simulation
        void Update()
        {
            if (food == null) return;
            float dt = Mathf.Min(Time.deltaTime, 0.05f);
            const float gravity = 9.81f;
            for (int idx = falling.Count - 1; idx >= 0; idx--)
            {
                var f = falling[idx];
                if (f.Delay > 0f) { f.Delay -= dt; continue; }
                f.Vel.y -= gravity * dt;
                f.Pos += f.Vel * dt;
                float ang = f.Spin.magnitude;
                if (ang > 0f) f.Rot = Quaternion.AngleAxis(ang * dt * Mathf.Rad2Deg, f.Spin / ang) * f.Rot;
                float half = Mathf.Max(f.Size.x, Mathf.Max(f.Size.y, f.Size.z)) * 0.5f;
                float ground = GroundAt(f.Pos.x, f.Pos.z, out bool isBlocked);
                if (isBlocked) f.Vel.z = -(Mathf.Abs(f.Vel.z) + 0.3f); // bumped into the remaining food
                if (f.Pos.y - half <= ground && f.Vel.y < 0f)
                {
                    if (f.Grain)
                    {
                        AddVolume(f.Pos.x, f.Pos.z, f.Vol);
                        grains.M[f.Index] = Matrix4x4.zero;
                        grains.Dirty = true;
                    }
                    else
                    {
                        // the cube joins the heap: it rolls downhill and rests on its surface
                        int c = AddVolume(f.Pos.x, f.Pos.z, f.Size.x * f.Size.y * f.Size.z * 0.85f);
                        if (c >= 0)
                        {
                            f.Pos.x = -area.x / 2 + (c % nx + 0.5f) * Cell + (R() - 0.5f) * Cell;
                            f.Pos.z = -area.y / 2 + (c / nx + 0.5f) * Cell + (R() - 0.5f) * Cell;
                            f.Pos.y = Mathf.Max(f.Size.y * 0.5f, h[c] - f.Size.y * 0.2f);
                        }
                        else f.Pos.y = f.Size.y * 0.5f;
                        f.Rot = Quaternion.Euler((R() - 0.5f) * 30f, R() * 360f, (R() - 0.5f) * 30f);
                        SetMatrix(f);
                    }
                    falling.RemoveAt(idx);
                    continue;
                }
                SetMatrix(f);
            }

            for (int i = 0; i < objects.Count; i++)
            {
                var (t, vel) = objects[i];
                if (vel == Vector3.zero) continue;
                vel.y -= gravity * dt;
                Vector3 lp = t.localPosition + vel * dt;
                float gh = GroundAt(lp.x, lp.z, out _);
                if (lp.y < gh) { lp.y = gh; vel = Vector3.zero; }
                t.localPosition = lp;
                objects[i] = (t, vel);
            }

            if (relaxFrames > 0)
            {
                relaxFrames--;
                Relax();
                Relax();
            }
            pileTimer -= dt;
            if (pileDirty && pileTimer <= 0f)
            {
                pileDirty = false;
                pileTimer = 1f / 20f;
                RefreshPile();
            }
        }

        void LateUpdate()
        {
            if (cubeMaterial == null || cubeMesh == null) return;
            foreach (var b in dice) Draw(b);
            if (!coarse) Draw(grains);
        }

        void Draw(Batch b)
        {
            if (b.Count == 0) return;
            if (b.Dirty)
            {
                b.Mpb.SetVectorArray(OriginId, b.Origin);
                b.Mpb.SetVectorArray(SizeId, b.Size);
                b.Dirty = false;
            }
            Graphics.DrawMeshInstanced(cubeMesh, 0, cubeMaterial, b.M, b.Count, b.Mpb, ShadowCastingMode.On, true, gameObject.layer);
        }
    }
}
