/** One triangle over the whole canvas: everything is made in the fragment. */
export const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID % 2 * 4 - 1, gl_VertexID / 2 * 4 - 1), 0, 1);
}`;

/**
 * The glass and what is in it, seen from a little above. Everything is in CSS
 * px of the figure from its bottom left corner, the same as in the flat drawing
 * (`ui/vessel-geometry.ts`), so the one takes the place of the other unseen.
 */
export const FRAGMENT = `#version 300 es
precision highp float;
out vec4 ink;
uniform vec2 uSize;    // the figure
uniform float uRatio;  // device px in one of its px
uniform vec4 uGlass;   // middle, half width, bottom, depth
uniform float uFlat;   // half the height of the ellipses
uniform float uLevel;
uniform float uCharges;
uniform float uTime;
uniform float uStir;
uniform float uJet;
uniform float uDark;
uniform float uWave[33];
uniform vec3 uWater;
uniform vec3 uAhead;

float wave(float x) {
  float f = clamp(x, 0., 1.) * 31.999;
  int i = int(f);
  float t = fract(f);
  return mix(uWave[i], uWave[i + 1], t * t * (3. - 2. * t));
}
void over(inout vec4 d, vec3 c, float a) {
  a = clamp(a, 0., 1.);
  d = vec4(c * a, a) + d * (1. - a);
}

void main() {
  vec2 p = gl_FragCoord.xy / uRatio;
  float cx = uGlass.x, half_ = uGlass.y, bottom = uGlass.z, depth = uGlass.w;
  float u = (p.x - cx) / half_, au = abs(u);
  vec4 d = vec4(0);

  // The light that comes through onto the table, in the colour of what is inside.
  vec3 through = uLevel > 1.
    ? mix(uAhead, uWater, clamp((uLevel - uCharges) / depth * 1.4 + .15, 0., 1.))
    : mix(vec3(.55), vec3(.36, .38, .5), uDark);
  vec2 g = (p - vec2(cx + 5., bottom - uFlat - 7.)) / vec2(half_ * 1.12, 10.);
  float edge = smoothstep(0., 9., p.y) * smoothstep(0., 14., p.x) * smoothstep(0., 14., uSize.x - p.x);
  over(d, mix(through * .45, through * 1.05, uDark), exp(-dot(g, g) * 2.2) * edge * mix(.34, .5, uDark));

  vec3 glass = mix(vec3(.33, .38, .55), vec3(.86, .9, 1.), uDark);
  float inside = smoothstep(1., 1. - 1.6 / half_, au);
  if (au < 1.) {
    float e = sqrt(max(0., 1. - u * u));
    float w = wave(u * .5 + .5);
    float floor_ = bottom - uFlat * e;
    float rimBack = bottom + depth + uFlat * e, rimFront = bottom + depth - uFlat * e;
    float front = bottom + uLevel - uFlat * e + w;
    float back = bottom + uLevel + uFlat * e + wave(.5 - u * .5) * .6;
    float aheadFront = min(bottom + uCharges - uFlat * e + w * .22, front);
    float aheadBack = bottom + uCharges + uFlat * e + w * .15;
    over(d, glass, inside * step(floor_, p.y) * step(p.y, rimBack) * (.045 + .2 * pow(au, 9.)));

    if (uLevel > .6 && p.y > floor_ && p.y < front) {
      float down = front - p.y;
      bool low = uCharges > .5 && p.y < aheadFront;
      vec3 k = low ? uAhead : uWater;
      float round_ = .6 + .52 * pow(e, .8) - .16 * u;
      vec3 c = k * round_;
      c += k * .42 * exp(-(low ? aheadFront - p.y : down) / 34.) * e;
      float s = sin(p.x * .07 + sin(p.y * .05 + uTime) * 1.5 + uTime * .8)
        * sin(p.x * .04 - p.y * .06 - uTime * .7);
      c += k * .4 * pow(abs(s), 4.) * exp(-down / 110.) * e;
      if (uCharges > .5 && !low && p.y < aheadBack)
        c = mix(c, uAhead * round_ * 1.15, .5 * smoothstep(0., 2., aheadBack - p.y));
      c += vec3(.75, .8, 1.) * .55 * smoothstep(1.7, 0., abs(p.y - aheadFront)) * step(1., uCharges);
      c += mix(k, vec3(1), .35) * .5 * exp(-(p.y - floor_) / 9.) * pow(e, 1.5);
      c = mix(c, k * .42, .5 * pow(au, 7.));
      c = mix(c, vec3(1), .72 * smoothstep(1.8, 0., down));
      // Bubbles, there only while it is stirred.
      float air = 0.;
      for (int i = 0; i < 11; i++) {
        float q = float(i);
        vec2 at = vec2(
          cx + (fract(sin(q * 12.9) * 43758.5) * 2. - 1.) * half_ * .82,
          bottom + fract(sin(q * 78.2) * 43758.5 + uTime * .1 * (1. + fract(q * .37)))
            * max(uLevel - uFlat - 4., 0.));
        air += smoothstep(.9, 0., abs(length(p - at) - 1.2 - fract(q * .61) * 1.8));
      }
      c += air * .34 * min(1., uStir);
      over(d, min(c, vec3(1)), inside * .985);
    } else if (uLevel > .6 && p.y >= front && p.y < back) {
      float r = (p.y - front) / max(back - front, .01);
      vec3 c = mix(uWater * 1.32 + .1, uWater * .86, r);
      c += .3 * smoothstep(.34, 0., abs(r - .42 + u * .2))
        * pow(.5 + .5 * sin(p.x * .09 + uTime * 1.4 + r * 3.), 3.);
      c = mix(c, vec3(1), .55 * smoothstep(1.4, 0., back - p.y));
      over(d, min(c, vec3(1)), inside * .96);
    }

    if (uJet > .001 && p.y > bottom + uLevel && p.y < rimBack + 16.) {
      float x = p.x - cx - sin(p.y * .045 + uTime * 8.) * 1.3;
      float wide = mix(2.2, 4.6, uJet) + sin(p.y * .12 + uTime * 17.) * .8;
      over(d, mix(uWater * 1.2, vec3(1), .55 * smoothstep(1.6, 0., abs(x + 1.2))),
        smoothstep(wide, wide - 1.4, abs(x)) * uJet * .95);
    }

    // The window on the glass, its rim and its foot.
    float shine = exp(-pow((u + .7) / .055, 2.)) * .5 + exp(-pow((u + .52) / .02, 2.)) * .22
      + exp(-pow((u - .83) / .035, 2.)) * .26;
    over(d, vec3(1), inside * shine * smoothstep(floor_, floor_ + 26., p.y)
      * smoothstep(rimFront, rimFront - 22., p.y) * mix(.75, .62, uDark));
    over(d, glass, smoothstep(1.5, .3, abs(p.y - rimBack)) * .55
      + smoothstep(1.7, .3, abs(p.y - rimFront)) * .95);
    float foot = step(p.y, floor_) * smoothstep(floor_ - 7.6, floor_ - 6.6, p.y);
    over(d, mix(through, glass, .45) * (.75 + .5 * e), inside * foot * .8);
    over(d, vec3(1), inside * smoothstep(1.4, .2, abs(p.y - floor_ + 6.2)) * .4 * e);
  }
  over(d, glass, smoothstep(1.7, .4, abs(au - 1.) * half_)
    * step(bottom - 6., p.y) * step(p.y, bottom + depth) * .62);
  ink = d;
}`;
