import './style.css';

const canvas = document.querySelector('#renderCanvas');
const gl = canvas.getContext('webgl2');

if (!gl) {
  document.body.innerHTML = '<h2>WebGL 2 is not supported by this browser.</h2>';
  throw new Error('WebGL 2 unavailable');
}

const vertexShaderSource = `#version 300 es
in vec2 position;

void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const fragmentShaderSource = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uYaw;
uniform float uPitch;
uniform float uZoom;
uniform float uTime;

out vec4 outColor;

const float PI = 3.14159265359;
const float EPSILON = 0.001;

struct Hit {
  float t;
  vec3 point;
  vec3 normal;
  vec3 color;
  float reflectivity;
  float roughness;
  int matType;
  int sphereIndex;
};

bool intersectSphere(
  vec3 ro, vec3 rd, vec3 center, float radius,
  out float t, out vec3 normal
) {
  vec3 oc = ro - center;
  float a = dot(rd, rd);
  float b = 2.0 * dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float discriminant = b * b - 4.0 * a * c;

  if (discriminant < 0.0) return false;

  float root = sqrt(discriminant);
  float nearT = (-b - root) / (2.0 * a);
  float farT = (-b + root) / (2.0 * a);

  t = nearT > EPSILON ? nearT : farT;
  if (t <= EPSILON) return false;

  normal = normalize(ro + rd * t - center);
  return true;
}

bool intersectSphereBoth(
  vec3 ro, vec3 rd, vec3 center, float radius,
  out float tNear, out float tFar
) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return false;
  float root = sqrt(disc);
  tNear = -b - root;
  tFar = -b + root;
  return tFar > EPSILON;
}

void getSphereCenters(out vec3 centers[3]) {
  centers[0] = vec3(-1.12, -0.32 + sin(uTime * 1.5) * 0.08, 0.15);
  centers[1] = vec3(0.0, -0.10 + cos(uTime * 1.2) * 0.08, -1.15);
  centers[2] = vec3(1.12, -0.34 + sin(uTime * 1.8 + 1.0) * 0.08, 0.25);
}

bool traceScene(vec3 ro, vec3 rd, int ignoreSphere, out Hit hit) {
  hit.t = 1e20;
  bool found = false;

  vec3 centers[3];
  getSphereCenters(centers);

  vec3 colors[3] = vec3[3](
    vec3(0.82, 0.92, 0.98),
    vec3(0.96, 0.18, 0.24),
    vec3(0.92, 0.98, 1.00)
  );

  float reflectivities[3] = float[3](0.85, 0.32, 0.15);
  float shininess[3] = float[3](180.0, 56.0, 220.0);
  int matTypes[3] = int[3](1, 0, 2);

  for (int i = 0; i < 3; i++) {
    if (i == ignoreSphere) continue;
    float t;
    vec3 normal;

    if (intersectSphere(ro, rd, centers[i], 0.78, t, normal)) {
      if (t < hit.t) {
        hit.t = t;
        hit.point = ro + rd * t;
        hit.normal = normal;
        hit.color = colors[i];
        hit.reflectivity = reflectivities[i];
        hit.roughness = shininess[i];
        hit.matType = matTypes[i];
        hit.sphereIndex = i;
        found = true;
      }
    }
  }

  // Infinite black-and-white checkerboard plane at y = -1.25
  if (abs(rd.y) > 0.0001) {
    float t = (-1.25 - ro.y) / rd.y;

    if (t > EPSILON && t < hit.t) {
      hit.t = t;
      hit.point = ro + rd * t;
      hit.normal = vec3(0.0, 1.0, 0.0);

      vec2 grid = hit.point.xz * 1.15;
      float checker = mod(floor(grid.x) + floor(grid.y), 2.0);
      float fade = exp(-hit.t * 0.032);
      checker = mix(0.5, checker, fade);

      vec3 darkTile = vec3(0.01, 0.01, 0.01);
      vec3 lightTile = vec3(1.0, 1.0, 1.0);
      hit.color = mix(darkTile, lightTile, checker);

      hit.reflectivity = 0.08 * fade;
      hit.roughness = 48.0;
      hit.matType = 3;
      hit.sphereIndex = -1;
      found = true;
    }
  }

  return found;
}
vec3 getLightDir() {
  return normalize(vec3(-0.62, 0.88, 0.55));
}

vec3 getSkyColor(vec3 rd) {
  vec3 lightDir = getLightDir();
  float sky = clamp(rd.y, 0.0, 1.0);

  vec3 horizon = vec3(0.12, 0.25, 0.36);
  vec3 zenith = vec3(0.015, 0.03, 0.06);
  vec3 skyCol = mix(horizon, zenith, pow(sky, 0.65));

  float sunAmount = max(dot(rd, lightDir), 0.0);
  skyCol += vec3(0.45, 0.55, 0.65) * pow(sunAmount, 8.0);
  skyCol += vec3(1.3, 1.2, 1.0) * smoothstep(0.995, 0.9995, sunAmount);

  return skyCol;
}

vec3 calcShadowAndCaustics(vec3 point, vec3 lightDir) {
  vec3 origin = point + lightDir * 0.005;
  vec3 centers[3];
  getSphereCenters(centers);

  float shade = 1.0;
  vec3 caustic = vec3(0.0);

  for (int i = 0; i < 3; i++) {
    vec3 oc = origin - centers[i];
    float b = dot(oc, lightDir);
    if (b < 0.0) {
      float c = dot(oc, oc) - (0.78 * 0.78);
      float h = b * b - c;

      if (i == 2) {
        if (h > 0.0) {
          float distFromRayAxis = sqrt(max(c - b * b, 0.0)) / 0.78;
          float focus = pow(max(0.0, 1.0 - distFromRayAxis), 3.0);
          caustic += vec3(0.85, 0.95, 1.15) * focus * 1.15;
          shade = min(shade, 0.65 + 0.35 * focus);
        }
      } else {
        if (h > 0.0) {
          return vec3(0.18);
        }
        float distToEdge = sqrt(max(c - b * b, 0.0)) - 0.78;
        shade = min(shade, smoothstep(0.0, 0.18, distToEdge) * 0.82 + 0.18);
      }
    }
  }

  return vec3(shade) + caustic;
}

vec3 shadeOpaqueHit(Hit hit, vec3 ro) {
  vec3 lightDir = getLightDir();
  vec3 viewDir = normalize(ro - hit.point);

  float diffuse = max(dot(hit.normal, lightDir), 0.0);
  vec3 shadowCaustic = calcShadowAndCaustics(hit.point, lightDir);

  vec3 halfDir = normalize(lightDir + viewDir);
  float specular = pow(max(dot(hit.normal, halfDir), 0.0), hit.roughness);

  vec3 skyAmbient = vec3(0.28, 0.28, 0.28) * (0.5 + 0.5 * hit.normal.y);
  vec3 groundBounce = vec3(0.10, 0.10, 0.10) * (0.5 - 0.5 * hit.normal.y);
  vec3 ambient = skyAmbient + groundBounce;

  vec3 lighting = hit.color * (ambient + diffuse * shadowCaustic * 0.95);
  lighting += vec3(1.0, 0.98, 0.94) * specular * shadowCaustic * (hit.reflectivity + 0.25);

  float fog = 1.0 - exp(-hit.t * 0.022);
  return mix(lighting, vec3(0.03, 0.055, 0.085), fog);
}

vec3 traceRefractedChannel(vec3 entryPoint, vec3 entryNormal, vec3 rd, vec3 center, float ior) {
  vec3 insideDir = refract(rd, entryNormal, 1.0 / ior);
  if (length(insideDir) < 0.001) {
    insideDir = reflect(rd, entryNormal);
  }

  float tNear, tFar;
  vec3 exitPoint = entryPoint + insideDir * 1.4;
  vec3 exitDir = insideDir;

  if (intersectSphereBoth(entryPoint + insideDir * 0.01, insideDir, center, 0.78, tNear, tFar)) {
    exitPoint = entryPoint + insideDir * (tFar + 0.01);
    vec3 exitNormal = normalize(exitPoint - center);
    vec3 refractedOut = refract(insideDir, -exitNormal, ior);
    if (length(refractedOut) < 0.001) {
      exitDir = reflect(insideDir, -exitNormal);
    } else {
      exitDir = refractedOut;
    }
  }

  Hit behindHit;
  if (traceScene(exitPoint + exitDir * 0.005, exitDir, 2, behindHit)) {
    return shadeOpaqueHit(behindHit, exitPoint);
  }
  return getSkyColor(exitDir);
}

vec3 shadeGlassSphere(Hit hit, vec3 ro, vec3 rd) {
  vec3 centers[3];
  getSphereCenters(centers);
  vec3 center = centers[2];

  vec3 viewDir = normalize(ro - hit.point);
  float f0 = 0.04;
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(hit.normal, viewDir), 0.0), 4.0);

  float r = traceRefractedChannel(hit.point, hit.normal, rd, center, 1.48).r;
  float g = traceRefractedChannel(hit.point, hit.normal, rd, center, 1.52).g;
  float b = traceRefractedChannel(hit.point, hit.normal, rd, center, 1.56).b;
  vec3 refractedColor = vec3(r, g, b) * vec3(0.95, 0.99, 1.02);

  vec3 reflDir = reflect(rd, hit.normal);
  Hit reflHit;
  vec3 reflectedColor;
  if (traceScene(hit.point + hit.normal * 0.005, reflDir, 2, reflHit)) {
    reflectedColor = shadeOpaqueHit(reflHit, hit.point);
  } else {
    reflectedColor = getSkyColor(reflDir);
  }

  vec3 lightDir = getLightDir();
  vec3 halfDir = normalize(lightDir + viewDir);
  float specular = pow(max(dot(hit.normal, halfDir), 0.0), 240.0) * 1.8;

  return mix(refractedColor, reflectedColor, fresnel) + vec3(1.0) * specular;
}

vec3 renderScene(vec3 ro, vec3 rd) {
  vec3 finalColor = vec3(0.0);
  vec3 throughput = vec3(1.0);
  vec3 currentRo = ro;
  vec3 currentRd = rd;

  for (int bounce = 0; bounce < 3; bounce++) {
    Hit hit;

    if (!traceScene(currentRo, currentRd, -1, hit)) {
      finalColor += throughput * getSkyColor(currentRd);
      break;
    }

    if (hit.matType == 2) {
      finalColor += throughput * shadeGlassSphere(hit, currentRo, currentRd);
      break;
    }

    vec3 viewDir = normalize(currentRo - hit.point);
    float fresnel = pow(1.0 - max(dot(hit.normal, viewDir), 0.0), 3.5);
    float dynamicReflect = mix(hit.reflectivity, 0.94, fresnel * 0.65);

    vec3 localColor = shadeOpaqueHit(hit, currentRo);
    finalColor += throughput * localColor * (1.0 - dynamicReflect);

    throughput *= dynamicReflect;
    if (length(throughput) < 0.02) break;

    currentRo = hit.point + hit.normal * 0.005;
    currentRd = reflect(currentRd, hit.normal);
  }

  return finalColor;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) /
            uResolution.y;

  float cp = cos(uPitch);
  float sp = sin(uPitch);

  vec3 ro = vec3(
    uZoom * cp * sin(uYaw),
    uZoom * sp,
    uZoom * cp * cos(uYaw)
  );

  vec3 target = vec3(0.0, -0.25, -0.2);
  vec3 forward = normalize(target - ro);
  vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, forward);

  float fov = 0.72;

  vec3 rd = normalize(
    forward + uv.x * right * fov + uv.y * up * fov
  );

  vec3 color = renderScene(ro, rd);

  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));

  vec2 screenUV = gl_FragCoord.xy / uResolution;
  float vignette = 1.0 - 0.22 * dot(screenUV - 0.5, screenUV - 0.5);
  color *= vignette;

  outColor = vec4(color, 1.0);
}
`;

function compileShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const error = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(error);
  }

  return shader;
}

function createProgram(vertexSource, fragmentSource) {
  const vertex = compileShader(gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl.FRAGMENT_SHADER, fragmentSource);

  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }

  return program;
}

const program = createProgram(
  vertexShaderSource,
  fragmentShaderSource
);

gl.useProgram(program);

const vertices = new Float32Array([
  -1, -1,
   1, -1,
  -1,  1,
  -1,  1,
   1, -1,
   1,  1
]);

const vao = gl.createVertexArray();
gl.bindVertexArray(vao);

const buffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

const positionLocation = gl.getAttribLocation(program, 'position');

gl.enableVertexAttribArray(positionLocation);
gl.vertexAttribPointer(
  positionLocation, 2, gl.FLOAT, false, 0, 0
);

const uniforms = {
  resolution: gl.getUniformLocation(program, 'uResolution'),
  yaw: gl.getUniformLocation(program, 'uYaw'),
  pitch: gl.getUniformLocation(program, 'uPitch'),
  zoom: gl.getUniformLocation(program, 'uZoom'),
  time: gl.getUniformLocation(program, 'uTime')
};

let yaw = 0.7;
let pitch = 0.25;
let zoom = 6.0;

let dragging = false;
let previousX = 0;
let previousY = 0;

canvas.addEventListener('pointerdown', (event) => {
  dragging = true;
  previousX = event.clientX;
  previousY = event.clientY;
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  if (!dragging) return;

  const dx = event.clientX - previousX;
  const dy = event.clientY - previousY;

  yaw -= dx * 0.006;
  pitch = Math.max(-1.52, Math.min(1.52, pitch + dy * 0.006));

  previousX = event.clientX;
  previousY = event.clientY;
});

canvas.addEventListener('pointerup', () => {
  dragging = false;
});

canvas.addEventListener('pointercancel', () => {
  dragging = false;
});

canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  zoom = Math.max(3.2, Math.min(11.0, zoom + event.deltaY * 0.008));
}, { passive: false });

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const width = Math.floor(canvas.clientWidth * dpr);
  const height = Math.floor(canvas.clientHeight * dpr);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  gl.viewport(0, 0, width, height);
}

function render(time) {
  resizeCanvas();

  gl.useProgram(program);
  gl.bindVertexArray(vao);

  gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
  gl.uniform1f(uniforms.yaw, yaw);
  gl.uniform1f(uniforms.pitch, pitch);
  gl.uniform1f(uniforms.zoom, zoom);
  gl.uniform1f(uniforms.time, time * 0.001);

  gl.drawArrays(gl.TRIANGLES, 0, 6);

  requestAnimationFrame(render);
}

requestAnimationFrame(render);

console.log('RayTrace Studio: WebGL 2 Optical Raytracer initialized.');
