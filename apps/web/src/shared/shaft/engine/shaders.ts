/**
 * One material for the whole body: turned, anodised metal in a photo studio.
 *
 * The studio is written into the shader instead of an environment map, because
 * the map would be a download and a prefiltering pass of tens of milliseconds
 * on a phone, and there is only one shape here to light. A turned surface keeps
 * fine circular grooves, and they are what the two highlights come from: on the
 * rim a band running the length of the body, on a face the bow tie that turns
 * with the light.
 */

export const DISC_VERTEX = /* glsl */ `
attribute vec4 profile;   // side (-1 back, 1 front), axial inset, radial inset, 1 at the bore
attribute vec2 lean;      // the normal: along the axis, away from it
attribute vec4 place;     // x, half thickness, radius, turn
attribute vec3 tint;
attribute vec4 look;      // lit, glow, knurled, shaft

uniform float bevel;
uniform float bore;
uniform float axisY;

varying vec3 vNormal;
varying vec3 vAround;
varying vec2 vFace;       // radius here / radius of the disc, angle on the disc
varying vec3 vTint;
varying vec4 vLook;
varying float vX;
varying float vOnFace;
varying float vRadius;

void main() {
  float cut = min(bevel, min(place.y * 0.6, place.z * 0.4));
  float radius = mix(place.z - profile.z * cut, min(bore, place.z), profile.w);
  float x = place.x + profile.x * (place.y - profile.y * cut);
  float turn = place.w;
  vec2 dir = vec2(
    position.y * cos(turn) - position.z * sin(turn),
    position.y * sin(turn) + position.z * cos(turn)
  );
  vec3 at = vec3(x, axisY + radius * dir.x, radius * dir.y);

  vNormal = normalize(normalMatrix * vec3(lean.x, lean.y * dir.x, lean.y * dir.y));
  vAround = normalize(normalMatrix * vec3(0.0, -dir.y, dir.x));
  vFace = vec2(radius, atan(position.z, position.y));
  vRadius = place.z;
  vOnFace = abs(lean.x);
  vTint = tint;
  vLook = look;
  vX = x;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.0);
}
`;

export const DISC_FRAGMENT = /* glsl */ `
uniform vec2 light;       // where the lamp is: along the body in px, height -1..1
uniform float reach;      // how far along the body its pool falls, px
uniform float dark;       // 0 in the light theme, 1 in the dark one
uniform vec3 steel;
uniform vec3 ground;      // what the body stands before; the discs not being read fall back into it
uniform vec3 glowTint;

varying vec3 vNormal;
varying vec3 vAround;
varying vec2 vFace;
varying vec3 vTint;
varying vec4 vLook;
varying float vX;
varying float vOnFace;
varying float vRadius;

float band(float v, float from, float to, float soft) {
  return smoothstep(from - soft, from + soft, v) * (1.0 - smoothstep(to - soft, to + soft, v));
}

/* The room: a wide lamp overhead, a strip behind, and the table throwing light back. */
float studio(vec3 r) {
  float room = mix(
    mix(0.30, 0.62, smoothstep(-0.9, 0.5, r.y)),
    mix(0.05, 0.26, smoothstep(-0.7, 0.7, r.y)),
    dark
  );
  float lamp = band(r.y, 0.42 + light.y * 0.12, 0.82 + light.y * 0.12, 0.10) * mix(0.62, 0.92, dark);
  float strip = band(r.y, -0.52, -0.34, 0.07) * mix(0.16, 0.24, dark);
  float table = smoothstep(-0.55, -1.0, r.y) * mix(0.34, 0.05, dark);
  return room + lamp + strip + table;
}

void main() {
  float lit = vLook.x;
  float glow = vLook.y;
  float isShaft = vLook.w;
  vec3 n = normalize(vNormal);
  vec3 around = normalize(vAround);

  /* The coin edge: teeth across the rim, faded out before they get finer than a pixel. */
  float teeth = floor(vRadius * 0.9);
  float phase = vFace.y * teeth;
  float fine = 1.0 - smoothstep(0.9, 2.6, fwidth(phase));
  n = normalize(n + around * sin(phase) * 0.55 * vLook.z * fine * (1.0 - vOnFace));

  vec3 view = vec3(0.0, 0.0, 1.0);
  vec3 r = reflect(-view, n);
  float pool = exp(-pow((vX - light.x) / reach, 2.0));

  /* Rim: the room as the grooves smear it. */
  float room = studio(r);

  /* Face: two bow ties, one from the lamp, one from the strip across from it. */
  vec3 lamp = normalize(vec3(-0.35 + 0.5 * light.x / reach * 0.2, 0.85 + light.y * 0.4, 0.75));
  vec3 strip = normalize(vec3(0.9, -0.15, 0.35));
  float a1 = dot(around, normalize(lamp + view));
  float a2 = dot(around, normalize(strip + view));
  float tie = pow(max(0.0, 1.0 - a1 * a1), 26.0) * 0.95 + pow(max(0.0, 1.0 - a2 * a2), 60.0) * 0.35;
  float grooves = vFace.x * 2.1;
  float groove = sin(grooves) * (1.0 - smoothstep(0.7, 2.4, fwidth(grooves)));
  float faceLight = mix(mix(0.46, 0.13, dark), 1.0, tie) * (1.0 + groove * 0.05);
  /* A shallow step round the face, the way a turned blank has one. */
  float step1 = band(vFace.x / vRadius, 0.80, 0.835, 0.008);
  faceLight *= 1.0 - step1 * 0.35;

  float onFace = smoothstep(0.75, 0.98, vOnFace);
  float shine = mix(room, faceLight, onFace) * mix(0.86, 1.22, pool);

  vec3 metal = mix(vTint, steel, isShaft);
  /* An anodised colour keeps its hue in the shade and gives it up in the highlight. */
  vec3 body = metal * (0.34 + 1.05 * shine);
  float hot = smoothstep(0.82, 1.5, shine);
  vec3 colour = mix(body, mix(metal, vec3(1.0), 0.78) * (0.55 + 0.55 * shine), hot * 0.72);

  /* The ones not being read fall back into the room, still in their own hue. */
  float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  vec3 quiet = mix(mix(vec3(grey), colour, 0.45), ground, 0.52);
  colour = mix(quiet, colour, mix(lit, 1.0, isShaft));

  /* It takes the colour over instead of adding to it: blue on green would come out a third colour. */
  colour = mix(colour, glowTint * (0.75 + 1.4 * shine), glow * 0.9);

  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
}
`;

/** What the body does to the table: shade in the light theme, a spill of its colour in the dark. */
export const FLOOR_VERTEX = /* glsl */ `
attribute vec4 place;
attribute vec3 tint;
attribute vec4 look;

uniform float floorY;
uniform float spread;

varying vec2 vAt;
varying float vHalf;
varying float vRadius;
varying vec3 vTint;
varying float vLit;
varying float vGlow;

void main() {
  float hx = place.y + spread;
  float hz = place.z * 1.15 + spread;
  vAt = vec2(position.x * hx, position.z * hz);
  vHalf = place.y;
  vRadius = place.z;
  vTint = tint;
  vLit = look.x;
  vGlow = look.y;
  gl_Position = projectionMatrix * modelViewMatrix
    * vec4(place.x + vAt.x, floorY, vAt.y + place.z * 0.18, 1.0);
}
`;

export const FLOOR_FRAGMENT = /* glsl */ `
uniform float spread;
uniform float spill;      // 1 where the ground is too dark to take a shadow and takes the colour instead
uniform vec3 glowTint;

varying vec2 vAt;
varying float vHalf;
varying float vRadius;
varying vec3 vTint;
varying float vLit;
varying float vGlow;

void main() {
  float soft = spread * 0.8;
  float along = smoothstep(-vHalf - soft, -vHalf + soft, vAt.x)
    * (1.0 - smoothstep(vHalf - soft, vHalf + soft, vAt.x));
  float z = vAt.y / (vRadius * 0.62 + spread * 0.35);
  float across = exp(-z * z * 1.6);
  float amount = along * across;

  vec3 shade = mix(vec3(0.030, 0.034, 0.075), vTint * 0.32, 0.55);
  vec3 thrown = vTint * 0.9 + glowTint * vGlow;
  float alpha = amount * mix(0.42, 0.34, spill) * mix(0.6, 1.0, vLit);
  vec3 colour = mix(shade, thrown, spill);

  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha);
}
`;
