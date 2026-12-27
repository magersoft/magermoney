/**
 * One material for the whole body: cut stone, lit from the upper left.
 *
 * The projection is oblique, the way a mason draws a block: the near face is
 * at its true size, so a height on it is the money to the pixel, and depth
 * goes off to the right and up. It is written into the vertex shader because
 * no camera of three.js has it.
 */
export const LAYER_VERTEX = /* glsl */ `
attribute vec4 place;     // middle, half width, low, high: px, heights from the zero line
attribute vec3 tint;
attribute vec4 look;      // lit, open, top, echo

uniform vec2 stage;       // px
uniform float zero;
uniform vec2 lean;

varying vec2 vAt;
varying vec2 vSpan;
varying float vEdge;      // px from the nearer side of the month
varying float vWide;
varying float vBack;
varying vec3 vFace;       // front, top, side
varying vec3 vTint;
varying vec4 vLook;

attribute vec3 face;

void main() {
  float x = place.x + position.x * place.y;
  float y = mix(place.z, place.w, position.y);
  float back = position.z;
  vAt = vec2(x, y);
  vSpan = place.zw;
  vEdge = position.x * place.y;
  vWide = place.y;
  vBack = back;
  vFace = face;
  vTint = tint;
  vLook = look;
  /* The echo of the whole stands at the back of the body, behind the layer taken out. */
  float depth = back * (1.0 - look.w * 0.5) + look.w * 0.5;
  vec2 px = vec2(x, zero + y) + lean * depth;
  gl_Position = vec4(px / stage * 2.0 - 1.0, depth * 0.9 - (1.0 - x / stage.x) * 0.0005, 1.0);
}
`;

export const LAYER_FRAGMENT = /* glsl */ `
uniform vec2 lamp;        // px across, strength
uniform float reach;
uniform float dark;
uniform vec3 ground;
uniform float grid;       // px between the engraved lines of the scale
uniform float tall;

varying vec2 vAt;
varying vec2 vSpan;
varying float vEdge;
varying float vWide;
varying float vBack;
varying vec3 vFace;
varying vec3 vTint;
varying vec4 vLook;

float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

void main() {
  float lit = vLook.x;
  float open = vLook.y;
  float isTop = vLook.z;
  float echo = vLook.w;
  float away = (vAt.x - lamp.x) / reach;
  float pool = exp(-away * away) * lamp.y;

  /* Near face: a little lighter towards the top, where the lamp is. */
  float thick = vSpan.y - vSpan.x;
  float rise = clamp(vAt.y / max(tall, 1.0), 0.0, 1.0);
  float front = mix(0.80, 1.0, rise) * mix(mix(0.86, 0.66, dark), 1.14, pool);
  /* A slanting gleam that goes with the lamp, so moving it is seen on the stone itself. */
  float gleam = (vAt.x - lamp.x + (vAt.y - tall * 0.5) * 0.55) / (reach * 0.42);
  front += exp(-gleam * gleam) * 0.10 * lamp.y;
  /* Laid down in beds: fine level lines, as in a cut of stone. */
  float bed = hash(floor(vAt.y * 0.55) + vSpan.x) - 0.5;
  front *= 1.0 + bed * 0.05 * smoothstep(3.0, 9.0, thick);
  /* The scale, engraved through every layer at the same heights. */
  float line = abs(vAt.y - grid * floor(vAt.y / grid + 0.5));
  front *= 1.0 - 0.16 * (1.0 - smoothstep(0.35, 1.0, line)) * step(2.0, vAt.y);
  /* The bevel each bed ends in. */
  float up = vSpan.y - vAt.y;
  float bevel = (1.0 - smoothstep(0.5, 1.5, up)) * smoothstep(2.0, 5.0, thick);
  front += bevel * 0.10;
  front -= (1.0 - smoothstep(0.0, 1.2, vAt.y - vSpan.x)) * 0.12 * smoothstep(2.0, 5.0, thick);
  /* A month wide enough has a lit edge and a shaded one. */
  float wide = smoothstep(4.0, 9.0, vWide);
  front += wide * 0.16 * (1.0 - smoothstep(0.4, 1.4, vEdge + vWide));
  front -= wide * 0.10 * (1.0 - smoothstep(0.4, 1.6, vWide - vEdge));

  vec3 near = vTint * front;
  /*
   * The edge the top is read by: one bright line along the years, as wide on a
   * month of three px as on an open one, so the course of the money is drawn
   * and not only filled.
   */
  float rim = (1.0 - smoothstep(0.8, 1.8, up)) * isTop;
  near = mix(near, mix(vTint, vec3(1.0), mix(0.5, 0.42, dark)) * mix(mix(1.0, 0.82, dark), 1.08, pool), rim);
  /*
   * Not closed yet: the plain colour, the one in the key, inside a light
   * contour. No bed, gleam or lamp on it, so the two can be compared.
   */
  float sides = min(vEdge + vWide, vWide - vEdge);
  float inset = min(sides, min(vAt.y, mix(1e3, up, isTop)));
  vec3 plain = mix(vTint, vec3(1.0), 0.6 * (1.0 - smoothstep(1.0, 1.9, inset)));
  near = mix(near, plain, open);
  /* The upper face takes the lamp straight and gives it back paler. */
  vec3 upper = mix(vTint, vec3(1.0), mix(0.34, 0.20, dark) + pool * 0.22) * mix(mix(0.94, 0.74, dark), 1.14, pool)
    * (1.0 - vBack * 0.14);
  vec3 side = vTint * mix(0.5, 0.36, vBack) * mix(0.8, 1.05, pool);
  vec3 colour = near * vFace.x + upper * vFace.y + side * vFace.z;

  float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  vec3 quiet = mix(mix(vec3(grey), colour, 0.62), ground, mix(0.46, 0.5, dark));
  colour = mix(quiet, colour, lit);
  colour = mix(colour, mix(ground, vec3(grey), 0.12), echo);

  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
}
`;

/** What the body does to the table it stands on: shade in the light theme, its own colour in the dark. */
export const FLOOR_VERTEX = /* glsl */ `
attribute vec4 place;
attribute vec3 tint;
attribute vec4 look;

uniform vec2 stage;
uniform float zero;
uniform float spread;

varying vec2 vOff;
varying float vHalf;
varying vec3 vTint;
varying float vLit;

void main() {
  vec2 off = vec2(position.x * (place.y + spread), (position.y * 2.0 - 1.0) * spread);
  vOff = off;
  vHalf = place.y;
  vTint = tint;
  vLit = look.x;
  /* Only what stands on zero throws anything on the table. */
  float stands = step(abs(place.z), 0.5) * smoothstep(1.0, 12.0, place.w);
  vec2 px = vec2(place.x + off.x + spread * 0.25, zero + off.y);
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), vec4(px / stage * 2.0 - 1.0, 0.99, 1.0), stands);
}
`;

export const FLOOR_FRAGMENT = /* glsl */ `
uniform float spread;
uniform float dark;

varying vec2 vOff;
varying float vHalf;
varying vec3 vTint;
varying float vLit;

void main() {
  float x = max(0.0, abs(vOff.x) - vHalf) / spread;
  float y = abs(vOff.y) / spread;
  /* Neighbours overlap, so each gives only its share. */
  float own = clamp(vHalf * 2.0 / spread, 0.06, 1.0);
  float amount = max(0.0, 1.0 - y) * max(0.0, 1.0 - x);
  float alpha = amount * amount * mix(0.30, 0.46, dark) * own * mix(0.55, 1.0, vLit);
  vec3 colour = mix(mix(vec3(0.03, 0.035, 0.08), vTint * 0.3, 0.5), vTint, dark);
  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha);
}
`;
