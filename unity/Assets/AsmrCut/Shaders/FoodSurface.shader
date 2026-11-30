// ASMR Cut — procedural "volumetric" food surface for URP (Unity 2022.3+ / Unity 6).
// Colours are a function of the OBJECT-SPACE position inside the food, so every
// cut face, every falling cube and the heap show a coherent interior
// (skin, rind, flesh, seeds, core) without any texture.
//
// _Mode: 0 = skin (outer surface), 1 = interior (cut faces),
//        2 = cube instance (uses _Origin/_Size per instance), 3 = heap of fine bits.
Shader "AsmrCut/FoodSurface"
{
    Properties
    {
        _Mode ("Mode (0 skin, 1 interior, 2 cube, 3 heap)", Float) = 0

        [Header(Shape)]
        _Center ("Center", Vector) = (0, 0, 0, 0)
        _Radii ("Ellipsoid radii", Vector) = (1, 0.6, 0.64, 0)
        _Taper ("Taper toward +X", Range(0, 1)) = 0.35

        [Header(Skin)]
        _SkinColor ("Skin", Color) = (0.86, 0.06, 0.42, 1)
        _SkinColor2 ("Skin variation", Color) = (0.98, 0.24, 0.58, 1)
        _AccentColor ("Scale tips", Color) = (0.6, 0.85, 0.2, 1)
        _ScaleRows ("Scale rows per unit (0 = none)", Float) = 2.94
        _ScalesPerRing ("Scales per ring", Float) = 5
        _SkinSmoothness ("Skin smoothness", Range(0, 1)) = 0.65

        [Header(Interior)]
        _SkinThickness ("Skin thickness (normalized)", Range(0, 0.2)) = 0.04
        _RindColor ("Rind / under-skin", Color) = (0.98, 0.8, 0.88, 1)
        _RindThickness ("Rind thickness (normalized)", Range(0, 0.3)) = 0.05
        _FleshColor ("Flesh", Color) = (0.97, 0.96, 0.93, 1)
        _FleshColor2 ("Flesh variation", Color) = (0.9, 0.89, 0.86, 1)
        _CoreColor ("Core", Color) = (1, 1, 1, 1)
        _CoreRadius ("Core radius around X (0 = none)", Range(0, 0.6)) = 0
        _SeedColor ("Seeds", Color) = (0.03, 0.025, 0.02, 1)
        _SeedDensity ("Seed cells per unit (0 = none)", Float) = 42
        _SeedSize ("Seed size (cell units)", Range(0, 0.5)) = 0.16
        _SeedBand ("Seed band (min r, max r, probability)", Vector) = (0, 0.93, 0.75, 0)
        _FleshSmoothness ("Flesh smoothness", Range(0, 1)) = 0.75

        [Header(Cuts)]
        _BoxMin ("Food bounds min", Vector) = (-1, -0.6, -0.64, 0)
        _BoxSize ("Food bounds size", Vector) = (2, 1.2, 1.28, 0)
        _Counts ("Grid cuts (x, y)", Vector) = (0, 0, 0, 0)
        _GrooveWidth ("Groove width", Float) = 0.0016
        _Grain ("Heap grain size", Float) = 0.02
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

        CBUFFER_START(UnityPerMaterial)
            float _Mode;
            float4 _Center, _Radii;
            float _Taper;
            float4 _SkinColor, _SkinColor2, _AccentColor;
            float _ScaleRows, _ScalesPerRing, _SkinSmoothness;
            float _SkinThickness;
            float4 _RindColor;
            float _RindThickness;
            float4 _FleshColor, _FleshColor2, _CoreColor;
            float _CoreRadius;
            float4 _SeedColor;
            float _SeedDensity, _SeedSize;
            float4 _SeedBand;
            float _FleshSmoothness;
            float4 _BoxMin, _BoxSize, _Counts;
            float _GrooveWidth, _Grain;
        CBUFFER_END

        UNITY_INSTANCING_BUFFER_START(Props)
            UNITY_DEFINE_INSTANCED_PROP(float4, _Origin)
            UNITY_DEFINE_INSTANCED_PROP(float4, _Size)
        UNITY_INSTANCING_BUFFER_END(Props)

        struct Attributes
        {
            float4 positionOS : POSITION;
            float3 normalOS : NORMAL;
            UNITY_VERTEX_INPUT_INSTANCE_ID
        };

        // position inside the food for this vertex (cubes: their place in the food)
        float3 FoodPosition(float3 positionOS)
        {
            if (_Mode > 1.5 && _Mode < 2.5)
            {
                float3 o = UNITY_ACCESS_INSTANCED_PROP(Props, _Origin).xyz;
                float3 s = UNITY_ACCESS_INSTANCED_PROP(Props, _Size).xyz;
                return o + positionOS * s;
            }
            return positionOS;
        }
        ENDHLSL

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_instancing
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile _ _ADDITIONAL_LIGHTS_VERTEX _ADDITIONAL_LIGHTS
            #pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #pragma multi_compile_fragment _ _SCREEN_SPACE_OCCLUSION
            #pragma multi_compile _ LIGHTMAP_SHADOW_MIXING
            #pragma multi_compile _ SHADOWS_SHADOWMASK
            #pragma multi_compile _ _FORWARD_PLUS _CLUSTER_LIGHT_LOOP
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
                float3 normalWS : TEXCOORD1;
                float3 foodPos : TEXCOORD2;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            // ---------------------------------------------------------- noise
            float Hash13(float3 p)
            {
                p = frac(p * 0.1031);
                p += dot(p, p.zyx + 31.32);
                return frac((p.x + p.y) * p.z);
            }
            float3 Hash33(float3 p)
            {
                p = frac(p * float3(0.1031, 0.1030, 0.0973));
                p += dot(p, p.yxz + 33.33);
                return frac((p.xxy + p.yxx) * p.zyx);
            }
            float VNoise(float3 p)
            {
                float3 i = floor(p);
                float3 f = frac(p);
                f = f * f * (3.0 - 2.0 * f);
                float a = Hash13(i), b = Hash13(i + float3(1, 0, 0)), c = Hash13(i + float3(0, 1, 0)), d = Hash13(i + float3(1, 1, 0));
                float e = Hash13(i + float3(0, 0, 1)), g = Hash13(i + float3(1, 0, 1)), k = Hash13(i + float3(0, 1, 1)), l = Hash13(i + float3(1, 1, 1));
                return lerp(lerp(lerp(a, b, f.x), lerp(c, d, f.x), f.y), lerp(lerp(e, g, f.x), lerp(k, l, f.x), f.y), f.z);
            }
            float Fbm(float3 p)
            {
                float s = 0.0, a = 0.5;
                [unroll] for (int i = 0; i < 4; i++) { s += a * VNoise(p); p = p * 2.03 + float3(1.7, 9.2, 3.1); a *= 0.5; }
                return s / 0.9375;
            }
            // xyz = vector from the nearest feature point, w = cell id hash
            float4 Voronoi(float3 p)
            {
                float3 i = floor(p);
                float3 f = frac(p);
                float best = 8.0;
                float3 bv = 0;
                float id = 0;
                [unroll] for (int z = -1; z <= 1; z++)
                [unroll] for (int y = -1; y <= 1; y++)
                [unroll] for (int x = -1; x <= 1; x++)
                {
                    float3 g = float3(x, y, z);
                    float3 r = f - (g + Hash33(i + g));
                    float d = dot(r, r);
                    if (d < best) { best = d; bv = r; id = Hash13(i + g + 17.0); }
                }
                return float4(bv, id);
            }

            // ---------------------------------------------------------- food
            float NormRadius(float3 p)
            {
                float3 q = p - _Center.xyz;
                float t = 1.0 - _Taper * smoothstep(0.35 * _Radii.x, _Radii.x, q.x);
                return length(q / float3(_Radii.x, _Radii.y * t, _Radii.z * t));
            }

            void Skin(float3 p, out float3 col, out float smooth)
            {
                float n = Fbm(p * 4.0);
                col = lerp(_SkinColor.rgb, _SkinColor2.rgb, smoothstep(0.3, 0.7, n));
                col *= 0.9 + 0.15 * Fbm(p * 25.0);
                smooth = _SkinSmoothness;
                if (_ScaleRows > 0.0)
                {
                    // scales (dragon fruit bracts): triangles pointing toward +X, tips in the accent colour
                    float3 q = p - _Center.xyz;
                    float theta = atan2(q.z, q.y);
                    float xn = (q.x + 2.0) * _ScaleRows;
                    float row = floor(xn);
                    float u = theta / 6.2831853 * _ScalesPerRing - fmod(row, 2.0) * 0.5;
                    float across = u - floor(u + 0.5);
                    float along = xn - row - 0.5;
                    float w = 0.42 * (0.5 - along);
                    if (abs(across) < w && abs(q.x) < _Radii.x * 0.9)
                        col = lerp(col * 1.05, _AccentColor.rgb, smoothstep(0.35, 0.75, along + 0.5));
                }
            }

            void Interior(float3 p, out float3 col, out float smooth)
            {
                float r = NormRadius(p);
                col = lerp(_FleshColor.rgb, _FleshColor2.rgb, Fbm(p * 9.0));
                float4 cl = Voronoi(p * 70.0);
                col *= 1.0 - smoothstep(0.1, 0.5, length(cl.xyz)) * 0.06;
                smooth = _FleshSmoothness;
                if (_CoreRadius > 0.0)
                {
                    float3 q = p - _Center.xyz;
                    float rho = length(q.yz / _Radii.yz);
                    col = lerp(col, _CoreColor.rgb, 1.0 - smoothstep(_CoreRadius * 0.85, _CoreRadius, rho));
                }
                if (_SeedDensity > 0.0)
                {
                    float4 s = Voronoi(p * _SeedDensity);
                    if (s.w < _SeedBand.z && length(s.xyz) < _SeedSize && r > _SeedBand.x && r < _SeedBand.y)
                    {
                        col = _SeedColor.rgb;
                        smooth = 0.85;
                    }
                }
                float rindStart = 1.0 - _SkinThickness - _RindThickness;
                col = lerp(col, _RindColor.rgb, smoothstep(rindStart - 0.02, rindStart, r) * 0.7);
                float skin = smoothstep(1.0 - _SkinThickness, 1.0 - _SkinThickness + 0.012, r);
                col = lerp(col, _SkinColor.rgb, skin);
                smooth = lerp(smooth, _SkinSmoothness, skin);
            }

            // regular grid of grooves left by the X and Y cuts
            float Grooves(float3 fp)
            {
                float3 bp = fp - _BoxMin.xyz;
                float lineAmount = 0.0;
                [unroll] for (int j = 0; j < 2; j++)
                {
                    float c = _Counts[j];
                    if (c < 0.5) continue;
                    float sp = _BoxSize[j] / (c + 1.0);
                    float t = bp[j] / sp;
                    float f = frac(t);
                    float dist = min(f, 1.0 - f) * sp;
                    float aa = fwidth(fp[j]) + 1e-5;
                    float l = 1.0 - smoothstep(_GrooveWidth, _GrooveWidth + aa * 1.5, dist);
                    l *= step(0.5, t) * step(t, c + 0.5);
                    // denser than the pixels: blends into a darker tone
                    l = lerp(0.35, l, saturate(sp / (aa * 4.0)));
                    lineAmount = max(lineAmount, l);
                }
                return lineAmount;
            }

            Varyings vert(Attributes v)
            {
                Varyings o = (Varyings)0;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_TRANSFER_INSTANCE_ID(v, o);
                VertexPositionInputs pos = GetVertexPositionInputs(v.positionOS.xyz);
                VertexNormalInputs nrm = GetVertexNormalInputs(v.normalOS);
                o.positionCS = pos.positionCS;
                o.positionWS = pos.positionWS;
                o.normalWS = nrm.normalWS;
                o.foodPos = FoodPosition(v.positionOS.xyz);
                return o;
            }

            half4 frag(Varyings i) : SV_Target
            {
                UNITY_SETUP_INSTANCE_ID(i);
                float3 col;
                float smooth;
                float3 fp = i.foodPos;
                if (_Mode < 0.5)
                {
                    Skin(fp, col, smooth);
                }
                else if (_Mode > 2.5)
                {
                    // heap: every grain shows the inside of the food at a random place (skin included)
                    float4 v = Voronoi(fp / _Grain);
                    float3 cid = floor((fp - v.xyz * _Grain) / _Grain + 0.5);
                    float3 sp = _BoxMin.xyz + _BoxSize.xyz * (0.5 + (Hash33(cid * 1.37 + 11.0) - 0.5) * 0.66);
                    Interior(sp, col, smooth);
                    float edge = smoothstep(0.32, 0.62, length(v.xyz));
                    col *= 1.0 - edge * 0.4;
                    smooth *= 1.0 - edge * 0.5;
                }
                else
                {
                    Interior(fp, col, smooth);
                }
                if (_Mode < 1.5)
                {
                    float g = Grooves(fp);
                    col = lerp(col, col * 0.25, g);
                    smooth *= 1.0 - g * 0.6;
                }

                InputData inputData = (InputData)0;
                inputData.positionWS = i.positionWS;
                inputData.normalWS = NormalizeNormalPerPixel(i.normalWS);
                inputData.viewDirectionWS = GetWorldSpaceNormalizeViewDir(i.positionWS);
                inputData.shadowCoord = TransformWorldToShadowCoord(i.positionWS);
                inputData.fogCoord = 0;
                inputData.bakedGI = SampleSH(inputData.normalWS);
                inputData.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.positionCS);
                inputData.shadowMask = half4(1, 1, 1, 1);

                SurfaceData s = (SurfaceData)0;
                s.albedo = col;
                s.metallic = 0;
                s.specular = 0;
                s.smoothness = smooth;
                s.occlusion = 1;
                s.alpha = 1;
                s.normalTS = half3(0, 0, 1);
                return UniversalFragmentPBR(inputData, s);
            }
            ENDHLSL
        }

        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            ZWrite On
            ZTest LEqual
            ColorMask 0

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_instancing
            #pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"

            float3 _LightDirection;
            float3 _LightPosition;

            float4 vert(Attributes v) : SV_POSITION
            {
                UNITY_SETUP_INSTANCE_ID(v);
                float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
                float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
            #if _CASTING_PUNCTUAL_LIGHT_SHADOW
                float3 lightDir = normalize(_LightPosition - positionWS);
            #else
                float3 lightDir = _LightDirection;
            #endif
                float4 positionCS = TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDir));
            #if UNITY_REVERSED_Z
                positionCS.z = min(positionCS.z, UNITY_NEAR_CLIP_VALUE);
            #else
                positionCS.z = max(positionCS.z, UNITY_NEAR_CLIP_VALUE);
            #endif
                return positionCS;
            }

            half4 frag() : SV_Target { return 0; }
            ENDHLSL
        }

        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }
            ZWrite On
            ColorMask R

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_instancing

            float4 vert(Attributes v) : SV_POSITION
            {
                UNITY_SETUP_INSTANCE_ID(v);
                return TransformObjectToHClip(v.positionOS.xyz);
            }

            half frag() : SV_Target { return 0; }
            ENDHLSL
        }

        Pass
        {
            Name "DepthNormals"
            Tags { "LightMode" = "DepthNormals" }
            ZWrite On

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_instancing

            struct VaryingsDN
            {
                float4 positionCS : SV_POSITION;
                float3 normalWS : TEXCOORD0;
            };

            VaryingsDN vert(Attributes v)
            {
                VaryingsDN o;
                UNITY_SETUP_INSTANCE_ID(v);
                o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
                o.normalWS = TransformObjectToWorldNormal(v.normalOS);
                return o;
            }

            half4 frag(VaryingsDN i) : SV_Target
            {
                return half4(NormalizeNormalPerPixel(i.normalWS), 0.0);
            }
            ENDHLSL
        }
    }
    FallBack Off
}
