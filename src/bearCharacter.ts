import * as THREE from 'three';
import type { CatSkinConfig } from './catSkins';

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
  fur: '#8a7666',
  furWarm: '#9b8774',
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

function plushFragment(withMap: boolean, folds: boolean): string {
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
      float wrap = clamp(key * 0.55 + 0.45, 0.0, 1.0);
      vec3 col = uColor * mix(0.62, 1.05, wrap);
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
      ${
        folds
          ? `
      float wave = sin(vPos.y * 10.0 + vPos.x * 4.0);
      float wave2 = sin(vPos.x * 7.0 + vPos.z * 5.0);
      float cloth = wave * 0.6 + wave2 * 0.4;
      col *= 0.90 + 0.12 * (cloth * 0.5 + 0.5);
      `
          : ''
      }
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
  folds = false,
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
    fragmentShader: plushFragment(withMap, folds),
  });
}

/** Tan muzzle that feathers into the fur color so the rim is not a hard sticker edge. */
function createMuzzleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMuzzle: { value: new THREE.Color(BEAR_COLORS.muzzle) },
      uFur: { value: new THREE.Color(BEAR_COLORS.fur) },
    },
    vertexShader: `
      varying vec3 vN;
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uMuzzle;
      uniform vec3 uFur;
      varying vec3 vN;
      varying vec3 vLocal;
      void main() {
        vec3 n = normalize(vN);
        float key = dot(n, vec3(-0.2785, 0.7361, 0.6167));
        float wrap = clamp(key * 0.62 + 0.38, 0.0, 1.0);
        float edge = smoothstep(0.10, 0.62, length(vLocal.xy));
        vec3 base = mix(uMuzzle, uFur, edge);
        float tuft = sin(vLocal.x * 26.0 + vLocal.z * 8.0) * sin(vLocal.y * 24.0) * 0.5 + 0.5;
        vec3 col = base * mix(0.74, 1.04, wrap) * (0.93 + 0.09 * tuft);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createHeadMaterial(color: string, curl: number, folds = false): THREE.ShaderMaterial {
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
    fragmentShader: plushFragment(false, folds),
  });
}

function makeLoveTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 200;
  const g = canvas.getContext('2d');
  if (!g) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.font = '800 150px "Segoe UI", "Comic Sans MS", sans-serif';
  g.textBaseline = 'middle';
  const letters: Array<[string, string]> = [
    ['l', '#2fce7a'],
    ['o', '#3b8cff'],
    ['v', '#f2c014'],
    ['e', '#3cba4a'],
  ];
  let x = 28;
  for (const [ch, col] of letters) {
    g.fillStyle = col;
    g.fillText(ch, x, 108);
    x += g.measureText(ch).width + 2;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const sleeveWorldUp = new THREE.Vector3(0, 1, 0);
const sleeveThin = new THREE.Vector3();
const sleeveWide = new THREE.Vector3();
const sleeveBasis = new THREE.Matrix4();
/** Cylinder radius before the elliptical scale. Arm is about 0.23. */
const SLEEVE_R = 0.30;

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
  private readonly stringPivot: THREE.Group;
  private readonly sleeveTubes: THREE.Mesh[] = [];
  private readonly sleeveCuffs: THREE.Mesh[] = [];
  private readonly sleeveA = new THREE.Vector3();
  private readonly sleeveB = new THREE.Vector3();
  private readonly sleeveDir = new THREE.Vector3();
  private active = false;

  constructor(
    catRoot: THREE.Object3D,
    headMount: THREE.Object3D,
    bend: THREE.IUniform,
    headRot: THREE.IUniform,
    frontPaws: THREE.Mesh[],
    hindPaws: THREE.Mesh[],
  ) {
    const cloth = (color: string, curl = 0.12, folds = false) =>
      createDeformMaterial(color, curl, bend, headRot, undefined, folds);
    const hoodieMat = cloth(BEAR_COLORS.hoodie, 0.04, true);
    const hoodMat = createHeadMaterial(BEAR_COLORS.hoodie, 0.02, true);
    const muzzleMat = createMuzzleMaterial();
    const noseMat = createHeadMaterial(BEAR_COLORS.nose, 0);
    const patchMat = createHeadMaterial(BEAR_COLORS.eyePatch, 0.12);
    const bellyMat = cloth('#c4b5a2', 0.35);
    const stringMat = createHeadMaterial(BEAR_COLORS.string, 0);
    const padMat = createHeadMaterial(BEAR_COLORS.pad, 0.05);

    const hoodieGeo = squashZ(
      new THREE.LatheGeometry(
        [
          // Thin crop, just outside the torso. Neck stays narrow so it is a shirt, not a vest.
          new THREE.Vector2(0.80, 0.50),
          new THREE.Vector2(0.84, 0.64),
          new THREE.Vector2(0.86, 0.78),
          new THREE.Vector2(0.78, 0.94),
          new THREE.Vector2(0.64, 1.08),
        ],
        48,
      ),
    );
    const hoodie = new THREE.Mesh(hoodieGeo, hoodieMat);
    hoodie.frustumCulled = false;
    hoodie.renderOrder = 2;
    catRoot.add(hoodie);
    this.rootParts.push(hoodie);

    const sleeveParent = catRoot.parent ?? catRoot;
    const sleeveCloth = createHeadMaterial(BEAR_COLORS.hoodie, 0.02, true);
    for (const _s of [-1, 1] as const) {
      const tube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.30, 0.36, 1, 28, 1, false),
        sleeveCloth,
      );
      tube.frustumCulled = false;
      tube.renderOrder = 4;
      sleeveParent.add(tube);
      this.sleeveTubes.push(tube);
      const cuff = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), sleeveCloth);
      cuff.frustumCulled = false;
      cuff.renderOrder = 5;
      sleeveParent.add(cuff);
      this.sleeveCuffs.push(cuff);
    }

    const belly = new THREE.SphereGeometry(1, 24, 16);
    // Final body space: Z is already the squashed depth used by the cat lathe.
    belly.scale(0.22, 0.10, 0.06);
    belly.translate(0, 0.36, 0.70);
    belly.computeVertexNormals();
    const bellyMesh = new THREE.Mesh(belly, bellyMat);
    bellyMesh.frustumCulled = false;
    bellyMesh.renderOrder = 2;
    catRoot.add(bellyMesh);
    this.rootParts.push(bellyMesh);

    const love = new THREE.PlaneGeometry(0.88, 0.32);
    love.translate(0, 0.74, 0.82);
    const loveMesh = new THREE.Mesh(
      love,
      createDeformMaterial(BEAR_COLORS.hoodie, 0, bend, headRot, makeLoveTexture()),
    );
    loveMesh.frustumCulled = false;
    loveMesh.renderOrder = 5;
    catRoot.add(loveMesh);
    this.rootParts.push(loveMesh);

    // Hood resting on the neck: open at the chest, higher behind the head. Stays off the face.
    const hoodSpan = Math.PI * 1.72;
    const hoodGeo = new THREE.TorusGeometry(0.64, 0.048, 10, 36, hoodSpan);
    hoodGeo.rotateX(Math.PI / 2);
    hoodGeo.rotateY(-hoodSpan * 0.5 + Math.PI / 2);
    const hood = new THREE.Mesh(hoodGeo, hoodMat);
    hood.scale.set(1.02, 0.46, 0.78);
    hood.position.set(0, 1.22, -0.16);
    hood.rotation.x = -0.22;
    hood.renderOrder = 2;
    catRoot.add(hood);
    this.rootParts.push(hood);

    this.muzzle = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), muzzleMat);
    this.muzzle.scale.set(0.72, 0.32, 0.36);
    this.muzzle.renderOrder = 6;
    headMount.add(this.muzzle);
    this.headParts.push(this.muzzle);

    this.nose = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), noseMat);
    this.nose.scale.set(0.145, 0.11, 0.09);
    this.nose.renderOrder = 7;
    headMount.add(this.nose);
    this.headParts.push(this.nose);

    const smileSpan = Math.PI * 0.55;
    const smileGeo = new THREE.TorusGeometry(0.055, 0.007, 6, 14, smileSpan);
    smileGeo.rotateZ(-Math.PI / 2 - smileSpan / 2);
    this.smile = new THREE.Mesh(
      smileGeo,
      new THREE.MeshBasicMaterial({
        color: '#6a4a38',
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    this.smile.renderOrder = 9;
    headMount.add(this.smile);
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
      const patch = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), patchMat);
      patch.renderOrder = 6;
      headMount.add(patch);
      this.patches.push(patch);
      this.headParts.push(patch);
    }

    this.stringPivot = new THREE.Group();
    catRoot.add(this.stringPivot);
    this.rootParts.push(this.stringPivot);
    for (const s of [-1, 1] as const) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.09, 1.08, 0.58),
        new THREE.Vector3(s * 0.11, 0.94, 0.72),
        new THREE.Vector3(s * 0.06, 0.80, 0.70),
      ]);
      const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.016, 6, false), stringMat);
      rope.renderOrder = 6;
      this.stringPivot.add(rope);
      const aglet = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), stringMat);
      aglet.position.copy(curve.getPoint(1));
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
    for (const tube of this.sleeveTubes) tube.visible = on;
    for (const cuff of this.sleeveCuffs) cuff.visible = on;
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
    tube.visible = this.active;
    cuff.visible = this.active;
    if (!this.active) return;
    this.sampleArm(0.0, shoulder, c1, c2, hand, this.sleeveA);
    this.sampleArm(0.26, shoulder, c1, c2, hand, this.sleeveB);
    this.sleeveDir.subVectors(this.sleeveB, this.sleeveA);
    const reach = Math.max(0.08, this.sleeveDir.length());
    this.sleeveDir.multiplyScalar(1 / reach);
    const bury = 0.08;
    this.sleeveA.addScaledVector(this.sleeveDir, -bury);
    const len = reach + bury;
    sleeveThin.copy(sleeveWorldUp).addScaledVector(this.sleeveDir, -sleeveWorldUp.dot(this.sleeveDir));
    if (sleeveThin.lengthSq() < 1e-4) {
      sleeveThin.set(1, 0, 0).addScaledVector(this.sleeveDir, -this.sleeveDir.x);
    }
    sleeveThin.normalize();
    sleeveWide.crossVectors(sleeveThin, this.sleeveDir).normalize();
    sleeveBasis.makeBasis(sleeveThin, this.sleeveDir, sleeveWide);
    tube.quaternion.setFromRotationMatrix(sleeveBasis);
    tube.position.copy(this.sleeveA).addScaledVector(this.sleeveDir, len * 0.5);
    tube.scale.set(0.72, len, 1.0);
    cuff.quaternion.copy(tube.quaternion);
    cuff.position.copy(this.sleeveB);
    cuff.scale.set(0.23, 0.09, 0.32);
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
    const my = eyeY - 0.24;
    const faceZ = surfaceZ(0, my);
    // Most of the sphere sits inside the head. Only a low swell stays outside.
    this.muzzle.position.set(0, my - 0.02, faceZ - 0.22);
    this.nose.position.set(0, my + 0.02, faceZ + 0.08);
    this.smile.position.set(0, my - 0.05, faceZ + 0.06);
    this.patches.forEach((patch, i) => {
      const s = i === 0 ? -1 : 1;
      const x = s * eyeX;
      const y = eyeY;
      patch.position.set(x, y, surfaceZ(x, y) + 0.02);
      patch.scale.set(0.175, 0.165, 0.045);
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
  ctx.fillStyle = BEAR_COLORS.eyePatch;
  for (const s of [-1, 1] as const) {
    ctx.beginPath();
    ctx.arc(s * 23 * eyeSpacing, eyeY, 18, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function paintBearMuzzle(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.fillStyle = BEAR_COLORS.muzzle;
  ctx.beginPath();
  ctx.ellipse(0, 20, 36, 22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BEAR_COLORS.nose;
  ctx.beginPath();
  ctx.ellipse(0, 12, 13, 9.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.42)';
  ctx.beginPath();
  ctx.ellipse(-3.2, 9.2, 2.8, 1.4, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5c3a2c';
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 22, 5.4, Math.PI * 0.28, Math.PI * 0.72);
  ctx.stroke();
  ctx.restore();
}

/** Short blue sleeve that starts on the shoulder and follows the arm. */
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
  const reach = Math.min(18, Math.max(12, len * 0.13));
  const ex = x0 + ux * reach;
  const ey = y0 + uy * reach;
  const nx = -uy;
  const ny = ux;
  ctx.save();
  ctx.fillStyle = BEAR_COLORS.hoodie;
  ctx.beginPath();
  ctx.ellipse(x0, y0, 11, 8, Math.atan2(dy, dx), 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x0 + nx * 9, y0 + ny * 9);
  ctx.quadraticCurveTo(x0 + ux * reach * 0.45 + nx * 8.5, y0 + uy * reach * 0.45 + ny * 8.5, ex + nx * 8, ey + ny * 8);
  ctx.quadraticCurveTo(ex + ux * 4, ey + uy * 4, ex - nx * 8, ey - ny * 8);
  ctx.quadraticCurveTo(x0 + ux * reach * 0.45 - nx * 8.5, y0 + uy * reach * 0.45 - ny * 8.5, x0 - nx * 9, y0 - ny * 9);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = BEAR_COLORS.hoodieShade;
  ctx.beginPath();
  ctx.ellipse(ex, ey, 9.2, 5.2, Math.atan2(dy, dx) + Math.PI / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function paintBearHoodie(
  ctx: CanvasRenderingContext2D,
  hcx: number,
  hcy: number,
  chestY: number,
  _bellyY: number,
): void {
  const top = hcy + 36;
  const bot = top + 38;
  const midY = (top + bot) * 0.5;
  const halfH = (bot - top) * 0.5;
  void chestY;
  ctx.fillStyle = BEAR_COLORS.hoodie;
  ctx.beginPath();
  ctx.ellipse(hcx, midY, 52, halfH, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = BEAR_COLORS.hoodieShade;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(hcx - 30, top + 6);
  ctx.quadraticCurveTo(hcx - 34, midY, hcx - 24, bot - 4);
  ctx.moveTo(hcx + 30, top + 6);
  ctx.quadraticCurveTo(hcx + 34, midY, hcx + 24, bot - 4);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = BEAR_COLORS.string;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(hcx - 7, top - 4);
  ctx.quadraticCurveTo(hcx - 16, midY, hcx - 4, bot - 2);
  ctx.moveTo(hcx + 7, top - 4);
  ctx.quadraticCurveTo(hcx + 16, midY + 2, hcx + 5, bot);
  ctx.stroke();
  ctx.fillStyle = BEAR_COLORS.string;
  ctx.beginPath();
  ctx.arc(hcx - 4, bot - 2, 2.3, 0, Math.PI * 2);
  ctx.arc(hcx + 5, bot, 2.3, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '800 20px "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const letters: Array<[string, string]> = [
    ['l', '#2fce7a'],
    ['o', '#3b8cff'],
    ['v', '#f2c014'],
    ['e', '#3cba4a'],
  ];
  let x = hcx - 28;
  for (const [ch, col] of letters) {
    ctx.fillStyle = col;
    ctx.fillText(ch, x, midY + 2);
    x += ctx.measureText(ch).width + 1;
  }
}

export function paintBearPawPads(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  pawRx: number,
  pawRy: number,
): void {
  ctx.fillStyle = BEAR_COLORS.pad;
  ctx.beginPath();
  ctx.ellipse(px, py + pawRy * 0.12, pawRx * 0.42, pawRy * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const dx of [-0.40, 0, 0.40]) {
    ctx.beginPath();
    ctx.ellipse(px + dx * pawRx, py - pawRy * 0.38, pawRx * 0.16, pawRy * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}
