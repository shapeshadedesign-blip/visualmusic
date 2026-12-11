import { Mesh, ShaderMaterial, SphereGeometry, type IUniform } from 'three';

const VERT = /* glsl */ `
varying vec3 vP;
void main() {
  vP = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uMono;
varying vec3 vP;

// 1 on a line of a grid with one line per unit of v, about one pixel wide.
float line(float v) {
  float w = fwidth(v);
  float f = abs(fract(v - 0.5) - 0.5);
  return 1.0 - smoothstep(0.0, w * 1.3, f);
}

void main() {
  vec3 n = normalize(vP);
  float ndv = clamp(dot(n, normalize(cameraPosition - vP)), 0.0, 1.0);
  float rim = pow(1.0 - ndv, 3.2);
  float step15 = 0.2617994;
  float lat = asin(clamp(n.y, -1.0, 1.0)) / step15;
  float lon = atan(n.x, n.z) / step15;
  float grid = max(line(lat), line(lon) * (1.0 - smoothstep(0.7, 0.95, abs(n.y))));
  vec3 col = vec3(0.016, 0.026, 0.052) + vec3(0.07, 0.12, 0.24) * grid * 0.35 + vec3(0.12, 0.26, 0.62) * rim * 0.42;
  col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))), uMono);
  gl_FragColor = vec4(col, 1.0);
}
`;

/** The dark ball under the nodes: a faint graticule and a glowing rim, so the map reads as a globe. */
export function createGlobeBody(radius: number, mono: IUniform<number>): Mesh {
  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uMono: mono },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new Mesh(new SphereGeometry(radius, 96, 64), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
