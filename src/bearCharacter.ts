import * as THREE from 'three';
import type { CatSkinConfig } from './catSkins';
import { TaperTube3D } from './keyboard3d';

/** Built-in id for the user's plush teddy. Geometry switches on this id. */
export const BEAR_ID = 'xiong-xiong';

export function isBearSkin(skin: { id?: string } | null | undefined): boolean {
  return skin?.id === BEAR_ID;
}

/**
 * Colours sampled against the real plush photos (grey-brown curly fur,
 * khaki velvet muzzle, pale belly, bright cropped hoodie).
 */
export const BEAR_COLORS = {
  fur: '#8a7468',
  furWarm: '#9a7052',
  earInner: '#5a4632',
  eyePatch: '#7a5438',
  muzzle: '#a07850',
  nose: '#14110f',
  belly: '#d2c8b4',
  hoodie: '#2f8fd8',
  hoodieShade: '#1e6eae',
  string: '#f6f3ec',
  pad: '#4a382c',
  eye: '#1a140f',
};

export const XIONG_XIONG_SKIN: CatSkinConfig = {
  id: BEAR_ID,
  name: '熊熊',
  emoji: '🧸',
  builtin: true,
  furColor: BEAR_COLORS.fur,
  furSecondaryColor: BEAR_COLORS.furWarm,
  outlineColor: '#5c4a3e',
  legLineColor: 'rgba(90, 70, 52, 0.45)',
  pattern: 'solid',
  earOuterColor: BEAR_COLORS.fur,
  earInnerColor: BEAR_COLORS.earInner,
  tailColor: BEAR_COLORS.fur,
  tailFluffy: false,
  tailStripes: false,
  eyeColorTop: BEAR_COLORS.eye,
  eyeColorBottom: '#2a2118',
  pupilColor: '#0c0908',
  eyeCatchlight: true,
  eyeRimColor: '#3a2c22',
  squintColor: '#1a140f',
  noseColor: BEAR_COLORS.nose,
  mouthColor: '#3a2a22',
  blushColor: '#f0b0a4',
  whiskerColor: 'rgba(0,0,0,0)',
  armColor: BEAR_COLORS.fur,
  pawColor: BEAR_COLORS.fur,
  pawOutlineColor: '#5a4636',
  accentColor: BEAR_COLORS.hoodie,
  accentSideColor: '#1d6eae',
  faceShape: 'round',
  headWidth: 1.22,
  jawSquareness: 0.06,
  earShape: 'round',
  earScale: 1.45,
  earSpacing: 1.08,
  earTilt: -0.08,
  eyeScale: 0.72,
  eyeAspect: 1.02,
  eyeSpacing: 1.06,
  eyeOffsetY: -0.32,
  pupilShape: 'round',
  pupilScale: 1.55,
  noseShape: 'none',
  mouthShape: 'none',
  whiskerLength: 0,
  eyebrowStyle: 'none',
  blushAlways: false,
  blushScale: 0.62,
  bodyChubbiness: 1.22,
  spots: [],
};

const Z_SCALE = 0.82;

const BODY_DEFORM = `
  const float HEAD_CY = 1.56;
  const float BODY_H = 1.98;
  const float W_HEAD = 0.8226517;
  const float S_HEAD = 0.8588995;
  struct BodyDef {
    vec3 pos;
    vec3 nrm;
  };
  BodyDef deformBody(vec3 position, vec3 normalIn) {
    BodyDef result;
    float x0 = position.x;
    float y0 = position.y;
    float z0 = position.z;
    float headW = smoothstep(1.14, 1.44, y0);
    float sSpine = smoothstep(0.14, 1.75, y0);
    float wTorso = pow(max(0.0, sSpine), 1.45);
    float w = mix(wTorso, W_HEAD, headW);
    float sw = smoothstep(0.18, BODY_H, y0);
    float headSinkY = HEAD_CY * (1.0 - uBend.z * S_HEAD);
    float swell = 1.0 + uBend.w * smoothstep(1.30, 0.65, y0) * smoothstep(0.0, 0.25, y0);
    vec3 pDef = vec3(x0 * swell, y0, z0 * swell);
    result.nrm = normalIn;
    if (headW > 0.001) {
      float ax = uHeadRot.x * headW;
      float ay = uHeadRot.y * headW;
      float az = uHeadRot.z * headW;
      float cx = cos(ax), sx = sin(ax);
      float cy = cos(ay), sy = sin(ay);
      float cz = cos(az), sz = sin(az);
      mat3 rot = mat3(
        cy * cz + sy * sx * sz,   cx * sz,   -sy * cz + cy * sx * sz,
        -cy * sz + sy * sx * cz,  cx * cz,    sy * sz + cy * sx * cz,
        sy * cx,                 -sx,         cy * cx
      );
      vec3 rel = vec3(pDef.x, pDef.y - HEAD_CY, pDef.z);
      rel = rot * rel;
      pDef = vec3(rel.x, rel.y + HEAD_CY, rel.z);
      result.nrm = rot * normalIn;
    }
    float torsoY = pDef.y * (1.0 - uBend.z * sw);
    float headRigidY = pDef.y - HEAD_CY + headSinkY;
    result.pos = vec3(pDef.x + uBend.x * w, mix(torsoY, headRigidY, headW), pDef.z + uBend.y * w);
    return result;
  }
`;

function squashZ(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * Z_SCALE);
  geo.computeVertexNormals();
  return geo;
}

function plushFragment(withMap: boolean): string {
  return `
    uniform vec3 uColor;
    uniform float uCurl;
    ${withMap ? 'uniform sampler2D uMap;' : ''}
    varying vec3 vN;
    varying vec3 vPos;
    ${withMap ? 'varying vec2 vUv;' : ''}
    void main() {
      vec3 n = normalize(vN);
      float key = dot(n, vec3(-0.2785, 0.7361, 0.6167));
      float wrap = clamp(key * 0.5 + 0.5, 0.0, 1.0);
      vec3 col = uColor * mix(0.68, 1.10, wrap);
      vec2 tuftUv = vPos.xy * 18.0;
      vec2 tuftI = floor(tuftUv);
      vec2 tuftF = fract(tuftUv);
      tuftF = tuftF * tuftF * (3.0 - 2.0 * tuftF);
      float t00 = fract(sin(dot(tuftI, vec2(127.1, 311.7))) * 43758.5453);
      float t10 = fract(sin(dot(tuftI + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
      float t01 = fract(sin(dot(tuftI + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
      float t11 = fract(sin(dot(tuftI + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
      float tuft = mix(mix(t00, t10, tuftF.x), mix(t01, t11, tuftF.x), tuftF.y);
      col *= mix(1.0, 0.94 + 0.10 * tuft, uCurl);
      float alpha = 1.0;
      ${
        withMap
          ? `
      vec4 tex = texture2D(uMap, vUv);
      col = mix(col, tex.rgb, tex.a);
      alpha = max(tex.a, 0.0);
      if (alpha < 0.04) discard;
      `
          : ''
      }
      gl_FragColor = vec4(col, alpha);
      #include <colorspace_fragment>
    }
  `;
}

function createDeformMaterial(
  color: string,
  curl: number,
  bend: THREE.IUniform,
  headRot: THREE.IUniform,
  map?: THREE.Texture,
): THREE.ShaderMaterial {
  const withMap = Boolean(map);
  return new THREE.ShaderMaterial({
    uniforms: {
      uBend: bend,
      uHeadRot: headRot,
      uColor: { value: new THREE.Color(color) },
      uCurl: { value: curl },
      ...(map ? { uMap: { value: map } } : {}),
    },
    side: THREE.DoubleSide,
    transparent: withMap,
    depthWrite: !withMap,
    vertexShader: `
      uniform vec4 uBend;
      uniform vec3 uHeadRot;
      varying vec3 vN;
      varying vec3 vPos;
      ${withMap ? 'varying vec2 vUv;' : ''}
      ${BODY_DEFORM}
      void main() {
        BodyDef def = deformBody(position, normal);
        vN = normalize(normalMatrix * def.nrm);
        vPos = position;
        ${withMap ? 'vUv = uv;' : ''}
        gl_Position = projectionMatrix * modelViewMatrix * vec4(def.pos, 1.0);
      }
    `,
    fragmentShader: plushFragment(withMap),
  });
}

function createHeadMaterial(color: string, curl: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uCurl: { value: curl },
    },
    vertexShader: `
      varying vec3 vN;
      varying vec3 vPos;
      void main() {
        vN = normalize(normalMatrix * normal);
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: plushFragment(false),
  });
}

function makeLoveTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 140;
  const g = canvas.getContext('2d');
  if (!g) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  g.clearRect(0, 0, canvas.width, canvas.height);
  canvas.width = 640;
  canvas.height = 240;
  g.font = '800 176px "Segoe UI", "Comic Sans MS", sans-serif';
  g.textBaseline = 'middle';
  const letters: Array<[string, string]> = [
    ['l', '#e23d4a'],
    ['o', '#f0a020'],
    ['v', '#3cba4a'],
    ['e', '#2a78d0'],
  ];
  const gap = 6;
  const wordW = letters.reduce((w, [ch]) => w + g.measureText(ch).width, 0) + gap * (letters.length - 1);
  let x = (canvas.width - wordW) * 0.5;
  for (const [ch, col] of letters) {
    g.fillStyle = col;
    g.fillText(ch, x, 128);
    x += g.measureText(ch).width + gap;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function addPadCluster(parent: THREE.Mesh, mat: THREE.Material, front: boolean): void {
  const main = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mat);
  main.name = 'bear-pad';
  // Front-facing oval so the elevated camera sees the velvet sole.
  main.position.set(0, front ? 0.08 : -0.02, 0.62);
  main.scale.set(front ? 0.46 : 0.55, front ? 0.22 : 0.26, 0.20);
  parent.add(main);
  const toes: Array<[number, number, number, number]> = front
    ? [
        [-0.34, 0.28, 0.72, 0.15],
        [0, 0.36, 0.74, 0.16],
        [0.34, 0.28, 0.72, 0.15],
      ]
    : [
        [-0.36, 0.22, 0.78, 0.16],
        [-0.12, 0.32, 0.82, 0.15],
        [0.14, 0.32, 0.82, 0.15],
        [0.36, 0.20, 0.76, 0.15],
      ];
  for (const [x, y, z, s] of toes) {
    const toe = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mat);
    toe.name = 'bear-pad';
    toe.position.set(x, y, z);
    toe.scale.setScalar(s);
    parent.add(toe);
  }
}

/**
 * Extra teddy meshes: protruding muzzle, button-eye patches, cropped hoodie,
 * hood, drawstrings, belly patch, and velvet paw pads.
 * Parent transforms stay on the existing cat rig so typing, sleep, and pats
 * keep driving the same springs.
 */
export class BearCostume3D {
  private readonly rootParts: THREE.Object3D[] = [];
  private readonly headParts: THREE.Object3D[] = [];
  private readonly muzzle: THREE.Mesh;
  private readonly nose: THREE.Mesh;
  private readonly smile: THREE.Mesh;
  private readonly patches: THREE.Mesh[] = [];
  private readonly crown: THREE.Group;
  private readonly crownBand: THREE.MeshBasicMaterial;
  private readonly crownPoint: THREE.MeshBasicMaterial;
  private readonly crownJewel: THREE.MeshBasicMaterial;
  private crownOn = false;
  private readonly stringPivot: THREE.Group;
  private readonly sleeveTubes: TaperTube3D[] = [];
  private readonly sleeveCuffs: THREE.Mesh[] = [];
  private readonly sleeveA = new THREE.Vector3();
  private readonly sleeveB = new THREE.Vector3();
  private readonly sleeveDir = new THREE.Vector3();
  private readonly sleeveAxis = new THREE.Vector3(0, 0, 1);
  private active = false;

  constructor(
    catRoot: THREE.Object3D,
    headMount: THREE.Object3D,
    bend: THREE.IUniform,
    headRot: THREE.IUniform,
    frontPaws: THREE.Mesh[],
    hindPaws: THREE.Mesh[],
  ) {
    const cloth = (color: string, curl = 0.12) => createDeformMaterial(color, curl, bend, headRot);
    const hoodieMat = cloth(BEAR_COLORS.hoodie, 0.08);
    const hoodMat = createHeadMaterial(BEAR_COLORS.hoodie, 0.05);
    const muzzleMat = createHeadMaterial(BEAR_COLORS.muzzle, 0.22);
    const noseMat = createHeadMaterial(BEAR_COLORS.nose, 0);
    const patchMat = createHeadMaterial(BEAR_COLORS.eyePatch, 0.12);
    const bellyMat = cloth(BEAR_COLORS.belly, 0.35);
    const stringMat = cloth(BEAR_COLORS.string, 0);
    const padMat = createHeadMaterial(BEAR_COLORS.pad, 0.05);

    const hoodieGeo = squashZ(
      new THREE.LatheGeometry(
        [
          // Cropped tee. The shoulder band is wide enough to meet the armhole caps.
          new THREE.Vector2(0.90, 0.64),
          new THREE.Vector2(0.94, 0.76),
          new THREE.Vector2(0.98, 0.90),
          new THREE.Vector2(0.88, 1.04),
          new THREE.Vector2(0.76, 1.16),
        ],
        40,
      ),
    );
    const hoodie = new THREE.Mesh(hoodieGeo, hoodieMat);
    hoodie.frustumCulled = false;
    hoodie.renderOrder = 2;
    catRoot.add(hoodie);
    this.rootParts.push(hoodie);

    // Armhole caps share the hoodie material and sit on the shoulder so the sleeve
    // tube can start inside them and read as one garment.
    for (const s of [-1, 1] as const) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), hoodieMat);
      cap.scale.set(0.42, 0.34, 0.36);
      cap.position.set(s * 0.82, 0.90, 0.28);
      cap.frustumCulled = false;
      cap.renderOrder = 3;
      catRoot.add(cap);
      this.rootParts.push(cap);
    }

    const sleeveParent = catRoot.parent ?? catRoot;
    const sleeveCloth = createHeadMaterial(BEAR_COLORS.hoodie, 0.04);
    const cuffCloth = createHeadMaterial(BEAR_COLORS.hoodieShade, 0);
    for (const _s of [-1, 1] as const) {
      const tube = new TaperTube3D(12, 16, sleeveCloth, 4);
      sleeveParent.add(tube.mesh);
      this.sleeveTubes.push(tube);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.026, 8, 18), cuffCloth);
      cuff.frustumCulled = false;
      cuff.renderOrder = 5;
      sleeveParent.add(cuff);
      this.sleeveCuffs.push(cuff);
    }

    const belly = new THREE.SphereGeometry(1, 24, 16);
    // Final body space: Z is already the squashed depth used by the cat lathe.
    belly.scale(0.44, 0.28, 0.13);
    belly.translate(0, 0.34, 0.80);
    belly.computeVertexNormals();
    const bellyMesh = new THREE.Mesh(belly, bellyMat);
    bellyMesh.frustumCulled = false;
    bellyMesh.renderOrder = 2;
    catRoot.add(bellyMesh);
    this.rootParts.push(bellyMesh);

    const love = new THREE.PlaneGeometry(1.02, 0.40);
    love.translate(0, 0.86, 0.84);
    const loveMesh = new THREE.Mesh(
      love,
      createDeformMaterial(BEAR_COLORS.hoodie, 0, bend, headRot, makeLoveTexture()),
    );
    loveMesh.frustumCulled = false;
    loveMesh.renderOrder = 5;
    catRoot.add(loveMesh);
    this.rootParts.push(loveMesh);

    // Hood is a thick arc around the back of the skull, open at the face.
    // Inner radius sits inside the head; the outer rim is what the camera sees.
    const hoodSpan = Math.PI * 1.15;
    const hoodGeo = new THREE.TorusGeometry(0.52, 0.08, 12, 24, hoodSpan);
    hoodGeo.rotateZ(Math.PI / 2 - hoodSpan / 2);
    const hood = new THREE.Mesh(hoodGeo, hoodMat);
    // Behind the skull only, so it does not join the ears into a heart-shaped crown.
    hood.scale.set(1.05, 0.42, 0.32);
    hood.position.set(0, 0.08, -0.78);
    hood.renderOrder = 1;
    headMount.add(hood);
    this.headParts.push(hood);

    this.muzzle = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), muzzleMat);
    this.muzzle.scale.set(0.38, 0.30, 0.30);
    this.muzzle.renderOrder = 6;
    headMount.add(this.muzzle);
    this.headParts.push(this.muzzle);

    this.nose = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), noseMat);
    this.nose.scale.set(0.15, 0.12, 0.11);
    this.nose.renderOrder = 7;
    headMount.add(this.nose);
    this.headParts.push(this.nose);

    // Printed on the muzzle ellipsoid (unit sphere, then the muzzle scale).
    // Center sits under the nose; the ends curl up. Lifted just outside the surface.
    const smilePts: THREE.Vector3[] = [];
    const smileSteps = 14;
    for (let i = 0; i <= smileSteps; i++) {
      const u = (i / smileSteps) * 2 - 1;
      const x = u * 0.32;
      const y = -0.16 + 0.10 * u * u;
      const z = Math.sqrt(Math.max(0.25, 1 - x * x - y * y));
      const lift = 1.09;
      smilePts.push(new THREE.Vector3(x * lift, y * lift, z * lift));
    }
    this.smile = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(smilePts), 24, 0.055, 6, false),
      new THREE.MeshBasicMaterial({
        color: '#3f291c',
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.smile.renderOrder = 8;
    this.muzzle.add(this.smile);
    this.headParts.push(this.smile);

    const shine = new THREE.Mesh(
      new THREE.SphereGeometry(1, 8, 6),
      new THREE.MeshBasicMaterial({ color: '#f4f0ea' }),
    );
    shine.scale.set(0.028, 0.016, 0.012);
    shine.renderOrder = 8;
    this.nose.add(shine);
    shine.position.set(-0.28, 0.35, 0.72);

    for (const _s of [-1, 1]) {
      const patch = new THREE.Mesh(new THREE.CircleGeometry(1, 24), patchMat);
      patch.renderOrder = 8;
      headMount.add(patch);
      this.patches.push(patch);
      this.headParts.push(patch);
    }

    // Small crown between the ears. The bell collar never drew, so this replaces it.
    // Hidden until the collar-color control picks a tint.
    this.crown = new THREE.Group();
    this.crown.name = 'bear-crown';
    this.crown.visible = false;
    // Above the skull, in the gap between the round ears, under the headset band.
    this.crown.position.set(0, 0.76, 0.10);
    const crownOffset = { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    this.crownPoint = new THREE.MeshBasicMaterial({ color: '#f3c14e', ...crownOffset });
    this.crownBand = new THREE.MeshBasicMaterial({ color: '#c8922a', ...crownOffset });
    this.crownJewel = new THREE.MeshBasicMaterial({ color: '#fff4c8' });
    const circlet = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 8, 18), this.crownBand);
    circlet.rotation.x = Math.PI / 2;
    this.crown.add(circlet);
    const tips: Array<[number, number, number]> = [
      [0, 0.125, 0.05],
      [-0.078, 0.088, 0.042],
      [0.078, 0.088, 0.042],
      [-0.132, 0.055, 0.034],
      [0.132, 0.055, 0.034],
    ];
    for (const [x, h, r] of tips) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), this.crownPoint);
      cone.position.set(x, h * 0.42, 0.012);
      this.crown.add(cone);
      const gem = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), this.crownJewel);
      gem.position.set(x, h * 0.86, 0.02);
      this.crown.add(gem);
    }
    headMount.add(this.crown);
    this.headParts.push(this.crown);

    this.stringPivot = new THREE.Group();
    catRoot.add(this.stringPivot);
    this.rootParts.push(this.stringPivot);
    const eyeletMat = cloth('#186398', 0);
    for (const s of [-1, 1] as const) {
      // Leave the hood collar just in front of the cloth and end above the print.
      // The old curve started inside the hoodie (z 0.58), so only the white tips showed.
      const start = new THREE.Vector3(s * 0.055, 1.15, 0.74);
      const end = new THREE.Vector3(s * 0.064, 1.02, 0.92);
      const curve = new THREE.CatmullRomCurve3([
        start,
        new THREE.Vector3(s * 0.059, 1.085, 0.83),
        end,
      ]);
      const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.014, 6, false), stringMat);
      rope.renderOrder = 4;
      this.stringPivot.add(rope);
      const eyelet = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), eyeletMat);
      eyelet.renderOrder = 4;
      eyelet.position.copy(start);
      this.stringPivot.add(eyelet);
      const aglet = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), stringMat);
      aglet.renderOrder = 5;
      aglet.position.copy(end);
      this.stringPivot.add(aglet);
    }

    for (const paw of frontPaws) addPadCluster(paw, padMat, true);
    for (const paw of hindPaws) addPadCluster(paw, padMat, false);

    this.setActive(false);
  }

  setActive(on: boolean): void {
    this.active = on;
    for (const obj of this.rootParts) obj.visible = on;
    for (const obj of this.headParts) obj.visible = on;
    for (const tube of this.sleeveTubes) tube.mesh.visible = on;
    for (const cuff of this.sleeveCuffs) cuff.visible = on;
    this.crown.visible = on && this.crownOn;
  }

  /**
   * Collar color tints the crown that stands in for the bell.
   * `null` is the panel's none/off and hides it. Live, no restart.
   */
  setCrownTint(hex: string | null): void {
    this.crownOn = hex !== null;
    this.crown.visible = this.active && this.crownOn;
    if (!hex) return;
    const tint = new THREE.Color(hex);
    this.crownBand.color.set('#c8922a').lerp(tint, 0.78);
    this.crownPoint.color.set('#f3c14e').lerp(tint, 0.62);
    this.crownJewel.color.set('#fffdf4').lerp(tint, 0.58);
  }

  /** Just in front of the black nostrils, in headMount space. */
  nostrilLocal(side: -1 | 0 | 1, out: THREE.Vector3): THREE.Vector3 {
    const sc = this.nose.scale;
    return out.set(
      this.nose.position.x + side * sc.x * 0.12,
      this.nose.position.y + sc.y * 0.82,
      this.nose.position.z + sc.z + 0.04,
    );
  }

  /**
   * Wrap a short sleeve around the upper arm. Points are the same bezier the limb uses.
   */
  placeSleeve(
    index: number,
    shoulder: THREE.Vector3,
    c1: THREE.Vector3,
    c2: THREE.Vector3,
    hand: THREE.Vector3,
  ): void {
    const tube = this.sleeveTubes[index];
    const cuff = this.sleeveCuffs[index];
    if (!tube || !cuff) return;
    tube.mesh.visible = this.active;
    cuff.visible = this.active;
    if (!this.active) return;
    // Upper arm only: from the shoulder out to a short cuff.
    const start = 0;
    const span = 0.38;
    tube.update(
      (u, out) => this.sampleArm(start + u * span, shoulder, c1, c2, hand, out),
      (u) => 0.32 - u * 0.08,
    );
    this.sampleArm(start + span, shoulder, c1, c2, hand, this.sleeveA);
    this.sampleArm(start + span - 0.05, shoulder, c1, c2, hand, this.sleeveB);
    this.sleeveDir.subVectors(this.sleeveA, this.sleeveB);
    if (this.sleeveDir.lengthSq() < 1e-8) return;
    this.sleeveDir.normalize();
    cuff.position.copy(this.sleeveA);
    cuff.quaternion.setFromUnitVectors(this.sleeveAxis, this.sleeveDir);
  }

  private sampleArm(
    u: number,
    shoulder: THREE.Vector3,
    c1: THREE.Vector3,
    c2: THREE.Vector3,
    hand: THREE.Vector3,
    out: THREE.Vector3,
  ): void {
    const m = 1 - u;
    const m2 = m * m;
    const u2 = u * u;
    out.set(
      m2 * m * shoulder.x + 3 * m2 * u * c1.x + 3 * m * u2 * c2.x + u2 * u * hand.x,
      m2 * m * shoulder.y + 3 * m2 * u * c1.y + 3 * m * u2 * c2.y + u2 * u * hand.y,
      m2 * m * shoulder.z + 3 * m2 * u * c1.z + 3 * m * u2 * c2.z + u2 * u * hand.z,
    );
  }

  /** Seat the muzzle, nose, and eye patches on the current head surface. */
  layoutFace(
    surfaceZ: (x: number, y: number) => number,
    eyeX: number,
    eyeY: number,
  ): void {
    const my = eyeY - 0.32;
    const faceZ = surfaceZ(0, my);
    this.muzzle.position.set(0, my, faceZ + 0.10);
    this.nose.position.set(0, my + 0.08, faceZ + 0.38);
    this.patches.forEach((patch, i) => {
      const s = i === 0 ? -1 : 1;
      const x = s * eyeX;
      const y = eyeY + 0.01;
      patch.position.set(x, y, surfaceZ(x, y) + 0.016);
      patch.scale.set(0.21, 0.21, 1);
    });
  }

  update(t: number): void {
    if (!this.active) return;
    this.stringPivot.rotation.z = Math.sin(t * 1.6) * 0.035;
    this.stringPivot.rotation.x = Math.sin(t * 1.1) * 0.02;
  }
}

export function paintBearEyePatches(
  ctx: CanvasRenderingContext2D,
  eyeSpacing: number,
  eyeOffsetY: number,
): void {
  const eyeY = -1 + eyeOffsetY * 11;
  // Warm brown, clearly browner than the grey-brown face fur. 2D only.
  ctx.fillStyle = '#8f6242';
  for (const s of [-1, 1] as const) {
    ctx.beginPath();
    ctx.ellipse(s * 23 * eyeSpacing, eyeY + 1, 21, 17.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function paintBearMuzzle(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.fillStyle = BEAR_COLORS.muzzle;
  ctx.beginPath();
  ctx.ellipse(0, 28, 30, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BEAR_COLORS.nose;
  ctx.beginPath();
  ctx.ellipse(0, 20, 10, 7.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.42)';
  ctx.beginPath();
  ctx.ellipse(-2.6, 17.4, 2.3, 1.2, -0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#3f291c';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 27, 9.2, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();
  ctx.restore();
}

/** Shoulder joint, matching the hoodie silhouette. Offset from the head center. */
export const BEAR_SHOULDER_X = 40;
export const BEAR_SHOULDER_Y = 48;
/** How far the blue sleeve reaches from the shoulder before the fur starts. */
export const BEAR_SLEEVE_REACH = 26;
export const BEAR_SLEEVE_RADIUS = 22;

/**
 * Sleeve axis. Mostly follows the paw, with a little outward puff so a hanging
 * arm still leaves a round shoulder instead of a vertical tab.
 */
export function bearSleeveAim(
  jointX: number,
  jointY: number,
  pawX: number,
  pawY: number,
  sign: -1 | 1,
): { ux: number; uy: number; bx: number; by: number; ax: number; ay: number } {
  let dx = pawX - jointX;
  let dy = pawY - jointY;
  if (dy < 8) dy = 8;
  const len = Math.hypot(dx, dy) || 1;
  let ux = (dx / len) * 0.78 + sign * 0.42;
  let uy = (dy / len) * 0.78 + 0.18;
  const n = Math.hypot(ux, uy) || 1;
  ux /= n;
  uy /= n;
  return {
    ux,
    uy,
    ax: jointX - ux * 16,
    ay: jointY - uy * 10,
    bx: jointX + ux * BEAR_SLEEVE_REACH,
    by: jointY + uy * BEAR_SLEEVE_REACH,
  };
}

/** Where the short sleeve ends. Fur starts here so it cannot cover the shoulder. */
export function bearSleeveCuff(
  jointX: number,
  jointY: number,
  pawX: number,
  pawY: number,
  sign: -1 | 1,
): { x: number; y: number } {
  const aim = bearSleeveAim(jointX, jointY, pawX, pawY, sign);
  return { x: aim.bx, y: aim.by };
}

/** Fur from the cuff to the paw. The blue sleeve is part of the hoodie silhouette. */
export function paintBearLimb(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  fur: string,
  _withSleeve: boolean,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const ang = Math.atan2(dy, dx);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  ctx.strokeStyle = fur;
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.lineCap = 'round';
  ctx.fillStyle = fur;
  ctx.beginPath();
  ctx.ellipse(x1, y1, 16, 13, ang, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5c4a3e';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  paintBearPawPads(ctx, x1, y1, 14, 10);
  ctx.restore();
}

/** Short sleeve that overlaps the hoodie body and ends in a cuff on the upper arm. */
export function paintBearSleeve(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const reach = 26;
  const sx = x0 - ux * 12;
  const sy = y0 - uy * 4;
  const ex = x0 + ux * reach;
  const ey = y0 + uy * reach;
  ctx.save();
  ctx.fillStyle = BEAR_COLORS.hoodie;
  ctx.beginPath();
  ctx.moveTo(sx + nx * 24, sy + ny * 24);
  ctx.quadraticCurveTo(
    x0 + ux * reach * 0.45 + nx * 20,
    y0 + uy * reach * 0.45 + ny * 20,
    ex + nx * 14,
    ey + ny * 14,
  );
  ctx.quadraticCurveTo(ex + ux * 5, ey + uy * 5, ex - nx * 14, ey - ny * 14);
  ctx.quadraticCurveTo(
    x0 + ux * reach * 0.45 - nx * 20,
    y0 + uy * reach * 0.45 - ny * 20,
    sx - nx * 24,
    sy - ny * 24,
  );
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = BEAR_COLORS.hoodieShade;
  ctx.beginPath();
  ctx.ellipse(ex, ey, 15, 8, Math.atan2(dy, dx) + Math.PI / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Hood collar behind the head. The head is painted later and covers the middle. */
function paintBearHood(ctx: CanvasRenderingContext2D, hcx: number, hcy: number): void {
  ctx.save();
  ctx.fillStyle = '#257fbf';
  ctx.beginPath();
  ctx.ellipse(hcx, hcy + 14, 80, 34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#186398';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.strokeStyle = '#4aa6e2';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(hcx, hcy + 20, 64, 24, 0, Math.PI * 0.12, Math.PI * 0.88);
  ctx.stroke();
  ctx.restore();
}

export function paintBearHoodie(
  ctx: CanvasRenderingContext2D,
  hcx: number,
  hcy: number,
  chestY: number,
  _bellyY: number,
  leftPaw?: { x: number; y: number },
  rightPaw?: { x: number; y: number },
): void {
  const top = hcy + 28;
  const bot = Math.max(top + 48, chestY + 18);
  const midY = (top + bot) * 0.5;
  const hang = (sign: -1 | 1) => ({ x: hcx + sign * 70, y: bot + 10 });
  paintBearHood(ctx, hcx, hcy);
  const garment = paintBearGarment(ctx, hcx, top, bot, leftPaw ?? hang(-1), rightPaw ?? hang(1));

  ctx.save();
  ctx.clip(garment.path);
  const hemY = garment.cy + garment.ry - 7;
  ctx.fillStyle = BEAR_COLORS.hoodieShade;
  ctx.fillRect(hcx - 90, hemY, 180, 3.2);
  ctx.fillStyle = '#3d9adf';
  ctx.fillRect(hcx - 90, hemY + 3.2, 180, 1.3);
  ctx.strokeStyle = '#186398';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(hcx - 18, hemY - 11);
  ctx.quadraticCurveTo(hcx - 20, hemY - 2, hcx - 8, hemY);
  ctx.quadraticCurveTo(hcx, hemY + 5, hcx + 8, hemY);
  ctx.quadraticCurveTo(hcx + 20, hemY - 2, hcx + 18, hemY - 11);
  ctx.stroke();
  for (const sleeve of [garment.left, garment.right]) {
    ctx.save();
    ctx.translate(sleeve.bx, sleeve.by);
    ctx.rotate(Math.atan2(sleeve.uy, sleeve.ux));
    ctx.fillStyle = BEAR_COLORS.hoodieShade;
    ctx.fillRect(-13, -16, 9, 32);
    ctx.fillStyle = '#3d9adf';
    ctx.fillRect(-8, -16, 1.4, 32);
    ctx.fillRect(-4, -16, 1.4, 32);
    ctx.restore();
  }
  ctx.restore();

  const neck = top + 20;
  const cordDrop = 18;
  ctx.strokeStyle = BEAR_COLORS.string;
  ctx.fillStyle = BEAR_COLORS.string;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const s of [-1, 1] as const) {
    ctx.moveTo(hcx + s * 5.2, neck);
    ctx.lineTo(hcx + s * 5.8, neck + cordDrop);
  }
  ctx.stroke();
  ctx.fillStyle = '#186398';
  for (const s of [-1, 1] as const) {
    ctx.beginPath();
    ctx.arc(hcx + s * 5.2, neck + 2, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = BEAR_COLORS.string;
  ctx.beginPath();
  for (const s of [-1, 1] as const) {
    ctx.arc(hcx + s * 5.8, neck + cordDrop, 2.4, 0, Math.PI * 2);
  }
  ctx.fill();

  ctx.font = '800 44px "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const letters: Array<[string, string]> = [
    ['l', '#e23d4a'],
    ['o', '#f0a020'],
    ['v', '#3cba4a'],
    ['e', '#2a78d0'],
  ];
  const gap = 1;
  const wordW = letters.reduce((w, [ch]) => w + ctx.measureText(ch).width, 0) + gap * (letters.length - 1);
  let x = hcx - wordW * 0.5;
  for (const [ch, col] of letters) {
    ctx.fillStyle = col;
    ctx.fillText(ch, x, midY + 16);
    x += ctx.measureText(ch).width + gap;
  }
}

function sdEllipse(px: number, py: number, cx: number, cy: number, rx: number, ry: number): number {
  const x = (px - cx) / rx;
  const y = (py - cy) / ry;
  return (Math.sqrt(x * x + y * y) - 1) * Math.min(rx, ry);
}

function sdCapsule(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const den = abx * abx + aby * aby || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / den));
  const dx = px - (ax + abx * t);
  const dy = py - (ay + aby * t);
  return Math.sqrt(dx * dx + dy * dy) - radius;
}

/** Soft union, so the sleeve melts into the shoulder instead of crossing it. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

// Reuse the last silhouette for subpixel changes. The absolute chest position
// is applied separately so breathing and head movement do not invalidate it.
interface GarmentOutline {
  shape: Path2D;
  height: number;
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
}
const garmentOutlines = new WeakMap<CanvasRenderingContext2D, GarmentOutline>();

/**
 * Hoodie body and both sleeves as one filled silhouette.
 * A smooth union keeps the shoulder round and the armpit filled while the sleeve follows the arm.
 */
export function paintBearGarment(
  ctx: CanvasRenderingContext2D,
  hcx: number,
  top: number,
  bot: number,
  leftPaw: { x: number; y: number },
  rightPaw: { x: number; y: number },
): {
  path: Path2D;
  left: ReturnType<typeof bearSleeveAim>;
  right: ReturnType<typeof bearSleeveAim>;
  cy: number;
  ry: number;
} {
  const cy = (top + bot) * 0.5 + 2;
  const rx = 64;
  const ry = Math.max(28, (bot - top) * 0.52);
  const sleeve = (sign: -1 | 1, paw: { x: number; y: number }) => {
    const jx = hcx + sign * BEAR_SHOULDER_X;
    const jy = top + (BEAR_SHOULDER_Y - 28);
    return bearSleeveAim(jx, jy, paw.x, paw.y, sign);
  };
  const L = sleeve(-1, leftPaw);
  const R = sleeve(1, rightPaw);
  const height = bot - top;
  let cached = garmentOutlines.get(ctx);
  if (!cached || Math.abs(height - cached.height) > 0.25
    || Math.abs(L.ux - cached.leftX) > 0.008 || Math.abs(L.uy - cached.leftY) > 0.008
    || Math.abs(R.ux - cached.rightX) > 0.008 || Math.abs(R.uy - cached.rightY) > 0.008) {
    const field = (x: number, y: number) =>
      smin(
        smin(sdEllipse(x, y, hcx, cy, rx, ry), sdCapsule(x, y, L.ax, L.ay, L.bx, L.by, BEAR_SLEEVE_RADIUS), 30),
        sdCapsule(x, y, R.ax, R.ay, R.bx, R.by, BEAR_SLEEVE_RADIUS),
        30,
      );

    const steps = 96;
    const shape = new Path2D();
    for (let i = 0; i < steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      let lo = 0;
      let hi = 130;
      for (let k = 0; k < 11; k++) {
        const mid = (lo + hi) * 0.5;
        if (field(hcx + dx * mid, cy + dy * mid) < 0) lo = mid;
        else hi = mid;
      }
      const x = dx * lo;
      const y = dy * lo;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    cached = { shape, height, leftX: L.ux, leftY: L.uy, rightX: R.ux, rightY: R.uy };
    garmentOutlines.set(ctx, cached);
  }
  const path = new Path2D();
  path.addPath(cached.shape, new DOMMatrix().translate(hcx, cy));
  ctx.fillStyle = BEAR_COLORS.hoodie;
  ctx.fill(path);
  return { path, left: L, right: R, cy, ry };
}

export function paintBearPawPads(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  pawRx: number,
  pawRy: number,
): void {
  ctx.save();
  ctx.fillStyle = BEAR_COLORS.pad;
  ctx.beginPath();
  ctx.ellipse(px, py + pawRy * 0.12, pawRx * 0.42, pawRy * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const dx of [-0.40, 0, 0.40]) {
    ctx.beginPath();
    ctx.ellipse(px + dx * pawRx, py - pawRy * 0.38, pawRx * 0.16, pawRy * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
