using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace AsmrCut
{
    /// <summary>
    /// Triangle soup with two submeshes: 0 = outer skin, 1 = cut faces.
    /// Kept as plain arrays so a cut is a single linear pass.
    /// </summary>
    public class SliceMesh
    {
        public readonly List<Vector3>[] Pos = { new List<Vector3>(), new List<Vector3>() };
        public readonly List<Vector3>[] Nor = { new List<Vector3>(), new List<Vector3>() };

        public int TriangleCount => (Pos[0].Count + Pos[1].Count) / 3;

        public void Tri(int sub, Vector3 a, Vector3 b, Vector3 c, Vector3 na, Vector3 nb, Vector3 nc)
        {
            var p = Pos[sub];
            var n = Nor[sub];
            p.Add(a); p.Add(b); p.Add(c);
            n.Add(na); n.Add(nb); n.Add(nc);
        }

        public static SliceMesh FromMesh(Mesh mesh)
        {
            var s = new SliceMesh();
            var v = mesh.vertices;
            var nrm = mesh.normals;
            if (nrm == null || nrm.Length != v.Length)
            {
                mesh.RecalculateNormals();
                nrm = mesh.normals;
            }
            for (int sub = 0; sub < mesh.subMeshCount; sub++)
            {
                int target = Mathf.Min(sub, 1);
                var t = mesh.GetTriangles(sub);
                for (int i = 0; i + 2 < t.Length; i += 3)
                    s.Tri(target, v[t[i]], v[t[i + 1]], v[t[i + 2]], nrm[t[i]], nrm[t[i + 1]], nrm[t[i + 2]]);
            }
            return s;
        }

        public Mesh ToMesh(Mesh target = null)
        {
            var m = target != null ? target : new Mesh();
            m.Clear();
            m.indexFormat = IndexFormat.UInt32;
            int c0 = Pos[0].Count, c1 = Pos[1].Count;
            var verts = new List<Vector3>(c0 + c1);
            verts.AddRange(Pos[0]);
            verts.AddRange(Pos[1]);
            var norms = new List<Vector3>(c0 + c1);
            norms.AddRange(Nor[0]);
            norms.AddRange(Nor[1]);
            m.SetVertices(verts);
            m.SetNormals(norms);
            m.subMeshCount = 2;
            var t0 = new int[c0];
            for (int i = 0; i < c0; i++) t0[i] = i;
            var t1 = new int[c1];
            for (int i = 0; i < c1; i++) t1[i] = c0 + i;
            m.SetTriangles(t0, 0, false);
            m.SetTriangles(t1, 1, false);
            m.RecalculateBounds();
            return m;
        }

        public Bounds ComputeBounds()
        {
            var b = new Bounds();
            bool first = true;
            foreach (var list in Pos)
                foreach (var p in list)
                {
                    if (first) { b = new Bounds(p, Vector3.zero); first = false; }
                    else b.Encapsulate(p);
                }
            return b;
        }
    }

    /// <summary>
    /// Exact split of a closed triangle mesh by an axis-aligned plane, with capped
    /// (watertight) halves. Much faster than a generic CSG for this case:
    /// triangles are classified by the sign of p[axis] - value, crossing triangles
    /// are clipped, and the cross-section loops are triangulated to close each half.
    /// </summary>
    public static class MeshSlicer
    {
        /// <summary>Returns (below, above), or false when the plane misses the mesh.</summary>
        public static bool Split(SliceMesh src, int axis, float value, out SliceMesh below, out SliceMesh above)
        {
            below = new SliceMesh();
            above = new SliceMesh();
            int bu = (axis + 1) % 3, bv = (axis + 2) % 3;
            var segs = new List<Vector4>(); // (u1, v1, u2, v2) in-plane coordinates
            var d = new float[3];
            var p = new Vector3[3];
            var n = new Vector3[3];

            for (int sub = 0; sub < 2; sub++)
            {
                var P = src.Pos[sub];
                var N = src.Nor[sub];
                for (int i = 0; i + 2 < P.Count; i += 3)
                {
                    int pos = 0, neg = 0;
                    for (int k = 0; k < 3; k++)
                    {
                        p[k] = P[i + k];
                        n[k] = N[i + k];
                        d[k] = p[k][axis] - value;
                        if (d[k] == 0f) d[k] = 1e-9f; // vertices on the plane go above
                        if (d[k] > 0f) pos++; else neg++;
                    }
                    if (neg == 0) { above.Tri(sub, p[0], p[1], p[2], n[0], n[1], n[2]); continue; }
                    if (pos == 0) { below.Tri(sub, p[0], p[1], p[2], n[0], n[1], n[2]); continue; }

                    // the lone vertex is the one on its own side
                    int lone = (d[0] > 0) == (d[1] > 0) ? 2 : (d[0] > 0) == (d[2] > 0) ? 1 : 0;
                    int a = lone, b = (lone + 1) % 3, c = (lone + 2) % 3; // keeps the winding
                    Cut(p[a], p[b], n[a], n[b], axis, value, out var pab, out var nab);
                    Cut(p[a], p[c], n[a], n[c], axis, value, out var pac, out var nac);
                    var loneSide = d[a] > 0 ? above : below;
                    var pairSide = d[a] > 0 ? below : above;
                    loneSide.Tri(sub, p[a], pab, pac, n[a], nab, nac);
                    pairSide.Tri(sub, pab, p[b], p[c], nab, n[b], n[c]);
                    pairSide.Tri(sub, pab, p[c], pac, nab, n[c], nac);
                    segs.Add(new Vector4(pab[bu], pab[bv], pac[bu], pac[bv]));
                }
            }
            if (below.TriangleCount == 0 || above.TriangleCount == 0 || segs.Count == 0) return false;

            // cap: chain the segments into closed loops and triangulate them
            foreach (var loop in ChainLoops(segs))
            {
                var tris = Triangulator.EarClip(loop);
                Vector3 nUp = Vector3.zero;
                nUp[axis] = 1f;
                for (int t = 0; t + 2 < tris.Count; t += 3)
                {
                    Vector3 A = To3(loop[tris[t]], axis, bu, bv, value);
                    Vector3 B = To3(loop[tris[t + 1]], axis, bu, bv, value);
                    Vector3 C = To3(loop[tris[t + 2]], axis, bu, bv, value);
                    float cr = Vector3.Cross(B - A, C - A)[axis];
                    // the lower half's cap faces +axis, the upper half's cap faces -axis
                    if (cr > 0)
                    {
                        below.Tri(1, A, B, C, nUp, nUp, nUp);
                        above.Tri(1, A, C, B, -nUp, -nUp, -nUp);
                    }
                    else
                    {
                        below.Tri(1, A, C, B, nUp, nUp, nUp);
                        above.Tri(1, A, B, C, -nUp, -nUp, -nUp);
                    }
                }
            }
            return true;
        }

        static Vector3 To3(Vector2 q, int axis, int bu, int bv, float value)
        {
            Vector3 r = Vector3.zero;
            r[axis] = value;
            r[bu] = q.x;
            r[bv] = q.y;
            return r;
        }

        /// <summary>edge/plane intersection, from sorted endpoints so shared edges match exactly</summary>
        static void Cut(Vector3 a, Vector3 b, Vector3 na, Vector3 nb, int axis, float value, out Vector3 p, out Vector3 n)
        {
            if (Less(b, a))
            {
                var t1 = a; a = b; b = t1;
                var t2 = na; na = nb; nb = t2;
            }
            float t = (value - a[axis]) / (b[axis] - a[axis]);
            p = a + (b - a) * t;
            p[axis] = value;
            n = Vector3.Normalize(na + (nb - na) * t);
        }

        static bool Less(Vector3 a, Vector3 b)
        {
            if (a.x != b.x) return a.x < b.x;
            if (a.y != b.y) return a.y < b.y;
            return a.z < b.z;
        }

        static long Key(float u, float v)
        {
            long a = (long)System.Math.Round(u * 1e5);
            long b = (long)System.Math.Round(v * 1e5);
            return (a << 32) ^ (b & 0xffffffffL);
        }

        static List<List<Vector2>> ChainLoops(List<Vector4> segs)
        {
            var nodes = new Dictionary<long, int>();
            var pts = new List<Vector2>();
            var adj = new List<List<int>>();
            int Node(float u, float v)
            {
                long k = Key(u, v);
                if (!nodes.TryGetValue(k, out int id))
                {
                    id = pts.Count;
                    nodes[k] = id;
                    pts.Add(new Vector2(u, v));
                    adj.Add(new List<int>(2));
                }
                return id;
            }
            foreach (var s in segs)
            {
                int i = Node(s.x, s.y), j = Node(s.z, s.w);
                if (i == j) continue;
                adj[i].Add(j);
                adj[j].Add(i);
            }
            var used = new bool[pts.Count];
            var loops = new List<List<Vector2>>();
            for (int start = 0; start < pts.Count; start++)
            {
                if (used[start]) continue;
                var loop = new List<Vector2>();
                int prev = -1, cur = start;
                while (cur >= 0 && !used[cur])
                {
                    used[cur] = true;
                    loop.Add(pts[cur]);
                    int next = -1;
                    foreach (int k in adj[cur])
                        if (k != prev && !used[k]) { next = k; break; }
                    prev = cur;
                    cur = next;
                }
                if (loop.Count >= 3) loops.Add(loop);
            }
            // drop loops nested in another one (holes are rare in food cross sections)
            var result = new List<List<Vector2>>();
            for (int i = 0; i < loops.Count; i++)
            {
                int depth = 0;
                for (int j = 0; j < loops.Count; j++)
                    if (i != j && Triangulator.Inside(loops[i][0], loops[j])) depth++;
                if (depth % 2 == 0) result.Add(loops[i]);
            }
            return result;
        }
    }

    public static class Triangulator
    {
        public static float Area(List<Vector2> poly)
        {
            float a = 0f;
            for (int i = 0, j = poly.Count - 1; i < poly.Count; j = i++)
                a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
            return a * 0.5f;
        }

        public static bool Inside(Vector2 p, List<Vector2> poly)
        {
            bool c = false;
            for (int i = 0, j = poly.Count - 1; i < poly.Count; j = i++)
            {
                Vector2 a = poly[i], b = poly[j];
                if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c;
            }
            return c;
        }

        /// <summary>Ear clipping of a simple polygon; returns indices into poly (CCW triangles).</summary>
        public static List<int> EarClip(List<Vector2> poly)
        {
            var result = new List<int>();
            int n = poly.Count;
            if (n < 3) return result;
            var idx = new List<int>(n);
            if (Area(poly) > 0) for (int i = 0; i < n; i++) idx.Add(i);
            else for (int i = n - 1; i >= 0; i--) idx.Add(i);

            int guard = 0;
            while (idx.Count > 3 && guard++ < n * n)
            {
                bool clipped = false;
                for (int i = 0; i < idx.Count; i++)
                {
                    int i0 = idx[(i + idx.Count - 1) % idx.Count], i1 = idx[i], i2 = idx[(i + 1) % idx.Count];
                    Vector2 a = poly[i0], b = poly[i1], c = poly[i2];
                    float cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
                    if (cross <= 1e-12f) continue; // reflex or degenerate
                    bool ear = true;
                    for (int k = 0; k < idx.Count && ear; k++)
                    {
                        int ik = idx[k];
                        if (ik == i0 || ik == i1 || ik == i2) continue;
                        if (InTriangle(poly[ik], a, b, c)) ear = false;
                    }
                    if (!ear) continue;
                    result.Add(i0); result.Add(i1); result.Add(i2);
                    idx.RemoveAt(i);
                    clipped = true;
                    break;
                }
                if (!clipped)
                {
                    // numerically stuck: fan the rest
                    for (int i = 1; i + 1 < idx.Count; i++) { result.Add(idx[0]); result.Add(idx[i]); result.Add(idx[i + 1]); }
                    return result;
                }
            }
            if (idx.Count == 3) { result.Add(idx[0]); result.Add(idx[1]); result.Add(idx[2]); }
            return result;
        }

        static bool InTriangle(Vector2 p, Vector2 a, Vector2 b, Vector2 c)
        {
            float d1 = (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
            float d2 = (p.x - c.x) * (b.y - c.y) - (b.x - c.x) * (p.y - c.y);
            float d3 = (p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y);
            bool hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
            bool hasPos = d1 > 0 || d2 > 0 || d3 > 0;
            return !(hasNeg && hasPos);
        }
    }
}
