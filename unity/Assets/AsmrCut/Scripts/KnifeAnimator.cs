using System;
using System.Collections.Generic;
using UnityEngine;

namespace AsmrCut
{
    /// <summary>
    /// Long chef's knife and its three moves (poses are in the food's local frame):
    ///  - axis 0 (X): vertical chop across the food;
    ///  - axis 1 (Y): the blade lies flat and slides in from the front;
    ///  - axis 2 (Z): vertical chop along the food.
    /// Model frame: blade in the XY plane, edge toward -Y, tip toward -X, handle toward +X.
    /// The camera looks along +Z, so the front of the food is -Z.
    /// </summary>
    public class KnifeAnimator : MonoBehaviour
    {
        [Tooltip("Optional knife model. Leave empty to build a procedural chef's knife.")]
        public Transform model;
        public Material bladeMaterial;
        public Material handleMaterial;
        public float bladeLength = 2.3f;
        public float bladeHeight = 0.5f;
        [Tooltip("How high the knife goes between two chops")]
        public float raise = 2.6f;

        /// <summary>food frame values, set by the game</summary>
        [NonSerialized] public float floorY;
        [NonSerialized] public float depth = 1.2f;

        struct Swing
        {
            public int Axis;
            public float Pos, T, Dur;
            public Action OnImpact;
            public bool Hit;
        }

        readonly Queue<Swing> queue = new Queue<Swing>();
        Swing current;
        bool hasCurrent;

        public bool Busy => hasCurrent || queue.Count > 0;

        void Awake()
        {
            if (model == null) model = BuildKnife();
            SetPose(2, 0f, 1f);
        }

        public void Chop(int axis, float pos, float duration, Action onImpact)
        {
            queue.Enqueue(new Swing { Axis = axis, Pos = pos, Dur = Mathf.Max(0.03f, duration), OnImpact = onImpact });
        }

        /// <summary>resolve every pending swing immediately</summary>
        public void Clear()
        {
            if (hasCurrent && !current.Hit) current.OnImpact?.Invoke();
            while (queue.Count > 0)
            {
                var s = queue.Dequeue();
                s.OnImpact?.Invoke();
            }
            hasCurrent = false;
        }

        void Update()
        {
            float remaining = Time.deltaTime;
            while (remaining > 0f)
            {
                if (!hasCurrent)
                {
                    if (queue.Count == 0) break;
                    current = queue.Dequeue();
                    hasCurrent = true;
                }
                float step = Mathf.Min(remaining, current.Dur - current.T);
                current.T += step;
                remaining -= step;
                // 0..0.45 fall (ease-in), 0.45..0.55 rest on the board, 0.55..1 back up
                float u = current.T / current.Dur;
                float k = u < 0.45f ? 1f - Mathf.Pow(u / 0.45f, 2.2f) : u < 0.55f ? 0f : Mathf.Pow((u - 0.55f) / 0.45f, 1.5f);
                if (!current.Hit && u >= 0.45f)
                {
                    current.Hit = true;
                    current.OnImpact?.Invoke();
                }
                SetPose(current.Axis, current.Pos, k);
                if (current.T >= current.Dur - 1e-5f) hasCurrent = false;
                if (step <= 0f) break;
            }
            // too many queued swings: resolve them instantly
            while (queue.Count > 6)
            {
                var s = queue.Dequeue();
                s.OnImpact?.Invoke();
            }
        }

        void SetPose(int axis, float pos, float k)
        {
            float half = bladeHeight * 0.5f;
            float lift = floorY + half;
            Vector3 p;
            Quaternion q;
            if (axis == 0)
            {
                // blade plane YZ, handle toward the back (+Z), seen slightly from the side
                q = Quaternion.Euler(0f, 14f, 0f) * Quaternion.Euler(0f, -90f, 0f);
                p = new Vector3(pos, lift + k * raise, 0.25f);
            }
            else if (axis == 2)
            {
                // blade plane XY, handle to the right
                q = Quaternion.identity;
                p = new Vector3(-0.15f, lift + k * raise, pos);
            }
            else
            {
                // blade flat, edge toward the back (+Z), slides in from the front (-Z)
                q = Quaternion.Euler(-90f, 0f, 0f);
                p = new Vector3(-0.15f, pos, depth * 0.5f - half - k * (depth + 1.4f));
            }
            transform.localPosition = p;
            transform.localRotation = q;
        }

        // ------------------------------------------------------------ procedural knife
        Transform BuildKnife()
        {
            var root = new GameObject("Chef knife").transform;
            root.SetParent(transform, false);

            float W = bladeLength, H = bladeHeight;
            // outline: straight spine, edge curving up to the tip (tip at -X)
            var outline = new List<Vector2>
            {
                new Vector2(W / 2, -H / 2),
            };
            for (int i = 0; i <= 12; i++)
            {
                float t = i / 12f;
                // bezier from the end of the straight edge up to the tip
                Vector2 p0 = new Vector2(-W / 2 + 0.75f, -H / 2), p1 = new Vector2(-W / 2 + 0.35f, -H / 2);
                Vector2 p2 = new Vector2(-W / 2 + 0.08f, H / 2 - 0.22f), p3 = new Vector2(-W / 2, H / 2 - 0.04f);
                float it = 1f - t;
                outline.Add(it * it * it * p0 + 3 * it * it * t * p1 + 3 * it * t * t * p2 + t * t * t * p3);
            }
            outline.Add(new Vector2(-W / 2 + 0.06f, H / 2));
            outline.Add(new Vector2(W / 2, H / 2));

            var blade = new GameObject("Blade");
            blade.transform.SetParent(root, false);
            blade.AddComponent<MeshFilter>().sharedMesh = ExtrudeBlade(outline, 0.018f, H);
            blade.AddComponent<MeshRenderer>().sharedMaterial = bladeMaterial;

            var handle = GameObject.CreatePrimitive(PrimitiveType.Capsule);
            Destroy(handle.GetComponent<Collider>());
            handle.name = "Handle";
            handle.transform.SetParent(root, false);
            handle.transform.localPosition = new Vector3(W / 2 + 0.36f, H / 2 - 0.1f, 0f);
            handle.transform.localRotation = Quaternion.Euler(0f, 0f, 90f);
            handle.transform.localScale = new Vector3(0.11f, 0.36f, 0.085f);
            if (handleMaterial != null) handle.GetComponent<MeshRenderer>().sharedMaterial = handleMaterial;
            return root;
        }

        /// <summary>flat blade that gets thinner toward the edge</summary>
        static Mesh ExtrudeBlade(List<Vector2> outline, float thickness, float height)
        {
            var verts = new List<Vector3>();
            var tris = new List<int>();
            var cap = Triangulator.EarClip(outline); // counter-clockwise triangles
            float Th(float y) => thickness * 0.5f * (0.06f + 0.94f * Mathf.SmoothStep(0f, 1f, (y + height / 2) / 0.2f));
            int n = outline.Count;
            // front (+z) and back (-z) faces; normal = cross(B - A, C - A)
            for (int side = 0; side < 2; side++)
            {
                int start = verts.Count;
                float s = side == 0 ? 1f : -1f;
                foreach (var p in outline) verts.Add(new Vector3(p.x, p.y, s * Th(p.y)));
                for (int i = 0; i + 2 < cap.Count; i += 3)
                {
                    if (side == 0) { tris.Add(start + cap[i]); tris.Add(start + cap[i + 1]); tris.Add(start + cap[i + 2]); }
                    else { tris.Add(start + cap[i]); tris.Add(start + cap[i + 2]); tris.Add(start + cap[i + 1]); }
                }
            }
            // rim, with its own vertices for crisp edges; outward = left of travel for a clockwise outline
            bool cw = Triangulator.Area(outline) < 0f;
            for (int i = 0; i < n; i++)
            {
                Vector2 p = outline[i], q = outline[(i + 1) % n];
                int a = verts.Count;
                verts.Add(new Vector3(p.x, p.y, Th(p.y)));
                verts.Add(new Vector3(q.x, q.y, Th(q.y)));
                verts.Add(new Vector3(q.x, q.y, -Th(q.y)));
                verts.Add(new Vector3(p.x, p.y, -Th(p.y)));
                if (cw) { tris.Add(a); tris.Add(a + 1); tris.Add(a + 2); tris.Add(a); tris.Add(a + 2); tris.Add(a + 3); }
                else { tris.Add(a); tris.Add(a + 2); tris.Add(a + 1); tris.Add(a); tris.Add(a + 3); tris.Add(a + 2); }
            }
            var m = new Mesh { name = "Knife blade" };
            m.SetVertices(verts);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            m.RecalculateBounds();
            return m;
        }
    }
}
