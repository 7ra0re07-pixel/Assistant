using System.Collections.Generic;
using UnityEngine;

namespace AsmrCut
{
    /// <summary>
    /// Column map of a closed mesh (local space): for each (x, y) column, the z
    /// intervals that are inside the food. Gives a fast "point inside" test (to
    /// know which grid cells really are cubes) and the volume profile along z
    /// (to count the cubes that have fallen).
    /// </summary>
    public class FoodVolume
    {
        public readonly Bounds Bounds;
        const int NX = 80, NY = 56, Bins = 256;
        readonly float[][] columns; // sorted pairs (zIn, zOut)
        float[] profile;            // cumulative share of the volume in front of each z bin

        public FoodVolume(SliceMesh mesh)
        {
            Bounds = mesh.ComputeBounds();
            var lists = new List<float>[NX * NY];
            for (int i = 0; i < lists.Length; i++) lists[i] = new List<float>(4);
            Vector3 min = Bounds.min, size = Bounds.size;
            float cw = size.x / NX, ch = size.y / NY;

            // project every triangle on the xy plane and intersect it with the column rays
            foreach (var P in mesh.Pos)
                for (int t = 0; t + 2 < P.Count; t += 3)
                {
                    Vector3 a = P[t], b = P[t + 1], c = P[t + 2];
                    int i0 = Mathf.Max(0, Mathf.FloorToInt((Mathf.Min(a.x, Mathf.Min(b.x, c.x)) - min.x) / cw - 0.5f));
                    int i1 = Mathf.Min(NX - 1, Mathf.CeilToInt((Mathf.Max(a.x, Mathf.Max(b.x, c.x)) - min.x) / cw - 0.5f));
                    int j0 = Mathf.Max(0, Mathf.FloorToInt((Mathf.Min(a.y, Mathf.Min(b.y, c.y)) - min.y) / ch - 0.5f));
                    int j1 = Mathf.Min(NY - 1, Mathf.CeilToInt((Mathf.Max(a.y, Mathf.Max(b.y, c.y)) - min.y) / ch - 0.5f));
                    float det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
                    if (Mathf.Abs(det) < 1e-12f) continue; // edge-on triangle
                    for (int j = j0; j <= j1; j++)
                        for (int i = i0; i <= i1; i++)
                        {
                            // tiny offsets so rays never pass exactly through shared edges
                            float x = min.x + (i + 0.5f) * cw + 1.3e-5f;
                            float y = min.y + (j + 0.5f) * ch + 1.7e-5f;
                            float l1 = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / det;
                            float l2 = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / det;
                            float l3 = 1f - l1 - l2;
                            if (l1 < 0 || l2 < 0 || l3 < 0) continue;
                            lists[j * NX + i].Add(l1 * a.z + l2 * b.z + l3 * c.z);
                        }
                }
            columns = new float[lists.Length][];
            for (int i = 0; i < lists.Length; i++)
            {
                lists[i].Sort();
                int n = lists[i].Count & ~1;
                columns[i] = lists[i].GetRange(0, n).ToArray();
            }
        }

        float[] Column(float x, float y)
        {
            int i = Mathf.FloorToInt((x - Bounds.min.x) / Bounds.size.x * NX);
            int j = Mathf.FloorToInt((y - Bounds.min.y) / Bounds.size.y * NY);
            if (i < 0 || j < 0 || i >= NX || j >= NY) return null;
            return columns[j * NX + i];
        }

        public bool Inside(Vector3 p)
        {
            var c = Column(p.x, p.y);
            if (c == null) return false;
            for (int k = 0; k + 1 < c.Length; k += 2)
                if (p.z >= c[k] && p.z <= c[k + 1]) return true;
            return false;
        }

        /// <summary>does the food cover the board at (x, z)? (any height)</summary>
        public bool Footprint(float x, float z)
        {
            for (int j = 0; j < NY; j += 2)
            {
                float y = Bounds.min.y + (j + 0.5f) / NY * Bounds.size.y;
                if (Inside(new Vector3(x, y, z))) return true;
            }
            return false;
        }

        /// <summary>share of the food volume in front of local z (z larger than the value)</summary>
        public float FractionInFront(float z)
        {
            if (profile == null) BuildProfile();
            float u = (z - Bounds.min.z) / Bounds.size.z * Bins;
            if (u <= 0) return 1f;
            if (u >= Bins) return 0f;
            int b = Mathf.FloorToInt(u);
            float f = u - b;
            return Mathf.Lerp(profile[b], profile[b + 1], f);
        }

        void BuildProfile()
        {
            var area = new double[Bins];
            float dz = Bounds.size.z / Bins, zmin = Bounds.min.z;
            foreach (var c in columns)
                for (int k = 0; k + 1 < c.Length; k += 2)
                {
                    int b0 = Mathf.Max(0, Mathf.FloorToInt((c[k] - zmin) / dz));
                    int b1 = Mathf.Min(Bins - 1, Mathf.FloorToInt((c[k + 1] - zmin) / dz));
                    for (int b = b0; b <= b1; b++)
                    {
                        float lo = zmin + b * dz, hi = lo + dz;
                        area[b] += Mathf.Max(0f, Mathf.Min(hi, c[k + 1]) - Mathf.Max(lo, c[k]));
                    }
                }
            profile = new float[Bins + 1];
            double acc = 0;
            for (int b = Bins - 1; b >= 0; b--)
            {
                acc += area[b];
                profile[b] = (float)acc;
            }
            if (acc > 0) for (int b = 0; b <= Bins; b++) profile[b] = (float)(profile[b] / acc);
        }
    }
}
