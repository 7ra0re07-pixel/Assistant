using System.Globalization;
using UnityEngine;

namespace AsmrCut
{
    /// <summary>
    /// A run goes to a target number of cuts, like in the reference videos:
    ///  - the first 2/3 alternate X and Y cuts: a regular grid of grooves, 0 cubes;
    ///  - the last 1/3 cut the third axis (Z) layer by layer, which releases cubes.
    /// Beyond the target, cuts keep going round-robin on the 3 axes.
    /// </summary>
    public struct CutPlan
    {
        public int Target;
        /// <summary>cuts per axis on X and Y</summary>
        public int P;
        /// <summary>cuts on the third axis</summary>
        public int Z;

        public static CutPlan Make(int target)
        {
            // measured on the video: the cube phase starts at 2·⌈N/3⌉ (667 → 0 cubes for 1 000)
            int p = Mathf.CeilToInt(target / 3f);
            return new CutPlan { Target = target, P = p, Z = Mathf.Max(1, target - 2 * p) };
        }

        /// <summary>axis of the n-th cut (1-based): 0 = X, 1 = Y, 2 = Z</summary>
        public int AxisOf(int n)
        {
            if (n <= 2 * P) return n % 2 == 1 ? 0 : 1;
            if (n <= Target) return 2;
            return (n - Target - 1) % 3;
        }

        /// <summary>number of cuts per axis after n cuts</summary>
        public Vector3Int CountsFor(int n)
        {
            if (n <= 2 * P) return new Vector3Int((n + 1) / 2, n / 2, 0);
            if (n <= Target) return new Vector3Int(P, P, n - 2 * P);
            int e = n - Target;
            return new Vector3Int(P + (e + 2) / 3, P + (e + 1) / 3, Z + e / 3);
        }

        /// <summary>
        /// Cubes counter, as in the videos:
        ///  - 0 while the third axis has not been cut;
        ///  - during the third-axis phase, the cubes that actually fell so far:
        ///    (a+1)(b+1)(Z+1) × fill × share of the food volume already released;
        ///  - at the end of the run (and beyond): (a+1)(b+1)(c+1) × fill.
        /// </summary>
        public long CubesFor(int n, float fill, float released)
        {
            Vector3Int c = CountsFor(n);
            if (c.z == 0) return 0;
            double ab = (double)(c.x + 1) * (c.y + 1);
            if (n < Target) return (long)System.Math.Round(ab * (Z + 1) * fill * released);
            return (long)System.Math.Round(ab * (c.z + 1) * fill);
        }
    }

    public static class CutFormat
    {
        /// <summary>above this value the counter shows "≈" and rounds to the thousand (like the videos)</summary>
        public const long ApproxFrom = 20000;
        static readonly NumberFormatInfo Fr = CreateFormat();

        static NumberFormatInfo CreateFormat()
        {
            var f = (NumberFormatInfo)CultureInfo.InvariantCulture.NumberFormat.Clone();
            f.NumberGroupSeparator = " ";
            return f;
        }

        public static string Format(long v)
        {
            bool approx = v >= ApproxFrom;
            long r = approx ? (long)System.Math.Round(v / 1000.0) * 1000 : v;
            return (approx ? "≈ " : "") + r.ToString("#,0", Fr);
        }
    }

    /// <summary>
    /// Timing of a run, fitted on the reference video:
    ///  - grid phase (2/3 of the cuts): ~6 s for 100 cuts, ~9 s for 1 000,
    ///    ~3 cuts/s for short runs (every swing is visible);
    ///  - cube phase (1/3): ~6 s, ~4 cuts/s for short runs.
    /// </summary>
    public class RunSchedule
    {
        public readonly float T1, T2;
        readonly CutPlan plan;

        public RunSchedule(CutPlan plan)
        {
            this.plan = plan;
            int n = 2 * plan.P;
            bool shortRun = plan.Target <= 60;
            T1 = shortRun ? Mathf.Max(n / 3.1f, 2f) : Mathf.Max(5.5f, 6f + 0.9f * Mathf.Log(plan.Target / 100f, 2f));
            T2 = shortRun ? Mathf.Max(plan.Z / 4.2f, 2f) : 6f + 0.4f * Mathf.Max(0f, Mathf.Log(plan.Target / 500f, 2f));
        }

        public float Duration => T1 + T2;

        public int CutsAt(float t)
        {
            int n = 2 * plan.P;
            if (t <= T1) return Mathf.FloorToInt(n * (t / T1));
            return Mathf.Min(n + plan.Z, Mathf.FloorToInt(n + plan.Z * Mathf.Min(1f, (t - T1) / T2)));
        }

        /// <summary>current pace, cuts per second</summary>
        public float RateAt(float t) => t <= T1 ? 2f * plan.P / T1 : plan.Z / T2;
    }

    public static class AutoTargets
    {
        /// <summary>Auto mode: ever longer runs, like the videos (exponential up to 10 000).</summary>
        public static readonly int[] Values = { 50, 100, 250, 500, 1000, 2500, 5000, 10000 };
    }
}
