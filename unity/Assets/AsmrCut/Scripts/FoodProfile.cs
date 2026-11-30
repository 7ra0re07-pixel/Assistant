using System.Collections.Generic;
using UnityEngine;

namespace AsmrCut
{
    /// <summary>
    /// One food = one profile: shape, skin/interior colours, fill factor, sound.
    /// Create one with Assets ▸ Create ▸ ASMR Cut ▸ Food Profile, or use the presets.
    /// </summary>
    [CreateAssetMenu(menuName = "ASMR Cut/Food Profile", fileName = "FoodProfile")]
    public class FoodProfile : ScriptableObject
    {
        public string displayName = "Fruit du dragon";
        [Tooltip("Share of the bounding box really filled by the food (dragon fruit of the video: 0.388)")]
        public float fillFactor = 0.388f;
        public Color juiceColor = new Color(0.96f, 0.9f, 0.93f);

        [Header("Shape (procedural)")]
        [Tooltip("Optional closed mesh. Leave empty to build an ellipsoid from the values below.")]
        public Mesh customMesh;
        public Vector3 radii = new Vector3(1f, 0.6f, 0.64f);
        [Range(0, 1)] public float taper = 0.35f;
        [Tooltip("Raised scales (dragon fruit bracts). 0 = smooth")]
        public float scaleLift = 0.075f;
        public float scaleRows = 2.94f;
        public float scalesPerRing = 5f;
        public int segments = 128;

        [Header("Skin")]
        public Color skin = new Color(0.86f, 0.06f, 0.42f);
        public Color skin2 = new Color(0.98f, 0.24f, 0.58f);
        public Color accent = new Color(0.6f, 0.85f, 0.2f);
        [Range(0, 1)] public float skinSmoothness = 0.65f;

        [Header("Interior")]
        [Range(0, 0.2f)] public float skinThickness = 0.04f;
        public Color rind = new Color(0.98f, 0.8f, 0.88f);
        [Range(0, 0.3f)] public float rindThickness = 0.05f;
        public Color flesh = new Color(0.97f, 0.96f, 0.93f);
        public Color flesh2 = new Color(0.9f, 0.89f, 0.86f);
        public Color core = Color.white;
        [Range(0, 0.6f)] public float coreRadius;
        public Color seeds = new Color(0.03f, 0.025f, 0.02f);
        public float seedDensity = 42f;
        [Range(0, 0.5f)] public float seedSize = 0.16f;
        [Tooltip("x: min normalized radius, y: max, z: share of cells with a seed")]
        public Vector3 seedBand = new Vector3(0f, 0.93f, 0.75f);
        [Range(0, 1)] public float fleshSmoothness = 0.75f;

        [Header("Sound")]
        public float thud = 85f;
        [Range(0, 1)] public float crunch = 0.3f;
        [Range(0, 1)] public float juicy = 0.65f;

        // ------------------------------------------------------------ materials
        public void ApplyTo(Material m)
        {
            m.SetVector("_Center", Vector4.zero);
            m.SetVector("_Radii", radii);
            m.SetFloat("_Taper", taper);
            m.SetColor("_SkinColor", skin);
            m.SetColor("_SkinColor2", skin2);
            m.SetColor("_AccentColor", accent);
            m.SetFloat("_ScaleRows", scaleLift > 0f ? scaleRows : 0f);
            m.SetFloat("_ScalesPerRing", scalesPerRing);
            m.SetFloat("_SkinSmoothness", skinSmoothness);
            m.SetFloat("_SkinThickness", skinThickness);
            m.SetColor("_RindColor", rind);
            m.SetFloat("_RindThickness", rindThickness);
            m.SetColor("_FleshColor", flesh);
            m.SetColor("_FleshColor2", flesh2);
            m.SetColor("_CoreColor", core);
            m.SetFloat("_CoreRadius", coreRadius);
            m.SetColor("_SeedColor", seeds);
            m.SetFloat("_SeedDensity", seedDensity);
            m.SetFloat("_SeedSize", seedSize);
            m.SetVector("_SeedBand", seedBand);
            m.SetFloat("_FleshSmoothness", fleshSmoothness);
        }

        // ------------------------------------------------------------ geometry
        public Mesh BuildMesh()
        {
            if (customMesh != null)
            {
                var copy = Instantiate(customMesh);
                if (copy.normals == null || copy.normals.Length == 0) copy.RecalculateNormals();
                return copy;
            }
            int w = Mathf.Max(16, segments), hgt = Mathf.Max(8, segments * 2 / 3);
            var verts = new List<Vector3>((w + 1) * (hgt + 1));
            for (int i = 0; i <= hgt; i++)
            {
                float phi = Mathf.PI * i / hgt;
                for (int j = 0; j <= w; j++)
                {
                    float th = 2f * Mathf.PI * j / w;
                    var d = new Vector3(Mathf.Sin(phi) * Mathf.Cos(th), Mathf.Cos(phi), Mathf.Sin(phi) * Mathf.Sin(th));
                    verts.Add(d * Radius(d));
                }
            }
            var tris = new List<int>(w * hgt * 6);
            for (int i = 0; i < hgt; i++)
                for (int j = 0; j < w; j++)
                {
                    int a = i * (w + 1) + j, b = a + 1, c = a + w + 1, d = c + 1;
                    // outward normals with Unity's winding (normal = cross(B - A, C - A))
                    tris.Add(a); tris.Add(b); tris.Add(c);
                    tris.Add(b); tris.Add(d); tris.Add(c);
                }
            var m = new Mesh { name = displayName, indexFormat = UnityEngine.Rendering.IndexFormat.UInt32 };
            m.SetVertices(verts);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            m.RecalculateBounds();
            return m;
        }

        float Taper(float x) => 1f - taper * Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(0.35f * radii.x, radii.x, x));

        float Radius(Vector3 d)
        {
            float r = 1f / Mathf.Sqrt(Sq(d.x / radii.x) + Sq(d.y / radii.y) + Sq(d.z / radii.z));
            float t = Taper(d.x * r);
            r = 1f / Mathf.Sqrt(Sq(d.x / radii.x) + Sq(d.y / (radii.y * t)) + Sq(d.z / (radii.z * t)));
            if (scaleLift > 0f)
            {
                Vector3 p = d * r;
                r *= 1f + scaleLift * ScaleLift(p);
            }
            r *= 1f + 0.01f * (Mathf.PerlinNoise(d.x * 3f + 5f, d.z * 3f + d.y * 2f + 7f) - 0.5f);
            if (d.y < -0.8f) r *= 1f - (-d.y - 0.8f) * 0.3f; // resting flat spot
            return r;
        }

        /// <summary>raised scales: triangles pointing toward +X, lifted at their tip</summary>
        float ScaleLift(Vector3 p)
        {
            float theta = Mathf.Atan2(p.z, p.y);
            float xn = (p.x + 2f) * scaleRows;
            float row = Mathf.Floor(xn);
            float u = theta / (2f * Mathf.PI) * scalesPerRing - (row % 2f) * 0.5f;
            float across = u - Mathf.Round(u);
            float along = xn - row - 0.5f;
            float width = 0.42f * (0.5f - along);
            if (Mathf.Abs(across) > width || Mathf.Abs(p.x) > radii.x * 0.9f) return 0f;
            float edge = 1f - Mathf.Abs(across) / Mathf.Max(width, 1e-3f);
            return Mathf.Min(1f, edge * 3f) * (along + 0.5f);
        }

        static float Sq(float v) => v * v;

        // ------------------------------------------------------------ presets
        public static FoodProfile DragonFruit()
        {
            var p = CreateInstance<FoodProfile>();
            p.name = p.displayName = "Fruit du dragon";
            return p; // defaults above are the dragon fruit of the video
        }

        public static FoodProfile Watermelon()
        {
            var p = CreateInstance<FoodProfile>();
            p.name = p.displayName = "Pastèque";
            p.fillFactor = 0.52f;
            p.juiceColor = new Color(0.85f, 0.12f, 0.2f);
            p.radii = new Vector3(1f, 0.7f, 0.72f);
            p.taper = 0f;
            p.scaleLift = 0f;
            p.skin = new Color(0.05f, 0.22f, 0.05f);
            p.skin2 = new Color(0.25f, 0.45f, 0.12f);
            p.skinSmoothness = 0.6f;
            p.skinThickness = 0.035f;
            p.rind = new Color(0.92f, 0.95f, 0.75f);
            p.rindThickness = 0.08f;
            p.flesh = new Color(0.9f, 0.1f, 0.14f);
            p.flesh2 = new Color(0.98f, 0.3f, 0.32f);
            p.seedDensity = 7f;
            p.seedSize = 0.12f;
            p.seedBand = new Vector3(0.3f, 0.75f, 0.6f);
            p.thud = 70f; p.crunch = 0.45f; p.juicy = 1f;
            return p;
        }

        public static FoodProfile Kiwi()
        {
            var p = CreateInstance<FoodProfile>();
            p.name = p.displayName = "Kiwi";
            p.fillFactor = 0.52f;
            p.juiceColor = new Color(0.55f, 0.78f, 0.23f);
            p.radii = new Vector3(0.78f, 0.52f, 0.55f);
            p.taper = 0f;
            p.scaleLift = 0f;
            p.skin = new Color(0.3f, 0.19f, 0.08f);
            p.skin2 = new Color(0.45f, 0.31f, 0.15f);
            p.skinSmoothness = 0.15f;
            p.skinThickness = 0.025f;
            p.rind = new Color(0.55f, 0.75f, 0.2f);
            p.rindThickness = 0.03f;
            p.flesh = new Color(0.32f, 0.58f, 0.06f);
            p.flesh2 = new Color(0.47f, 0.7f, 0.12f);
            p.core = new Color(0.93f, 0.95f, 0.72f);
            p.coreRadius = 0.22f;
            p.seedDensity = 34f;
            p.seedSize = 0.2f;
            p.seedBand = new Vector3(0.25f, 0.5f, 0.8f);
            p.thud = 95f; p.crunch = 0.1f; p.juicy = 0.7f;
            return p;
        }

        public static FoodProfile Orange()
        {
            var p = CreateInstance<FoodProfile>();
            p.name = p.displayName = "Orange";
            p.fillFactor = 0.52f;
            p.juiceColor = new Color(1f, 0.55f, 0.06f);
            p.radii = new Vector3(0.72f, 0.67f, 0.72f);
            p.taper = 0f;
            p.scaleLift = 0f;
            p.skin = new Color(1f, 0.38f, 0.02f);
            p.skin2 = new Color(0.95f, 0.5f, 0.05f);
            p.skinSmoothness = 0.55f;
            p.skinThickness = 0.045f;
            p.rind = new Color(0.99f, 0.93f, 0.76f);
            p.rindThickness = 0.1f;
            p.flesh = new Color(1f, 0.5f, 0.03f);
            p.flesh2 = new Color(1f, 0.66f, 0.12f);
            p.core = new Color(0.98f, 0.93f, 0.78f);
            p.coreRadius = 0.1f;
            p.seedDensity = 0f;
            p.thud = 90f; p.crunch = 0.15f; p.juicy = 0.9f;
            return p;
        }
    }
}
