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
attribute vec3 tint;
attribute vec4 look;      // lit, open, top, echo
attribute vec4 light;     // the edge of the shade at the left and at the right of the month, warmth, light after it
attribute vec3 year;      // px, where its year begins and ends, and how high the month is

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
varying float vGap;
varying float vSpanTop;   // px, the top of the whole month
varying vec2 vYear;
varying vec3 vFace;
varying vec3 vTint;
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
  vGap = light.w;
  vYear = year.xy;
  vSpanTop = year.z;
  vFace = face;
  vTint = tint;
  vLook = look;
  /* The echo of the whole stands at the back of the body, behind the layer taken out. */
  float depth = back * (1.0 - look.w * 0.5) + look.w * 0.5;
  vec2 px = vec2(x, zero + y) + lean * depth;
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
varying float vGap;
varying float vSpanTop;   // px, the top of the whole month
varying vec2 vYear;
varying vec3 vFace;
varying vec3 vTint;
varying vec4 vLook;

void main() {
  float lit = vLook.x;
  float open = vLook.y;
  float isTop = vLook.z;
  float echo = vLook.w;
  float away = (vAt.x - lamp.x) / reach;
  /* Far off, the lamp lights every month alike; close by, those it hangs over. */
  float pool = mix(1.0, mix(0.62, 1.0, exp(-away * away)), near);

  float up = vSpan.y - vAt.y;
  float down = vShade - vAt.y;
  float direct = 1.0 - smoothstep(-1.0, 1.5, down);
  /* Light soaks a little way into the shade, so a body is brightest under its edge. */
  float soak = exp(-max(down, 0.0) / (tall * 0.2));
  float u = clamp((vAt.x - vYear.x) / max(vYear.y - vYear.x, 1.0), 0.0, 1.0);
  float thick = vSpan.y - vSpan.x;
  float seam = smoothstep(3.0, 7.0, thick);

  float body = mix(mix(0.64, 0.60, dark), mix(1.04, 0.98, dark), soak);
  /* A year is one block: lighter on the lamp's side. */
  body *= mix(mix(1.12, 0.90, u), 1.0, near);
  /* A month whose top the lamp does not reach stands in the shade whole: that is the pit. */
  float pit = smoothstep(0.0, tall * 0.10, vShade - vSpanTop);
  body *= mix(1.0, 0.56, pit);
  body = mix(body, 0.8, step(vAt.y, -0.01));
  /* A new number warms the months around it for a moment; under a finger the colour stays the key's. */
  /*
   * Shade deepens a colour rather than only dimming it: dimmed alone, two
   * currencies side by side come closer together than they are in the key.
   */
  vec3 deep = pow(vTint, vec3(1.0 + 0.6 * max(0.0, 1.0 - body)));
  vec3 front = deep * body * pool * (1.0 + 0.45 * vWarm * (1.0 - near));
  float arris = (1.0 - smoothstep(0.7, 1.7, vAt.x - vYear.x)) * step(0.0, vAt.y);
  front = mix(front, mix(vTint, vec3(1.0), 0.35) * pool, arris * mix(0.25, 0.8, direct));
  front *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, 1.2, vAt.y - vSpan.x)) * seam * step(0.5, vSpan.x);

  /* Every currency ends in a thin lit lip: in the shade it is what tells two of them apart. */
  front = mix(front, mix(vTint, vec3(1.0), 0.30) * mix(0.8, 1.0, soak), 0.75 * seam * (1.0 - smoothstep(0.5, 1.4, up)));
  float rim = (1.0 - smoothstep(1.0, 2.0, up)) * isTop;
  vec3 crest = mix(vTint, vec3(1.0, 0.97, 0.90), mix(0.30, 0.85, direct) + vWarm * 0.15);
  crest *= mix(mix(0.92, 0.75, dark), 1.05, direct) * mix(1.0, 0.72, pit);
  front = mix(front, crest * mix(1.0, pool, 0.5), rim);

  vec3 upper = mix(vTint * mix(0.72, 0.5, dark), mix(vTint, vec3(1.0, 0.97, 0.90), mix(0.58, 0.46, dark) + vWarm * 0.2) * 1.02, direct) * pool * mix(1.0, 0.7, pit) * (1.0 - vBack * 0.22);
  vec3 side = vTint * mix(0.5, 0.30, dark) * mix(1.0, 0.8, vBack);
  /* Beside a month with nothing on it a side is half gone, or it would pass for that month. */
  side = mix(side, ground, 0.62 * step(vGap, -1.5e4));
  /*
   * Not closed yet: the plain colour, the one in the key, inside a light
   * contour. No shade or lamp on it, so the two can be compared.
   */
  float sides = min(vEdge + vWide, vWide - vEdge);
  float foot = vAt.y < 0.0 ? vAt.y - vSpan.x : vAt.y;
  float inset = min(sides, min(foot, mix(1e3, up, isTop)));
  vec3 plain = mix(vTint, vec3(1.0), 0.6 * (1.0 - smoothstep(1.0, 1.9, inset)));
  front = mix(front, plain, open);
  front = mix(mix(vTint, vec3(1.0), rim * 0.4), front, sun);

  vec3 colour = front * vFace.x + upper * vFace.y + side * vFace.z;
  float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  vec3 quiet = mix(mix(vec3(grey), colour, 0.75), ground, mix(0.34, 0.36, dark));
  colour = mix(quiet, colour, lit);
  colour = mix(colour, mix(ground, vec3(grey), 0.12), echo);

  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
  /* Between two years there is the lit air behind them, not the side of the earlier one. */
  float gap = vFace.z * step(vAt.y, vGap) * (1.0 - echo);
  vec3 through = mix(linearToOutputTexel(vec4(ground, 1.0)).rgb, LIGHT, haze(vAt) * sun);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, through, gap);
}
`;

/**
 * The air behind the body: lit where the lamp's rays pass over the ridge,
 * darker where a higher month keeps them off. It is what a fall is seen by.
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
  float edge = vAt.y < 0.0 ? 1.0 : smoothstep(-tall * 0.03, tall * 0.03, vAt.y - vShade);
  float light = edge * haze(vAt);
  float shade = (1.0 - edge) * mix(0.24, 0.36, dark);
  vec3 colour = mix(mix(vec3(0.30, 0.34, 0.48), vec3(0.03, 0.03, 0.06), dark), LIGHT, light / max(light + shade, 1e-4));
  float alpha = (light + shade) * sun;
  gl_FragColor = vec4(colour * alpha, alpha);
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
