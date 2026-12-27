/**
 * One material for the whole body: matt stone, lit by one low lamp.
 *
 * The projection is oblique, the way a mason draws a block: the near face is
 * at its true size, so a height on it is the money to the pixel, and depth
 * goes off to the right and up. It is written into the vertex shader because
 * no camera of three.js has it.
 */
export const LAYER_VERTEX = /* glsl */ `
attribute vec3 face;      // front, top, side
attribute vec4 place;     // middle, half width, low, high: px, heights from the zero line
attribute vec4 tint;      // the colour, and what the deepest shade leaves of it
attribute vec4 look;      // lit, open, top, echo
attribute vec4 light;     // the edge of the shade at the left and at the right of the month, warmth, how high the money is after its year
attribute vec4 year;      // px, where its year begins and ends, how high the month is, how far right its walls are seen

uniform vec2 stage;       // px
uniform float zero;
uniform vec2 lean;

varying vec2 vAt;
varying vec2 vSpan;
varying float vEdge;      // px from the middle of the month
varying float vWide;
varying float vBack;
varying float vShade;
varying float vWarm;
varying float vAfter;
varying float vSeenX;     // px, where on the stage it is seen: depth goes to the right
varying vec4 vYear;
varying vec3 vFace;
varying vec4 vTint;
varying vec4 vLook;

void main() {
  float x = place.x + position.x * place.y;
  float y = mix(place.z, place.w, position.y);
  float back = position.z;
  vAt = vec2(x, y);
  vSpan = place.zw;
  vEdge = position.x * place.y;
  vWide = place.y;
  vBack = back;
  vShade = mix(light.x, light.y, position.x * 0.5 + 0.5);
  vWarm = light.z;
  vAfter = light.w;
  vYear = year;
  vFace = face;
  vTint = tint;
  vLook = look;
  /* The echo of the whole stands at the back of the body, behind the layer taken out. */
  float depth = back * (1.0 - look.w * 0.5) + look.w * 0.5;
  vec2 px = vec2(x, zero + y) + lean * depth;
  vSeenX = px.x;
  gl_Position = vec4(px / stage * 2.0 - 1.0, depth * 0.9 - (1.0 - x / stage.x) * 0.0005, 1.0);
}
`;

/** Light in the air, the same behind the ridge and between two years. In the colours of the page, not linear. */
const HAZE = /* glsl */ `
#define LIGHT mix(vec3(1.0), vec3(0.98, 0.94, 0.90), dark)
uniform vec2 stage;       // px
uniform vec2 lamp;        // px
uniform float near;       // 0 the lamp far off at rest, 1 over the month being read
uniform float reach;
uniform float dark;
uniform float tall;       // px, the end of the scale

float haze(vec2 at) {
  float fall = exp(-max(at.y, 0.0) / (tall * 0.6)) * mix(1.0, 0.5, at.x / stage.x) * smoothstep(-14.0, 0.0, at.y);
  float end = 1.0 - smoothstep(0.55, 1.0, at.y / tall);
  /* A phone's stage goes to the edges of the screen, a wide one ends in the page. */
  float side = stage.x < 640.0 ? 1.0 : smoothstep(0.0, 90.0, min(at.x, stage.x - at.x));
  float away = (at.x - lamp.x) / (reach * 1.3);
  return fall * end * side * mix(0.9, 0.24, dark) * mix(1.0, 0.25 + 0.95 * exp(-away * away), near);
}
`;

export const LAYER_FRAGMENT =
  HAZE +
  /* glsl */ `
uniform float sun;        // 0 the flat colours of the drawing, 1 lit
uniform vec3 ground;

varying vec2 vAt;
varying vec2 vSpan;
varying float vEdge;
varying float vWide;
varying float vBack;
varying float vShade;
varying float vWarm;
varying float vAfter;
varying float vSeenX;
varying vec4 vYear;
varying vec3 vFace;
varying vec4 vTint;
varying vec4 vLook;

void main() {
  /*
   * Past the end of a year there is a wall only where the money fell, and past
   * a month with nothing after it only a strip of one. The rest is not painted
   * at all, so what is seen there is the page.
   */
  if (vFace.z > 0.5 && (vSeenX > vYear.w || (vSeenX > vYear.y && vAt.y < vAfter))) discard;
  /* With no wall before it, the upper face of a layer in the middle of the pile would show there. */
  if (vFace.y > 0.5 && vLook.z < 0.5) discard;

  vec3 tint = vTint.rgb;
  float lit = vLook.x;
  float open = vLook.y;
  float isTop = vLook.z;
  float echo = vLook.w;
  float away = (vAt.x - lamp.x) / reach;
  /* The month under the finger is lit at once; the lamp may still be on its way to it. */
  float under = vWarm * near;
  /* Far off, the lamp lights every month alike; close by, those it hangs over. */
  float far = near * (1.0 - max(under, exp(-away * away)));
  float pool = 1.0 - 0.38 * far;

  float up = vSpan.y - vAt.y;
  float top = vYear.z;
  float seam = smoothstep(3.0, 7.0, vSpan.y - vSpan.x);

  /* A month whose top the lamp does not reach stands in the shade whole: that is the pit. */
  float pit = smoothstep(0.5, tall * 0.10, vShade - top) * (1.0 - under);
  /* Light thins out towards the foot, by the month's own height: equal months are equally lit. */
  float thin = 0.75 * (1.0 - exp(-max(top - max(vAt.y, 0.0), 0.0) / (tall * 0.6)));
  float shade = mix(mix(thin, 1.0, pit), 0.5, step(vAt.y, -0.01));
  /*
   * The two shades together never go below vTint.a: any darker, and this
   * currency would pass for another (shade.ts).
   */
  float body = mix(1.0, vTint.a, 1.0 - (1.0 - shade) * (1.0 - far));
  vec3 front = tint * body;
  /* A new number warms the months around it for a moment; under a finger the colour stays the key's. */
  front *= 1.0 + 0.45 * vWarm * (1.0 - near);
  float arris = (1.0 - smoothstep(0.7, 1.7, vAt.x - vYear.x)) * step(0.0, vAt.y);
  front = mix(front, mix(tint, vec3(1.0), 0.35) * pool, arris * mix(0.8, 0.25, pit));

  /* Every currency ends in a thin lit lip: in the shade it is what tells two of them apart. */
  front = mix(front, mix(tint, vec3(1.0), 0.30) * mix(1.0, 0.85, shade), 0.75 * seam * (1.0 - smoothstep(0.5, 1.4, up)));
  float rim = (1.0 - smoothstep(1.0, 2.0, up)) * isTop;
  vec3 white = vec3(1.0, 0.97, 0.90);
  vec3 crest = mix(mix(tint, white, 0.85 + vWarm * 0.15) * 1.05, mix(tint, white, 0.25) * vTint.a, pit);
  front = mix(front, crest * mix(1.0, pool, 0.5), rim);

  vec3 upper = mix(tint, white, mix(0.58, 0.46, dark) + vWarm * 0.2) * 1.02;
  upper = mix(upper, mix(tint, white, 0.12) * vTint.a, pit) * pool * (1.0 - vBack * 0.22);
  vec3 side = tint * mix(0.42, 0.30, dark) * mix(1.0, 0.8, vBack);
  /*
   * Not closed yet: the plain colour, the one in the key, inside a light
   * contour. No shade or lamp on it, so the two can be compared.
   */
  float sides = min(vEdge + vWide, vWide - vEdge);
  float foot = vAt.y < 0.0 ? vAt.y - vSpan.x : vAt.y;
  float inset = min(sides, min(foot, mix(1e3, up, isTop)));
  vec3 plain = mix(tint, vec3(1.0), 0.6 * (1.0 - smoothstep(1.0, 1.9, inset)));
  front = mix(front, plain, open);
  /* Without the sun these are the flat colours of the drawing, which the scene takes over from. */
  front = mix(mix(tint, vec3(1.0), rim * 0.4), front, sun);
  upper = mix(mix(tint, vec3(1.0), 0.35), upper, sun);
  side = mix(tint * 0.27, side, sun);

  vec3 colour = front * vFace.x + upper * vFace.y + side * vFace.z;
  float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  vec3 quiet = mix(mix(vec3(grey), colour, 0.75), ground, mix(0.34, 0.36, dark));
  colour = mix(quiet, colour, lit);
  colour = mix(colour, mix(ground, vec3(grey), 0.12), echo);

  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * The air behind the body, lit where the lamp's rays pass over the ridge. Where
 * they do not there is no light, and that is all: the page as it is. Painted
 * dark it was an area on a chart that no month and no key accounts for.
 */
export const AIR_VERTEX = /* glsl */ `
attribute vec4 span;      // px left and right, the edge of the shade at each
uniform vec2 stage;
uniform float zero;
varying vec2 vAt;
varying float vShade;

void main() {
  float across = position.x * 0.5 + 0.5;
  vAt = vec2(mix(span.x, span.y, across), position.y * (stage.y - zero + 14.0) - 14.0);
  vShade = mix(span.z, span.w, across);
  gl_Position = vec4(vec2(vAt.x, zero + vAt.y) / stage * 2.0 - 1.0, 0.99, 1.0);
}
`;

export const AIR_FRAGMENT =
  HAZE +
  /* glsl */ `
uniform float sun;
varying vec2 vAt;
varying float vShade;

void main() {
  /* The ground is lit under all of the body, or its shade would end in a step at the zero line. */
  float edge = vAt.y < 0.0 ? 1.0 : smoothstep(-tall * 0.16, tall * 0.04, vAt.y - vShade);
  float light = edge * haze(vAt) * sun;
  gl_FragColor = vec4(LIGHT * light, light);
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
