import React, { useEffect, useRef } from "react";
import type {
  ContinuumTopology,
  ManifoldLink3D,
  ManifoldSceneData,
  OntologyManifoldNode,
  SourceManifoldPoint,
  Vec3
} from "../graph/manifoldLayout.js";

export type ManifoldTopology = ContinuumTopology;

export interface ManifoldCanvasProps {
  scene: ManifoldSceneData;
  topology: ContinuumTopology;
  focusedSourceId: string | null;
  selectedOntologyId: string | null;
  highlightedOntologyId: string | null;
  matchedSourceIds: Set<string> | null;
  matchedOntologyIds: Set<string> | null;
  resetTick: number;
  onSelectSource: (sourceId: string) => void;
  onSelectOntology: (nodeId: string) => void;
  onDismissFocus: () => void;
}

/**
 * GPU-instanced Josef Albers micro-specimen tile shader.
 * Every instance is a crisp square chromatic specimen (outer tone + subtle 1px gallery rim +
 * inner harmonic core) morphing smoothly across Cloud (3D volumetric likeness nebula),
 * Mosaic (2D edge-to-edge Runway Palette tapestry), and Ontology (5-layer 3D strata).
 */
const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aCloudPos;
layout(location = 2) in vec3 aMosaicPos;
layout(location = 3) in vec3 aOntologyPos;
layout(location = 4) in vec3 aFill;
layout(location = 5) in vec3 aInner;
layout(location = 6) in float aScale;
layout(location = 7) in float aHighlight;

uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform float uPixelRatio;
uniform vec3 uWeights; // x = cloud, y = mosaic, z = ontology
uniform float uTime;
uniform float uFocusDim;
uniform float uStageFade;

out vec2 vUv;
out vec3 vFill;
out vec3 vInner;
out float vDepth;
out float vAlpha;
out float vHighlight;
out float vMosaic;

void main() {
  vec3 pos = aCloudPos * uWeights.x + aMosaicPos * uWeights.y + aOntologyPos * uWeights.z;

  // Gentle organic breathing in 3D modes; dead-still locked tapestry in Mosaic mode
  float is3D = 1.0 - uWeights.y;
  float phase = pos.x * 0.62 + pos.y * 0.85 + pos.z * 0.54;
  pos.y += sin(uTime * 0.55 + phase) * 0.032 * is3D;
  pos.x += cos(uTime * 0.42 + phase * 1.15) * 0.018 * is3D;

  vec4 clip = uViewProj * vec4(pos, 1.0);
  if (clip.w <= 0.15) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec2 centerNdc = clip.xy / clip.w;
  float depth = max(2.2, clip.w);

  // Perspective-scaled square tiles in 3D; crisp uniform packed cells in 2D Mosaic
  float px3D = clamp((118.0 / depth) * aScale * uPixelRatio, 3.5 * uPixelRatio, 20.0 * uPixelRatio);
  float pxMosaic = clamp((uViewport.x / 92.0) * 0.96, 5.5 * uPixelRatio, 22.0 * uPixelRatio);
  float tilePx = mix(px3D, pxMosaic, uWeights.y);
  tilePx *= mix(1.0, 1.32, aHighlight * is3D);

  vec2 halfNdc = vec2(tilePx / uViewport.x, tilePx / uViewport.y);
  gl_Position = vec4(centerNdc + aCorner * halfNdc * 2.0, clamp(clip.z / clip.w, -0.99, 0.99), 1.0);

  vUv = aCorner + vec2(0.5);
  vFill = aFill;
  vInner = aInner;
  vDepth = clamp((depth - 9.0) / 20.0, 0.0, 1.0) * is3D;
  vHighlight = aHighlight;
  vMosaic = uWeights.y;

  float focusFactor = mix(1.0, mix(0.14, 1.0, aHighlight), uFocusDim);
  vAlpha = focusFactor * uStageFade;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
in vec3 vFill;
in vec3 vInner;
in float vDepth;
in float vAlpha;
in float vHighlight;
in float vMosaic;

out vec4 outColor;

void main() {
  // Crisp outer architectural hairline rim (gives every specimen tile photographic Runway Palette texture)
  vec2 edge = min(vUv, 1.0 - vUv);
  float borderDist = min(edge.x, edge.y);
  float isRim = 1.0 - smoothstep(0.055, 0.11, borderDist);

  // Josef Albers Homage-to-the-Square miniature inner chromatic chamber (offset slightly down like Albers)
  vec2 innerUv = abs(vUv - vec2(0.5, 0.54));
  float innerBox = max(innerUv.x, innerUv.y);
  float isInner = 1.0 - smoothstep(0.17, 0.215, innerBox);

  // Subtle paper/mineral micro-tint inside rim
  vec3 rimCol = mix(vFill * 0.78, vec3(0.06, 0.06, 0.07), 0.18);
  vec3 col = mix(vFill, mix(vFill, vInner, 0.62), isInner * 0.85);
  col = mix(col, rimCol, isRim * mix(0.62, 0.42, vMosaic));

  // Calibrated Lazarev archival stone aerial perspective (#EAEAEA = 0.9176)
  vec3 stoneGround = vec3(0.9176, 0.9176, 0.9176);
  float fogAmt = vDepth * 0.56 * (1.0 - vHighlight * 0.78);
  col = mix(col, stoneGround, fogAmt);

  float alpha = vAlpha * (1.0 - vDepth * 0.24 * (1.0 - vHighlight));
  if (alpha < 0.015) discard;

  outColor = vec4(col, alpha);
}
`;

type Mat4 = Float32Array;

function makePerspective(fovRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

function makeLookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  const zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen;
  zy /= zLen;
  zz /= zLen;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  const xLen = Math.hypot(xx, xy, xz) || 1;
  xx /= xLen;
  xy /= xLen;
  xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const out = new Float32Array(16);
  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

function multiplyMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4]!;
    const b1 = b[c * 4 + 1]!;
    const b2 = b[c * 4 + 2]!;
    const b3 = b[c * 4 + 3]!;
    out[c * 4] = a[0]! * b0 + a[4]! * b1 + a[8]! * b2 + a[12]! * b3;
    out[c * 4 + 1] = a[1]! * b0 + a[5]! * b1 + a[9]! * b2 + a[13]! * b3;
    out[c * 4 + 2] = a[2]! * b0 + a[6]! * b1 + a[10]! * b2 + a[14]! * b3;
    out[c * 4 + 3] = a[3]! * b0 + a[7]! * b1 + a[11]! * b2 + a[15]! * b3;
  }
  return out;
}

function projectPoint(
  p: Vec3,
  vp: Mat4,
  width: number,
  height: number
): { sx: number; sy: number; depth: number; visible: boolean } {
  const x = p[0];
  const y = p[1];
  const z = p[2];
  const cx = vp[0]! * x + vp[4]! * y + vp[8]! * z + vp[12]!;
  const cy = vp[1]! * x + vp[5]! * y + vp[9]! * z + vp[13]!;
  const cw = vp[3]! * x + vp[7]! * y + vp[11]! * z + vp[15]!;
  if (cw <= 0.25) return { sx: -9999, sy: -9999, depth: cw, visible: false };
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  return {
    sx: (ndcX * 0.5 + 0.5) * width,
    sy: (0.5 - ndcY * 0.5) * height,
    depth: cw,
    visible: ndcX >= -1.28 && ndcX <= 1.28 && ndcY >= -1.28 && ndcY <= 1.28
  };
}

function blend3(a: Vec3, b: Vec3, c: Vec3, w: Vec3): Vec3 {
  return [
    a[0] * w[0] + b[0] * w[1] + c[0] * w[2],
    a[1] * w[0] + b[1] * w[1] + c[1] * w[2],
    a[2] * w[0] + b[2] * w[1] + c[2] * w[2]
  ];
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

interface HitTarget {
  kind: "source" | "ontology";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number;
  source?: SourceManifoldPoint;
  ontology?: OntologyManifoldNode;
}

export const ManifoldCanvas: React.FC<ManifoldCanvasProps> = ({
  scene,
  topology,
  focusedSourceId,
  selectedOntologyId,
  highlightedOntologyId,
  matchedSourceIds,
  matchedOntologyIds,
  resetTick,
  onSelectSource,
  onSelectOntology,
  onDismissFocus
}) => {
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const propsRef = useRef({
    scene,
    topology,
    focusedSourceId,
    selectedOntologyId,
    highlightedOntologyId,
    matchedSourceIds,
    matchedOntologyIds,
    onSelectSource,
    onSelectOntology,
    onDismissFocus
  });
  propsRef.current = {
    scene,
    topology,
    focusedSourceId,
    selectedOntologyId,
    highlightedOntologyId,
    matchedSourceIds,
    matchedOntologyIds,
    onSelectSource,
    onSelectOntology,
    onDismissFocus
  };

  const camRef = useRef({
    yaw: 0.36,
    pitch: 0.24,
    dist: 17.8,
    targetYaw: 0.36,
    targetPitch: 0.24,
    targetDist: 17.8,
    lookAt: [0, 0, 0] as Vec3,
    targetLookAt: [0, 0, 0] as Vec3,
    weights: [1, 0, 0] as Vec3,
    targetWeights: [1, 0, 0] as Vec3,
    stageFade: 1,
    targetStageFade: 1,
    dragging: false,
    dragMoved: false,
    lastX: 0,
    lastY: 0,
    hoveredKey: null as string | null,
    hitTargets: [] as HitTarget[],
    userInteractedAt: 0
  });

  // React to 3-way topology switch (Cloud <-> Mosaic <-> Ontology)
  useEffect(() => {
    const c = camRef.current;
    if (topology === "cloud") {
      c.targetWeights = [1, 0, 0];
      if (!focusedSourceId && !selectedOntologyId) {
        c.targetLookAt = [0, 0, 0];
        c.targetDist = 17.8;
        c.targetPitch = 0.24;
      }
    } else if (topology === "mosaic") {
      c.targetWeights = [0, 1, 0];
      if (!focusedSourceId && !selectedOntologyId) {
        c.targetLookAt = [0, 0, 0];
        c.targetYaw = 0;
        c.targetPitch = 0;
        c.targetDist = 14.6;
      }
    } else {
      c.targetWeights = [0, 0, 1];
      if (!focusedSourceId && !selectedOntologyId) {
        c.targetLookAt = [0, 0, 0];
        c.targetDist = 20.4;
        c.targetPitch = 0.22;
      }
    }
  }, [topology, focusedSourceId, selectedOntologyId]);

  // Smooth camera glide on focus or ontology selection
  useEffect(() => {
    const c = camRef.current;
    const w: Vec3 =
      topology === "cloud" ? [1, 0, 0] : topology === "mosaic" ? [0, 1, 0] : [0, 0, 1];
    if (focusedSourceId) {
      const src = scene.sourceMap.get(focusedSourceId);
      if (src) {
        const pos = blend3(src.likenessPos, src.mosaicPos, src.strataPos, w);
        c.targetLookAt = [pos[0] * 0.45, pos[1] * 0.45, pos[2] * 0.45];
        c.targetDist = 14.8;
        // Dissolve cloud completely cleanly in Focus View so zero snow tiles compete with bare Anatomy margins or Mireye layers
        c.targetStageFade = 0;
      }
    } else if (selectedOntologyId) {
      const node = scene.ontologyNodeMap.get(selectedOntologyId);
      if (node) {
        const pos = blend3(node.likenessPos, node.mosaicPos, node.strataPos, w);
        c.targetLookAt = [pos[0] * 0.55 + 1.5, pos[1] * 0.65, pos[2] * 0.55];
        c.targetDist = 15.8;
        c.targetStageFade = 1;
      }
    } else {
      c.targetLookAt = [0, 0, 0];
      c.targetStageFade = 1;
      c.targetDist = topology === "mosaic" ? 14.6 : topology === "ontology" ? 20.4 : 17.8;
    }
  }, [focusedSourceId, selectedOntologyId, scene, topology]);

  useEffect(() => {
    if (resetTick === 0) return;
    const c = camRef.current;
    c.targetYaw = topology === "mosaic" ? 0 : 0.36;
    c.targetPitch = topology === "mosaic" ? 0 : 0.24;
    c.targetDist = topology === "mosaic" ? 14.6 : topology === "ontology" ? 20.4 : 17.8;
    c.targetLookAt = [0, 0, 0];
  }, [resetTick, topology]);

  useEffect(() => {
    const glCanvas = glCanvasRef.current;
    const hudCanvas = hudCanvasRef.current;
    if (!glCanvas || !hudCanvas) return;

    const gl = glCanvas.getContext("webgl2", {
      antialias: true,
      alpha: true,
      powerPreference: "high-performance"
    });
    const ctx = hudCanvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let bufQuad: WebGLBuffer | null = null;
    let bufCloud: WebGLBuffer | null = null;
    let bufMosaic: WebGLBuffer | null = null;
    let bufOntology: WebGLBuffer | null = null;
    let bufFill: WebGLBuffer | null = null;
    let bufInner: WebGLBuffer | null = null;
    let bufScale: WebGLBuffer | null = null;
    let bufHighlight: WebGLBuffer | null = null;
    let tileCount = 0;

    const uploadTiles = (curScene: ManifoldSceneData) => {
      if (!gl || !vao) return;
      const tiles = curScene.particles;
      tileCount = tiles.length;
      const cloudArr = new Float32Array(tileCount * 3);
      const mosaicArr = new Float32Array(tileCount * 3);
      const ontoArr = new Float32Array(tileCount * 3);
      const fillArr = new Float32Array(tileCount * 3);
      const innerArr = new Float32Array(tileCount * 3);
      const scaleArr = new Float32Array(tileCount);
      const hiArr = new Float32Array(tileCount);

      for (let i = 0; i < tileCount; i++) {
        const t = tiles[i]!;
        cloudArr[i * 3] = t.cloudPos[0];
        cloudArr[i * 3 + 1] = t.cloudPos[1];
        cloudArr[i * 3 + 2] = t.cloudPos[2];
        mosaicArr[i * 3] = t.mosaicPos[0];
        mosaicArr[i * 3 + 1] = t.mosaicPos[1];
        mosaicArr[i * 3 + 2] = t.mosaicPos[2];
        ontoArr[i * 3] = t.ontologyPos[0];
        ontoArr[i * 3 + 1] = t.ontologyPos[1];
        ontoArr[i * 3 + 2] = t.ontologyPos[2];
        fillArr[i * 3] = t.fillRgb[0];
        fillArr[i * 3 + 1] = t.fillRgb[1];
        fillArr[i * 3 + 2] = t.fillRgb[2];
        innerArr[i * 3] = t.innerRgb[0];
        innerArr[i * 3 + 1] = t.innerRgb[1];
        innerArr[i * 3 + 2] = t.innerRgb[2];
        scaleArr[i] = t.scale;
        hiArr[i] = 0;
      }

      gl.bindVertexArray(vao);

      // Unit quad (2 triangles)
      const quadVerts = new Float32Array([
        -0.5, -0.5,
         0.5, -0.5,
        -0.5,  0.5,
        -0.5,  0.5,
         0.5, -0.5,
         0.5,  0.5
      ]);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufQuad);
      gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(0, 0);

      const bindInst = (loc: number, buf: WebGLBuffer | null, arr: Float32Array, size: number, dynamic = false) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, arr, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(loc, 1);
      };

      bindInst(1, bufCloud, cloudArr, 3);
      bindInst(2, bufMosaic, mosaicArr, 3);
      bindInst(3, bufOntology, ontoArr, 3);
      bindInst(4, bufFill, fillArr, 3);
      bindInst(5, bufInner, innerArr, 3);
      bindInst(6, bufScale, scaleArr, 1);
      bindInst(7, bufHighlight, hiArr, 1, true);

      gl.bindVertexArray(null);
    };

    if (gl) {
      program = createProgram(gl, VERT_SRC, FRAG_SRC);
      vao = gl.createVertexArray();
      bufQuad = gl.createBuffer();
      bufCloud = gl.createBuffer();
      bufMosaic = gl.createBuffer();
      bufOntology = gl.createBuffer();
      bufFill = gl.createBuffer();
      bufInner = gl.createBuffer();
      bufScale = gl.createBuffer();
      bufHighlight = gl.createBuffer();
      uploadTiles(propsRef.current.scene);
    }

    let lastSceneRef = propsRef.current.scene;
    let lastHighlightSig = "";

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      glCanvas.width = Math.round(w * dpr);
      glCanvas.height = Math.round(h * dpr);
      hudCanvas.width = Math.round(w * dpr);
      hudCanvas.height = Math.round(h * dpr);
      if (gl) gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const c = camRef.current;
      c.dragging = true;
      c.dragMoved = false;
      c.lastX = e.clientX;
      c.lastY = e.clientY;
      c.userInteractedAt = performance.now();
      hudCanvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const c = camRef.current;
      const pr = propsRef.current;

      if (c.dragging) {
        const dx = e.clientX - c.lastX;
        const dy = e.clientY - c.lastY;
        if (Math.hypot(dx, dy) > 2.5) c.dragMoved = true;
        c.lastX = e.clientX;
        c.lastY = e.clientY;
        if (pr.topology === "mosaic") {
          // Gentle pan in Mosaic mode
          c.targetLookAt[0] = Math.max(-4.5, Math.min(4.5, c.targetLookAt[0] - dx * 0.011));
          c.targetLookAt[1] = Math.max(-2.8, Math.min(2.8, c.targetLookAt[1] + dy * 0.011));
        } else {
          c.targetYaw -= dx * 0.0052;
          c.targetPitch = Math.max(-0.55, Math.min(1.05, c.targetPitch + dy * 0.0046));
        }
        c.userInteractedAt = performance.now();
        hudCanvas.style.cursor = "grabbing";
        return;
      }

      let hit: HitTarget | null = null;
      for (let i = 0; i < c.hitTargets.length; i++) {
        const t = c.hitTargets[i]!;
        if (e.clientX >= t.x && e.clientX <= t.x + t.w && e.clientY >= t.y && e.clientY <= t.y + t.h) {
          hit = t;
          break;
        }
      }
      c.hoveredKey = hit ? hit.id : null;
      hudCanvas.style.cursor = hit ? "pointer" : "grab";
    };

    const onPointerUp = (e: PointerEvent) => {
      const c = camRef.current;
      const wasMoved = c.dragMoved;
      c.dragging = false;
      if (hudCanvas.hasPointerCapture(e.pointerId)) {
        hudCanvas.releasePointerCapture(e.pointerId);
      }

      if (!wasMoved) {
        let hit: HitTarget | null = null;
        for (let i = 0; i < c.hitTargets.length; i++) {
          const t = c.hitTargets[i]!;
          if (e.clientX >= t.x && e.clientX <= t.x + t.w && e.clientY >= t.y && e.clientY <= t.y + t.h) {
            hit = t;
            break;
          }
        }
        const pr = propsRef.current;
        if (hit) {
          if (hit.kind === "source") pr.onSelectSource(hit.id);
          else pr.onSelectOntology(hit.id);
        } else if (pr.focusedSourceId || pr.selectedOntologyId) {
          pr.onDismissFocus();
        }
      }
      hudCanvas.style.cursor = c.hoveredKey ? "pointer" : "grab";
    };

    const onPointerLeave = () => {
      const c = camRef.current;
      if (!c.dragging) c.hoveredKey = null;
    };

    const onWheel = (e: WheelEvent) => {
      if (propsRef.current.focusedSourceId) return;
      e.preventDefault();
      const c = camRef.current;
      c.targetDist = Math.max(7.2, Math.min(28.0, c.targetDist + e.deltaY * 0.011));
      c.userInteractedAt = performance.now();
    };

    hudCanvas.addEventListener("pointerdown", onPointerDown);
    hudCanvas.addEventListener("pointermove", onPointerMove);
    hudCanvas.addEventListener("pointerup", onPointerUp);
    hudCanvas.addEventListener("pointerleave", onPointerLeave);
    hudCanvas.addEventListener("wheel", onWheel, { passive: false });

    let rafId = 0;
    const startMs = performance.now();

    const frame = (nowMs: number) => {
      rafId = requestAnimationFrame(frame);
      const pr = propsRef.current;
      const c = camRef.current;
      const tSec = (nowMs - startMs) * 0.001;

      if (pr.scene !== lastSceneRef) {
        lastSceneRef = pr.scene;
        uploadTiles(pr.scene);
        lastHighlightSig = "";
      }

      // Gentle calm studio orbit in 3D modes when idle (never drifts in Mosaic or during hover)
      if (
        !reducedMotion &&
        !c.dragging &&
        pr.topology !== "mosaic" &&
        !pr.focusedSourceId &&
        !pr.selectedOntologyId &&
        !c.hoveredKey &&
        nowMs - c.userInteractedAt > 2600
      ) {
        c.targetYaw += 0.00048;
      }

      // Runway Palette exponential ease across camera & 3-way topology weights
      const ease = reducedMotion ? 1 : 0.072;
      c.yaw += (c.targetYaw - c.yaw) * ease;
      c.pitch += (c.targetPitch - c.pitch) * ease;
      c.dist += (c.targetDist - c.dist) * ease;
      c.lookAt[0] += (c.targetLookAt[0] - c.lookAt[0]) * ease;
      c.lookAt[1] += (c.targetLookAt[1] - c.lookAt[1]) * ease;
      c.lookAt[2] += (c.targetLookAt[2] - c.lookAt[2]) * ease;
      c.stageFade += (c.targetStageFade - c.stageFade) * ease;

      c.weights[0] += (c.targetWeights[0] - c.weights[0]) * (reducedMotion ? 1 : 0.065);
      c.weights[1] += (c.targetWeights[1] - c.weights[1]) * (reducedMotion ? 1 : 0.065);
      c.weights[2] += (c.targetWeights[2] - c.weights[2]) * (reducedMotion ? 1 : 0.065);
      const wSum = c.weights[0] + c.weights[1] + c.weights[2] || 1;
      const wNorm: Vec3 = [c.weights[0] / wSum, c.weights[1] / wSum, c.weights[2] / wSum];

      const width = window.innerWidth;
      const height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const eye: Vec3 = [
        c.lookAt[0] + Math.cos(c.pitch) * Math.sin(c.yaw) * c.dist,
        c.lookAt[1] + Math.sin(c.pitch) * c.dist,
        c.lookAt[2] + Math.cos(c.pitch) * Math.cos(c.yaw) * c.dist
      ];

      const proj = makePerspective((36 * Math.PI) / 180, width / Math.max(1, height), 0.2, 95);
      const view = makeLookAt(eye, c.lookAt, [0, 1, 0]);
      const vp = multiplyMat4(proj, view);

      const activeKey =
        pr.highlightedOntologyId ??
        c.hoveredKey ??
        pr.focusedSourceId ??
        pr.selectedOntologyId ??
        null;
      const hasSearch = Boolean(pr.matchedSourceIds || pr.matchedOntologyIds);
      const effectiveDim = activeKey || hasSearch ? 1 : 0;

      // Collect directly connected keys for Kumu Showcase illumination
      const connectedKeys = new Set<string>();
      const activeLinks: ManifoldLink3D[] = [];
      if (activeKey) {
        connectedKeys.add(activeKey);
        for (const lk of pr.scene.links) {
          if (lk.fromKey === activeKey || lk.toKey === activeKey) {
            if (pr.topology === "ontology" && lk.linkType === "likeness") continue;
            if (pr.topology !== "ontology" && lk.linkType === "participates") continue;
            activeLinks.push(lk);
            connectedKeys.add(lk.fromKey);
            connectedKeys.add(lk.toKey);
          }
        }
      }

      // Update per-tile GPU highlight buffer only on state change
      const hiSig = `${activeKey ?? ""}|${pr.topology}|${pr.matchedSourceIds?.size ?? -1}|${pr.matchedOntologyIds?.size ?? -1}`;
      if (gl && bufHighlight && hiSig !== lastHighlightSig) {
        lastHighlightSig = hiSig;
        const hiArr = new Float32Array(pr.scene.particles.length);
        for (let i = 0; i < pr.scene.particles.length; i++) {
          const p = pr.scene.particles[i]!;
          let hi = 0;
          if (activeKey) {
            if (p.sourceId === activeKey || p.ontologyNodeId === activeKey) hi = 1;
            else if (
              (p.sourceId && connectedKeys.has(p.sourceId)) ||
              connectedKeys.has(p.ontologyNodeId)
            ) {
              hi = 0.58;
            }
          } else if (
            hasSearch &&
            ((p.sourceId && pr.matchedSourceIds?.has(p.sourceId)) ||
              pr.matchedOntologyIds?.has(p.ontologyNodeId))
          ) {
            hi = 1;
          }
          hiArr[i] = hi;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, bufHighlight);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, hiArr);
      }

      // 1. Render GPU-instanced ~4,800 Josef Albers chromatic micro-tiles
      if (gl && program && vao) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);

        gl.useProgram(program);
        gl.uniformMatrix4fv(gl.getUniformLocation(program, "uViewProj"), false, vp);
        gl.uniform2f(gl.getUniformLocation(program, "uViewport"), glCanvas.width, glCanvas.height);
        gl.uniform1f(gl.getUniformLocation(program, "uPixelRatio"), dpr);
        gl.uniform3f(gl.getUniformLocation(program, "uWeights"), wNorm[0], wNorm[1], wNorm[2]);
        gl.uniform1f(gl.getUniformLocation(program, "uTime"), reducedMotion ? 0 : tSec);
        gl.uniform1f(gl.getUniformLocation(program, "uFocusDim"), effectiveDim);
        gl.uniform1f(gl.getUniformLocation(program, "uStageFade"), c.stageFade);

        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, tileCount);
        gl.bindVertexArray(null);
      }

      // 2. Render synchronized Lazarev bare minimal spatial anchors & on-demand semantic vectors
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // When focused on a real site, keep the background 100% pure atmospheric chromatic nebula
      // (ZERO floating labels, ZERO wireframe lines bleeding behind the centerpiece!)
      if (pr.focusedSourceId) {
        c.hitTargets = [];
        return;
      }

      // Clean left-margin editorial strata titles ONLY in Ontology mode (pinned cleanly at x=28px so zero tile collision!)
      if (wNorm[2] > 0.28) {
        ctx.save();
        ctx.font = '400 13px "Newsreader", Georgia, serif';
        ctx.fillStyle = `rgba(5, 5, 5, ${(0.56 * wNorm[2]).toFixed(3)})`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        for (const band of pr.scene.strataBands) {
          const pt = projectPoint([0, band.y, 0], vp, width, height);
          if (!pt.visible) continue;
          const clampedY = Math.max(76, Math.min(height - 96, pt.sy));
          ctx.fillText(band.label, 28, clampedY);
        }
        ctx.restore();
      }

      // Lazarev whisper-thin semantic lines ONLY on hover/selection (zero resting hairball!)
      if (activeKey && activeLinks.length > 0) {
        for (const lk of activeLinks) {
          const p0 = blend3(lk.fromCloud, lk.fromMosaic, lk.fromOntology, wNorm);
          const p1 = blend3(lk.toCloud, lk.toMosaic, lk.toOntology, wNorm);
          const s0 = projectPoint(p0, vp, width, height);
          const s1 = projectPoint(p1, vp, width, height);
          if (!s0.visible || !s1.visible) continue;

          const isTension = lk.linkType === "contradicts";
          const isTaste = lk.linkType === "likeness" || lk.linkType === "supports" || lk.linkType === "replaces";
          const r = Math.round(lk.rgb[0] * 255);
          const g = Math.round(lk.rgb[1] * 255);
          const b = Math.round(lk.rgb[2] * 255);

          ctx.save();
          ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${isTension || isTaste ? 0.8 : 0.45})`;
          ctx.lineWidth = isTension || isTaste ? 1.2 : 0.85;
          if (isTension) ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(s0.sx, s0.sy);
          ctx.lineTo(s1.sx, s1.sy);
          ctx.stroke();
          ctx.restore();
        }
      }

      // Project bare Lazarev circular anchors (NO rectangles, NO boxes, NO vertical color bars!)
      interface ProjectedAnchor {
        kind: "source" | "ontology";
        id: string;
        label: string;
        subline: string;
        sx: number;
        sy: number;
        lx: number;
        ly: number;
        depth: number;
        dotColor: string;
        isHovered: boolean;
        isSelected: boolean;
        isConnected: boolean;
        alpha: number;
        radius: number;
        source?: SourceManifoldPoint;
        ontology?: OntologyManifoldNode;
      }

      const anchors: ProjectedAnchor[] = [];
      const showSources = wNorm[2] < 0.72;
      const showOntology = wNorm[2] > 0.25 || Boolean(pr.selectedOntologyId);

      if (showSources) {
        for (const src of pr.scene.sources) {
          const pos = blend3(src.likenessPos, src.mosaicPos, src.strataPos, wNorm);
          const pt = projectPoint(pos, vp, width, height);
          if (!pt.visible) continue;

          const isHovered = c.hoveredKey === src.sourceId;
          const isSelected = pr.focusedSourceId === src.sourceId;
          const isConnected = connectedKeys.has(src.sourceId);
          const matchesSearch = !hasSearch || Boolean(pr.matchedSourceIds?.has(src.sourceId));

          let alpha = 1 - wNorm[2] * 0.75;
          if (hasSearch && !matchesSearch) alpha *= 0.16;
          else if (activeKey && !isHovered && !isSelected && !isConnected) alpha *= 0.24;

          anchors.push({
            kind: "source",
            id: src.sourceId,
            label: src.name,
            subline: `${src.sector}   ${src.apcaLc} Lc`,
            sx: pt.sx,
            sy: pt.sy,
            lx: pt.sx + 11,
            ly: pt.sy,
            depth: pt.depth,
            dotColor: src.signatureHex,
            isHovered,
            isSelected,
            isConnected,
            alpha,
            radius: isHovered ? 5.2 : 3.8,
            source: src
          });
        }
      }

      if (showOntology) {
        for (const node of pr.scene.ontologyNodes) {
          const pos = blend3(node.likenessPos, node.mosaicPos, node.strataPos, wNorm);
          const pt = projectPoint(pos, vp, width, height);
          if (!pt.visible) continue;

          const isHovered = c.hoveredKey === node.spec.id;
          const isSelected = pr.selectedOntologyId === node.spec.id;
          const isConnected = connectedKeys.has(node.spec.id);
          const matchesSearch = !hasSearch || Boolean(pr.matchedOntologyIds?.has(node.spec.id));

          let alpha = Math.max(wNorm[2], isSelected || isConnected ? 1 : 0);
          if (hasSearch && !matchesSearch) alpha *= 0.16;
          else if (activeKey && !isHovered && !isSelected && !isConnected) alpha *= 0.22;

          const [r, g, b] = node.rgb.map((v) => Math.round(v * 255)) as [number, number, number];
          anchors.push({
            kind: "ontology",
            id: node.spec.id,
            label: node.spec.name,
            subline: node.measuredValues > 0 ? `${node.measuredValues} measured` : node.status,
            sx: pt.sx,
            sy: pt.sy,
            lx: pt.sx + 10,
            ly: pt.sy,
            depth: pt.depth,
            dotColor: `rgb(${r}, ${g}, ${b})`,
            isHovered,
            isSelected,
            isConnected,
            alpha,
            radius: isHovered || isSelected ? 5.2 : 2.8 + node.densityScore * 2.6,
            ontology: node
          });
        }
      }

      // Sort front-to-back for clean screen-space label de-overlapping
      anchors.sort((a, b) => a.depth - b.depth);

      const CORE_ONTOLOGY_LABELS = new Set([
        "look",
        "motion",
        "words",
        "layout",
        "information",
        "behaviour",
        "sound",
        "haptics",
        "combinations.pairing",
        "combinations.proportion",
        "combinations.personality",
        "quality.accessibility",
        "quality.coherence",
        "quality.craft",
        "practice.agent_files",
        "practice.process",
        "practice.review",
        "time",
        "provenance",
        "combinations.occasion",
        "combinations.form_factor"
      ]);

      // Gentle screen-space relaxation on text label positions ONLY so zero full names EVER collide!
      const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
      ctx.font = '500 12px "Geist", -apple-system, sans-serif';

      for (const a of anchors) {
        const shouldDrawText =
          a.kind === "source" ||
          a.isHovered ||
          a.isSelected ||
          a.isConnected ||
          (a.ontology ? CORE_ONTOLOGY_LABELS.has(a.ontology.spec.id) || a.ontology.densityScore >= 0.18 : false);
        if (!shouldDrawText) continue;

        const tw = ctx.measureText(a.label).width + 18;
        const th = 22;

        // Keep label cleanly inside viewport margins (clearing left strata margin in Ontology mode)
        const minX = wNorm[2] > 0.35 ? 128 : 26;
        let lx = Math.max(minX, Math.min(width - tw - 26, a.sx + 12));
        let ly = Math.max(58, Math.min(height - 96, a.sy));

        // Flip left or nudge vertically if overlapping an existing placed front label
        for (let attempt = 0; attempt < 10; attempt++) {
          const hit = placed.find(
            (r) => lx < r.x + r.w && lx + tw > r.x && ly - th * 0.5 < r.y + r.h && ly + th * 0.5 > r.y
          );
          if (!hit) break;
          if (attempt === 0 && a.sx - tw - 10 > minX) {
            lx = a.sx - tw - 10;
          } else {
            ly += attempt % 2 === 1 ? 23 : -23 * Math.ceil(attempt / 2);
            ly = Math.max(58, Math.min(height - 96, ly));
          }
        }
        a.lx = lx;
        a.ly = ly;
        placed.push({ x: lx, y: ly - th * 0.5, w: tw, h: th });
      }

      // Draw back-to-front so foreground anchors sit crispest
      const newHits: HitTarget[] = [];
      for (let i = anchors.length - 1; i >= 0; i--) {
        const a = anchors[i]!;
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, Math.min(1, a.alpha));

        // 1. Minimal circular Lazarev / Destiny destination beacon (ZERO boxes!)
        ctx.beginPath();
        ctx.arc(a.sx, a.sy, a.radius + (a.isHovered || a.isSelected ? 5.2 : 3.0), 0, Math.PI * 2);
        ctx.strokeStyle = a.isHovered || a.isSelected ? "#050505" : "rgba(5, 5, 5, 0.36)";
        ctx.lineWidth = a.isHovered || a.isSelected ? 1.3 : 0.9;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(a.sx, a.sy, a.radius, 0, Math.PI * 2);
        ctx.fillStyle = a.dotColor;
        ctx.fill();

        const showLabel =
          a.kind === "source" ||
          a.isHovered ||
          a.isSelected ||
          a.isConnected ||
          (a.ontology ? CORE_ONTOLOGY_LABELS.has(a.ontology.spec.id) || a.ontology.densityScore >= 0.18 : false);

        if (showLabel) {
          ctx.font =
            a.isHovered || a.isSelected
              ? '500 12px "Geist", -apple-system, sans-serif'
              : '500 11.5px "Geist", -apple-system, sans-serif';
          const tw = ctx.measureText(a.label).width;
          const padX = 6;
          const pillW = tw + padX * 2;
          const pillH = 20;

          // Subtle whisper stem if label nudged gently from beacon
          const distLabel = Math.hypot(a.lx - a.sx, a.ly - a.sy);
          if (distLabel > 18) {
            ctx.strokeStyle = "rgba(5, 5, 5, 0.24)";
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(a.lx < a.sx ? a.lx + pillW : a.lx, a.ly);
            ctx.stroke();
          }

          // Lazarev "Line" two-weight label grammar:
          // - Active / Hovered: crisp inverse obsidian #050505 tag with white ink
          // - Resting: whisper-clean matte stone micro-veil behind letters so 100% crisp over dark or cobalt tiles!
          const rx = a.lx;
          const ry = a.ly - pillH / 2;
          ctx.beginPath();
          ctx.roundRect(rx, ry, pillW, pillH, 4);
          ctx.fillStyle =
            a.isHovered || a.isSelected
              ? "#050505"
              : "rgba(234, 234, 234, 0.88)";
          ctx.fill();

          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillStyle =
            a.isHovered || a.isSelected
              ? "#FFFFFF"
              : a.ontology?.status === "open"
                ? "rgba(5, 5, 5, 0.48)"
                : "#050505";
          ctx.fillText(a.label, rx + padX, a.ly + 0.5);

          // Single quiet whisper subline ONLY on hover (no box, no middle dot!)
          if (a.isHovered) {
            ctx.font = '400 10.5px "Geist", -apple-system, sans-serif';
            const sw = ctx.measureText(a.subline).width;
            ctx.beginPath();
            ctx.roundRect(rx, ry + pillH + 3, sw + 10, 17, 3);
            ctx.fillStyle = "rgba(234, 234, 234, 0.94)";
            ctx.fill();
            ctx.fillStyle = "rgba(5, 5, 5, 0.68)";
            ctx.fillText(a.subline, rx + 5, ry + pillH + 11.5);
          }

          newHits.push({
            kind: a.kind,
            id: a.id,
            x: Math.min(a.sx - 12, rx),
            y: Math.min(a.sy - 12, ry),
            w: Math.max(24, Math.max(a.sx + 12, rx + pillW) - Math.min(a.sx - 12, rx)),
            h: Math.max(24, Math.max(a.sy + 12, ry + pillH) - Math.min(a.sy - 12, ry)),
            depth: a.depth,
            source: a.source,
            ontology: a.ontology
          });
        } else {
          newHits.push({
            kind: a.kind,
            id: a.id,
            x: a.sx - 11,
            y: a.sy - 11,
            w: 22,
            h: 22,
            depth: a.depth,
            source: a.source,
            ontology: a.ontology
          });
        }

        ctx.restore();
      }

      // Frontmost hit targets win
      newHits.sort((a, b) => a.depth - b.depth);
      c.hitTargets = newHits;
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      hudCanvas.removeEventListener("pointerdown", onPointerDown);
      hudCanvas.removeEventListener("pointermove", onPointerMove);
      hudCanvas.removeEventListener("pointerup", onPointerUp);
      hudCanvas.removeEventListener("pointerleave", onPointerLeave);
      hudCanvas.removeEventListener("wheel", onWheel);
      if (gl) {
        if (program) gl.deleteProgram(program);
        if (vao) gl.deleteVertexArray(vao);
        for (const b of [bufQuad, bufCloud, bufMosaic, bufOntology, bufFill, bufInner, bufScale, bufHighlight]) {
          if (b) gl.deleteBuffer(b);
        }
      }
    };
  }, []);

  return (
    <div className="manifold-stage" aria-label="Palate 3D chromatic continuum">
      <canvas ref={glCanvasRef} className="manifold-webgl" />
      <canvas ref={hudCanvasRef} className="manifold-hud" />
    </div>
  );
};
