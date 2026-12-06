"use client";
import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Billboard, Line, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { Compass } from "@phosphor-icons/react";
import type { Cycle } from "@/lib/api";
import { ADVISOR_NAME, usd } from "@/lib/content";
import { rosette } from "@/lib/guilloche";
import { ICON, LIME, seatColors, tone, toneHex, verb } from "./committee-parts";

// The committee as a small 3D scene: the agent's die glows at the center, its advisors orbit it on a tilted ring.
// Labels are plain HTML laid over the canvas, projected every frame and clamped to the stage so they never clip.

const RING = 3; // orbit radius
const ORB = 0.36; // advisor orb radius
const CORE = 0.62; // seal disc radius
const FOV = 34;
const ELEV = 0.6; // camera elevation, radians
const ARC_IN = 0.46; // confidence ring, inner radius
const ARC_OUT = 0.5;

interface Seat {
  role: string;
  name: string;
  confidence: number;
  stance: string;
  stanceColor: string;
  followed: boolean;
  bg: string;
  fg: string;
  pos: THREE.Vector3;
  /** Seats on the far half of the ring carry their label above the orb, near ones below, so labels never cross the core. */
  above: boolean;
}

function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(prefers-reduced-motion: reduce)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => true,
  );
}

/** Only render while the stage is on screen. */
function useOnScreen(ref: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOn(e.isIntersecting), { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return on;
}

export default function Committee3D({ seed, cycle, onReady, onFail }: { seed: string; cycle: Cycle; onReady?: () => void; onFail?: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const icons = useRef<(HTMLDivElement | null)[]>([]);
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const reduced = useReducedMotion();
  const onScreen = useOnScreen(wrap);

  const seats = useMemo<Seat[]>(() => {
    const n = cycle.opinions.length;
    return cycle.opinions.map((o, i) => {
      const ang = -Math.PI / 2 + (i / n) * Math.PI * 2;
      const z = Math.sin(ang);
      const { bg, fg } = seatColors(o.role);
      return {
        role: o.role,
        name: ADVISOR_NAME[o.role] ?? o.role,
        confidence: Math.max(0.02, Math.min(1, o.confidence)),
        stance: `${verb(o.action)}${o.amountUsd > 0 ? ` ${usd(o.amountUsd, 0)}` : ""}`,
        stanceColor: tone(o.action),
        followed: cycle.followed.includes(o.role),
        bg,
        fg,
        pos: new THREE.Vector3(RING * Math.cos(ang), 0, RING * z),
        above: z < -0.2,
      };
    });
  }, [cycle]);

  return (
    <div ref={wrap} className="relative h-full w-full">
      <Guard onFail={onFail}>
      <Canvas
        dpr={[1, 2]}
        frameloop={onScreen && !reduced ? "always" : "demand"}
        camera={{ fov: FOV, near: 0.1, far: 60, position: [0, 4, 8] }}
        gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
        onCreated={() => onReady?.()}
        style={{ position: "absolute", inset: 0 }}
      >
        <Scene seed={seed} seats={seats} decided={toneHex(cycle.action)} reduced={reduced} icons={icons} labels={labels} />
      </Canvas>
      </Guard>

      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {seats.map((s, i) => {
          const Glyph = ICON[s.role] ?? Compass;
          return (
            <div key={s.role}>
              <div
                ref={(el) => {
                  icons.current[i] = el;
                }}
                className="cm-glyph absolute left-0 top-0"
              >
                <Glyph size={20} weight="duotone" color={s.fg} />
              </div>
              <div
                ref={(el) => {
                  labels.current[i] = el;
                }}
                className="cm-label absolute left-0 top-0 whitespace-nowrap text-center"
              >
                <p className="text-[13px] font-semibold leading-tight text-ink">
                  {s.name}
                  <span className="ml-1.5 font-mono text-[11.5px] font-medium" style={{ color: s.fg }}>
                    {Math.round(s.confidence * 100)}% sure
                  </span>
                </p>
                <p className="mt-0.5 text-[12.5px] font-medium leading-tight" style={{ color: s.stanceColor }}>
                  {s.stance}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** If the GL context cannot be created or the scene throws, hand the stage back to the SVG table. */
class Guard extends Component<{ onFail?: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail?.();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/* ------------------------------------------------------------------ textures */

let dot: THREE.Texture | null = null;
/** A soft round sprite, shared by glows and particles. */
function dotTexture() {
  if (dot) return dot;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.25, "rgba(255,255,255,0.55)");
  r.addColorStop(0.6, "rgba(255,255,255,0.12)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  dot = new THREE.CanvasTexture(c);
  dot.colorSpace = THREE.SRGBColorSpace;
  return dot;
}

/** The agent's guilloché die, engraved in lime on its dark seal. */
function useSealTexture(seed: string) {
  const tex = useMemo(() => {
    const S = 1024;
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const g = c.getContext("2d")!;
    const k = S / 100;
    g.fillStyle = "#14170f";
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "rgba(182,242,90,0.55)";
    g.lineWidth = 5;
    g.setLineDash([5, 9]);
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2 - 18, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    const { paths } = rosette(seed, 100, 3, 70);
    g.save();
    g.translate(S * 0.06, S * 0.06);
    g.scale(k * 0.88, k * 0.88);
    g.lineWidth = 0.32;
    paths.forEach((d, i) => {
      g.strokeStyle = `rgba(182,242,90,${i === 0 ? 0.95 : 0.7})`;
      g.stroke(new Path2D(d));
    });
    g.restore();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [seed]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/* ------------------------------------------------------------------ materials */

const FRESNEL_VERT = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const FRESNEL_FRAG = /* glsl */ `
  uniform vec3 uBody;
  uniform vec3 uRim;
  uniform float uPower;
  uniform float uLift;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float f = pow(1.0 - max(dot(normalize(vN), normalize(vV)), 0.0), uPower);
    vec3 c = mix(uBody, uRim, f) + uRim * uLift;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

function fresnel(body: string, rim: string, power = 2.4, lift = 0.06) {
  return new THREE.ShaderMaterial({
    uniforms: { uBody: { value: new THREE.Color(body) }, uRim: { value: new THREE.Color(rim) }, uPower: { value: power }, uLift: { value: lift } },
    vertexShader: FRESNEL_VERT,
    fragmentShader: FRESNEL_FRAG,
  });
}

/** A ring that only draws the first `uArc` radians, clockwise from twelve o'clock. */
const ARC_VERT = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const ARC_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uArc;
  uniform float uOpacity;
  varying vec2 vP;
  void main() {
    float a = atan(vP.x, vP.y);
    if (a < 0.0) a += 6.2831853;
    if (a > uArc) discard;
    gl_FragColor = vec4(uColor, uOpacity);
    #include <colorspace_fragment>
  }
`;

function arcMaterial(color: string, arc: number, opacity: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uArc: { value: arc }, uOpacity: { value: opacity } },
    vertexShader: ARC_VERT,
    fragmentShader: ARC_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/* ------------------------------------------------------------------ scene */

function Scene({
  seed,
  seats,
  decided,
  reduced,
  icons,
  labels,
}: {
  seed: string;
  seats: Seat[];
  decided: string;
  reduced: boolean;
  icons: RefObject<(HTMLDivElement | null)[]>;
  labels: RefObject<(HTMLDivElement | null)[]>;
}) {
  const ring = useRef<THREE.Group>(null);
  const orbs = useRef<(THREE.Object3D | null)[]>([]);
  const arcs = useRef<(THREE.ShaderMaterial | null)[]>([]);
  const time = useRef(0);
  const look = useMemo(() => new THREE.Vector3(0, -0.15, 0), []);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const size = useThree((s) => s.size);
  const register = useCallback((i: number, orb: THREE.Object3D | null, arc: THREE.ShaderMaterial | null) => {
    orbs.current[i] = orb;
    arcs.current[i] = arc;
  }, []);

  // Frame the ring for the stage's shape: wide stages are limited by height, phones by width.
  const base = useMemo(() => {
    const aspect = size.width / Math.max(1, size.height);
    const vf = (FOV * Math.PI) / 180;
    const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
    const d = Math.max((RING + ORB + 0.3) / Math.tan(hf / 2), 3.55 / Math.tan(vf / 2));
    return new THREE.Vector3(0, Math.sin(ELEV) * d, Math.cos(ELEV) * d);
  }, [size.width, size.height]);

  useFrame((state, delta) => {
    const dt = reduced ? 0 : Math.min(delta, 1 / 20);
    time.current += dt;
    const t = time.current;
    const cam = state.camera as THREE.PerspectiveCamera;

    // Gentle parallax toward the pointer, then the ring's slow sway and float.
    const px = reduced ? 0 : state.pointer.x * 0.55;
    const py = reduced ? 0 : state.pointer.y * 0.35;
    const k = reduced ? 1 : 1 - Math.exp(-dt * 3);
    cam.position.x += (base.x + px - cam.position.x) * k;
    cam.position.y += (base.y + py - cam.position.y) * k;
    cam.position.z += (base.z - cam.position.z) * k;
    cam.lookAt(look);

    const g = ring.current;
    if (g) {
      g.rotation.y = Math.sin(t * 0.16) * 0.13;
      g.rotation.z = -0.07 + Math.sin(t * 0.11) * 0.025;
      g.position.y = Math.sin(t * 0.5) * 0.05;
      g.updateMatrixWorld();
    }
    cam.updateMatrixWorld();

    // Confidence rings sweep in once, one seat after another.
    arcs.current.forEach((m, i) => {
      if (!m) return;
      const p = reduced ? 1 : Math.min(1, Math.max(0, (t - 0.35 - i * 0.11) / 1.1));
      const e = 1 - Math.pow(1 - p, 3);
      m.uniforms.uArc.value = seats[i].confidence * Math.PI * 2 * e;
    });

    // Project each orb to the stage and lay its glyph and label over it, clamped inside the edges.
    const W = state.size.width;
    const H = state.size.height;
    const tanHalf = Math.tan((cam.fov * Math.PI) / 360);
    orbs.current.forEach((o, i) => {
      const icon = icons.current?.[i];
      const label = labels.current?.[i];
      if (!o || !icon || !label) return;
      o.getWorldPosition(tmp);
      tmp.applyMatrix4(cam.matrixWorldInverse);
      const ppu = H / (2 * tanHalf * -tmp.z);
      tmp.applyMatrix4(cam.projectionMatrix);
      const x = ((tmp.x + 1) / 2) * W;
      const y = ((1 - tmp.y) / 2) * H;
      const r = ORB * ppu * o.scale.x;
      icon.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${((r * 1.15) / 20).toFixed(3)})`;
      const lw = label.offsetWidth;
      const lh = label.offsetHeight;
      const gap = ARC_OUT * ppu + 6;
      const pad = 8;
      const lx = Math.min(Math.max(x - lw / 2, pad), W - pad - lw);
      const ly = Math.min(Math.max(seats[i].above ? y - gap - lh : y + gap, 4), H - 4 - lh);
      label.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
      if (!label.dataset.on) {
        label.dataset.on = icon.dataset.on = "1";
      }
    });
  });

  return (
    <>
      <Core seed={seed} decided={decided} reduced={reduced} />
      <group ref={ring}>
        <OrbitPath />
        {seats.map((s) => (
          <Beam key={`b${s.role}`} seat={s} reduced={reduced} />
        ))}
        {seats.map((s, i) => (
          <Orb
            key={s.role}
            seat={s}
            index={i}
            reduced={reduced}
            register={register}
          />
        ))}
      </group>
      {!reduced && <Sparkles count={36} scale={[9, 3.2, 9]} size={1.6} speed={0.18} opacity={0.35} color="#c9cdd2" noise={0.6} />}
    </>
  );
}

/** The agent: its own die at the center, a wire lattice turning around it, a halo in the color of what it decided. */
function Core({ seed, decided, reduced }: { seed: string; decided: string; reduced: boolean }) {
  const seal = useSealTexture(seed);
  const disc = useRef<THREE.Mesh>(null);
  const lattice = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const glow = useRef<THREE.Sprite>(null);

  useFrame((state, delta) => {
    if (reduced) return;
    const dt = Math.min(delta, 1 / 20);
    const t = state.clock.elapsedTime;
    if (disc.current) disc.current.rotation.z -= dt * 0.05;
    if (lattice.current) {
      lattice.current.rotation.y += dt * 0.12;
      lattice.current.rotation.x += dt * 0.04;
    }
    const b = 0.5 + 0.5 * Math.sin(t * 1.2);
    if (halo.current) {
      (halo.current.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.35 * b;
      halo.current.scale.setScalar(1 + 0.025 * b);
    }
    if (glow.current) glow.current.scale.setScalar(3.4 + 0.3 * b);
  });

  return (
    <group>
      <sprite ref={glow} scale={3.8}>
        <spriteMaterial map={dotTexture()} color={LIME} opacity={0.035} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <sprite scale={2.6}>
        <spriteMaterial map={dotTexture()} color={decided} opacity={0.03} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <Billboard>
        <mesh ref={disc} renderOrder={2}>
          <circleGeometry args={[CORE, 96]} />
          <meshBasicMaterial map={seal} transparent toneMapped={false} />
        </mesh>
      </Billboard>
      <mesh ref={lattice} renderOrder={4}>
        <icosahedronGeometry args={[1.0, 1]} />
        <meshBasicMaterial color={LIME} wireframe transparent opacity={0.16} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={halo} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.22, 0.011, 8, 160]} />
        <meshBasicMaterial color={decided} transparent opacity={0.6} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

function OrbitPath() {
  const pts = useMemo(() => Array.from({ length: 161 }, (_, i) => new THREE.Vector3(RING * Math.cos((i / 160) * Math.PI * 2), 0, RING * Math.sin((i / 160) * Math.PI * 2))), []);
  return <Line points={pts} color="#4a515a" lineWidth={1} transparent opacity={0.55} dashed dashSize={0.06} gapSize={0.12} />;
}

function Orb({
  seat,
  index,
  reduced,
  register,
}: {
  seat: Seat;
  index: number;
  reduced: boolean;
  register: (i: number, orb: THREE.Object3D | null, arc: THREE.ShaderMaterial | null) => void;
}) {
  const holder = useRef<THREE.Group>(null);
  const group = useRef<THREE.Group>(null);
  const body = useMemo(() => fresnel(seat.bg, seat.fg, 3.4, seat.followed ? 0.035 : 0), [seat]);
  const track = useMemo(() => arcMaterial(seat.fg, Math.PI * 2, 0.14), [seat]);
  const arc = useMemo(() => arcMaterial(seat.fg, reduced ? seat.confidence * Math.PI * 2 : 0, 0.95), [seat, reduced]);
  const ringGeo = useMemo(() => new THREE.RingGeometry(ARC_IN, ARC_OUT, 96, 1), []);
  useEffect(() => {
    register(index, holder.current, arc);
    return () => register(index, null, null);
  }, [arc, register, index]);
  useEffect(() => () => body.dispose(), [body]);
  useEffect(() => () => track.dispose(), [track]);
  useEffect(() => () => arc.dispose(), [arc]);
  useEffect(() => () => ringGeo.dispose(), [ringGeo]);

  useFrame((state) => {
    if (reduced || !group.current) return;
    const t = state.clock.elapsedTime;
    const s = seat.followed ? 1 + 0.045 * Math.sin(t * 2.2 + index) : 1 + 0.015 * Math.sin(t * 1.3 + index);
    group.current.scale.setScalar(s);
  });

  return (
    <group ref={group} position={seat.pos}>
      <group ref={holder}>
        {seat.followed && (
          <sprite scale={1.9}>
            <spriteMaterial map={dotTexture()} color={seat.fg} opacity={0.5} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
          </sprite>
        )}
        <mesh material={body}>
          <sphereGeometry args={[ORB, 48, 48]} />
        </mesh>
        <Billboard>
          <mesh geometry={ringGeo} material={track} />
          <mesh geometry={ringGeo} material={arc} />
        </Billboard>
      </group>
    </group>
  );
}

/** A spoke from an advisor to the core: a lit beam with particles flowing inward when the Director followed it, a faint wire when not. */
function Beam({ seat, reduced }: { seat: Seat; reduced: boolean }) {
  const dir = seat.pos.clone().normalize();
  const from = seat.pos.clone().sub(dir.clone().multiplyScalar(ARC_OUT + 0.08));
  const to = dir.clone().multiplyScalar(1.05);
  if (!seat.followed) return <Line points={[from, to]} color="#5b626b" lineWidth={1} transparent opacity={0.45} dashed dashSize={0.05} gapSize={0.09} />;
  return (
    <group>
      <Line points={[from, to]} color={seat.fg} lineWidth={10} transparent opacity={0.2} depthWrite={false} />
      <Line points={[from, to]} color={seat.fg} lineWidth={2.2} transparent opacity={0.95} />
      {!reduced && <Flow from={from} to={to} color={seat.fg} />}
    </group>
  );
}

const FLOW = 14;

function Flow({ from, to, color }: { from: THREE.Vector3; to: THREE.Vector3; color: string }) {
  const pts = useRef<THREE.Points>(null);
  const buffers = useMemo(() => ({ pos: new Float32Array(FLOW * 3), col: new Float32Array(FLOW * 3) }), []);
  const tint = useMemo(() => new THREE.Color(color), [color]);
  const seedOffsets = useMemo(() => Array.from({ length: FLOW }, (_, i) => i / FLOW + ((i * 7919) % 13) / 320), []);

  useFrame((state) => {
    const t = state.clock.elapsedTime * 0.32;
    const geo = pts.current?.geometry;
    if (!geo) return;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = geo.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < FLOW; i++) {
      const f = (t + seedOffsets[i]) % 1;
      pos.setXYZ(i, from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f, from.z + (to.z - from.z) * f);
      // Fade in at the advisor, bright mid-way, gone as it reaches the core.
      const a = Math.sin(Math.PI * f) * 0.95;
      col.setXYZ(i, tint.r * a, tint.g * a, tint.b * a);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  });

  return (
    <points ref={pts}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[buffers.pos, 3]} />
        <bufferAttribute attach="attributes-color" args={[buffers.col, 3]} />
      </bufferGeometry>
      <pointsMaterial map={dotTexture()} size={0.2} sizeAttenuation vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}
