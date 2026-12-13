// A compact feedback field stores density in red and signed flow in green/blue.
const vertex = `
attribute vec2 position;
varying vec2 uv;
void main() { uv = position * .5 + .5; gl_Position = vec4(position, 0., 1.); }
`;
const feedback = `
precision mediump float;
varying vec2 uv;
uniform sampler2D previous;
uniform vec2 startPoint, endPoint;
uniform float ink, dt, time;
void main() {
  vec2 aspect = vec2(1.5, 1.);
  vec2 flow = texture2D(previous, uv).gb * 2. - 1.;
  vec2 curl = vec2(sin(uv.y*27.+time), cos(uv.x*32.-time)) * .021;
  vec3 old = texture2D(previous, uv - (flow*.26+curl)*dt).rgb;
  vec2 line = (endPoint-startPoint)*aspect;
  vec2 offset = (uv-startPoint)*aspect;
  float along = clamp(dot(offset,line)/max(dot(line,line),.000001),0.,1.);
  vec2 delta = offset - along*line;
  float ripple = .007*sin(uv.y*88.+time*2.) + .004*cos(uv.x*126.-time);
  float speed = length(line)/max(dt,.008);
  float radius = .049 + min(.07,speed*.026);
  float brush = (1.-smoothstep(radius*.35,radius+ripple,length(delta))) * ink;
  float density = max(max(0.,old.r*exp(-1.35*dt)-.13*dt),brush);
  vec2 impulse = clamp(line/max(dt,.008),-.9,.9);
  vec2 drift = mix((old.gb*2.-1.)*exp(-2.*dt),impulse,brush*.75);
  gl_FragColor = vec4(density, drift*.5+.5, 1.);
}
`;
const plate = `
precision mediump float;
varying vec2 uv;
uniform sampler2D body, study, field;
uniform float scan;
void main() {
  vec3 trace = texture2D(field,uv).rgb;
  float level = max(trace.r,scan);
  float cut = smoothstep(.10,.48,level);
  vec3 base = texture2D(body,uv).rgb;
  vec3 diagram = texture2D(study,uv+(trace.gb-.5)*.002).rgb;
  float edge = smoothstep(.09,.24,level)*(1.-smoothstep(.24,.46,level));
  gl_FragColor = vec4(mix(base,diagram,cut)+vec3(.36,.52,.06)*edge*max(base.g,.035),1.);
}
`;

export function makeInspection(
  canvas: HTMLCanvasElement,
  exterior: HTMLImageElement,
  technical: HTMLImageElement,
) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    depth: false,
    antialias: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) throw new Error("WebGL unavailable");
  const release: (() => void)[] = [];
  const dispose = () => {
    while (release.length) release.pop()?.();
  };
  function program(fragment: string) {
    const p = gl!.createProgram()!;
    release.push(() => gl!.deleteProgram(p));
    for (const [kind, code] of [
      [gl!.VERTEX_SHADER, vertex],
      [gl!.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl!.createShader(kind)!;
      release.push(() => gl!.deleteShader(shader));
      gl!.shaderSource(shader, code);
      gl!.compileShader(shader);
      if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS))
        throw new Error("Inspection shader failed");
      gl!.attachShader(p, shader);
    }
    gl!.bindAttribLocation(p, 0, "position");
    gl!.linkProgram(p);
    if (!gl!.getProgramParameter(p, gl!.LINK_STATUS))
      throw new Error("Inspection shader link failed");
    return p;
  }
  try {
    const brush = program(feedback),
      composite = program(plate);
    const buffer = gl.createBuffer();
    release.push(() => gl.deleteBuffer(buffer));
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    function texture(img?: HTMLImageElement) {
      const t = gl!.createTexture()!;
      release.push(() => gl!.deleteTexture(t));
      gl!.bindTexture(gl!.TEXTURE_2D, t);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
      if (img)
        gl!.texImage2D(
          gl!.TEXTURE_2D,
          0,
          gl!.RGBA,
          gl!.RGBA,
          gl!.UNSIGNED_BYTE,
          img,
        );
      else
        gl!.texImage2D(
          gl!.TEXTURE_2D,
          0,
          gl!.RGBA,
          fieldWidth,
          fieldHeight,
          0,
          gl!.RGBA,
          gl!.UNSIGNED_BYTE,
          null,
        );
      return t;
    }
    const fieldWidth = canvas.clientWidth < 540 ? 192 : 312,
      fieldHeight = (fieldWidth * 2) / 3;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    const body = texture(exterior),
      study = texture(technical);
    const targets = [0, 1].map(() => {
      const tex = texture(),
        fb = gl.createFramebuffer();
      release.push(() => gl.deleteFramebuffer(fb));
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        tex,
        0,
      );
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error("Inspection target unavailable");
      gl.clearColor(0, 0.5, 0.5, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex, fb };
    });
    const loc = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
    const start = loc(brush, "startPoint"),
      end = loc(brush, "endPoint"),
      ink = loc(brush, "ink"),
      dt = loc(brush, "dt"),
      time = loc(brush, "time"),
      scan = loc(composite, "scan");
    gl.useProgram(brush);
    gl.uniform1i(loc(brush, "previous"), 0);
    gl.useProgram(composite);
    for (const [i, n] of ["body", "study", "field"].entries())
      gl.uniform1i(loc(composite, n), i);
    function bind(unit: number, tex: WebGLTexture) {
      gl!.activeTexture(gl!.TEXTURE0 + unit);
      gl!.bindTexture(gl!.TEXTURE_2D, tex);
    }
    let src = 0;
    return {
      dispose,
      draw(
        width: number,
        height: number,
        x0: number,
        y0: number,
        x: number,
        y: number,
        pressure: number,
        step: number,
        now: number,
        inspection: number,
      ) {
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        const dest = 1 - src;
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets[dest].fb);
        gl.viewport(0, 0, fieldWidth, fieldHeight);
        gl.useProgram(brush);
        bind(0, targets[src].tex);
        gl.uniform2f(start, x0, 1 - y0);
        gl.uniform2f(end, x, 1 - y);
        gl.uniform1f(ink, pressure);
        gl.uniform1f(dt, step);
        gl.uniform1f(time, now % 512);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        src = dest;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        gl.useProgram(composite);
        bind(0, body);
        bind(1, study);
        bind(2, targets[src].tex);
        gl.uniform1f(scan, inspection);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
