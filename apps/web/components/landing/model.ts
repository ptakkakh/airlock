import {
  AmbientLight, BufferGeometry, CatmullRomCurve3, CylinderGeometry, LatheGeometry, Vector2,
  DirectionalLight, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial,
  OrthographicCamera, Scene, SphereGeometry, SRGBColorSpace, Texture, TorusGeometry,
  TubeGeometry, Vector3, WebGLRenderer, MathUtils,
} from "three";

// Model space is calibrated in texels of the 1254px front artwork.
// Bake the UVs once in the neutral pose. All parts move in world space afterwards.
function buildKeeper(map: Texture) {
  const rig = new Group();
  const plush = new MeshLambertMaterial({ map, alphaTest: .28 });
  const silver = new MeshPhongMaterial({ map, shininess: 42, specular: 0x777777 });

  function part(geometry: BufferGeometry, material: MeshLambertMaterial | MeshPhongMaterial,
    x: number, y: number, z: number, rx = 0, rz = 0) {
    const mesh = new Mesh(geometry,material);
    mesh.position.set(x,y,z);
    mesh.rotation.set(rx,0,rz);
    mesh.updateMatrix();
    const p = geometry.getAttribute("position"), uv = geometry.getAttribute("uv");
    const v = new Vector3();
    for (let i=0; i<p.count; i++) {
      v.fromBufferAttribute(p,i).applyMatrix4(mesh.matrix);
      uv.setXY(i, .5 + v.x/1254, .5 + v.y/1254);
    }
    rig.add(mesh);
    return mesh;
  }
  const oval = (w:number,h:number,d:number) => new SphereGeometry(1,40,28).scale(w,h,d);
  // Continuous elliptical sections avoid seams across the wool at oblique angles.
  // [height, side radius, depth radius] from the base to the crown.
  const profile = [
    [-600,0,0],[-590,100,86],[-560,170,155],[-529,209,204],[-520,320,215],
    [-492,396,239],[-442,454,268],[-380,490,309],[-353,539,328],
    [-314,574,338],[-249,610,356],[-178,621,378],[-122,610,398],[-69,579,404],
    [-32,534,409],[32,529,411],[78,500,402],[108,465,397],[136,450,397],
    [177,457,419],[221,451,438],[278,420,427],[325,378,408],[358,364,376],
    [406,331,339],[462,274,284],[508,213,219],[550,151,158],[577,90,93],[594,0,0],
  ];
  const shell = new LatheGeometry(profile.map(([y,r])=>new Vector2(r,y)),72);
  const points = shell.getAttribute("position");
  for (let i=0; i<points.count; i++) {
    const [,radius,depth] = profile[i%profile.length];
    points.setZ(i,points.getZ(i)*depth/(radius||1));
  }
  shell.computeVertexNormals();
  part(shell,plush,0,0,0);
  // Embroidered dot inside the knitted chevron, anchored to the front of the brim.
  const stitch = new Mesh(oval(12,12,8),new MeshLambertMaterial({color:0xffffff}));
  stitch.position.set(-2,279,431);
  rig.add(stitch);
  part(new CylinderGeometry(180,180,40,64),silver,-17,-233,412,Math.PI/2);
  part(new TorusGeometry(164,5,8,64),silver,-17,-233,434);
  const hands = [-1,1].map(sign => part(oval(137,105,107),plush,sign*247-12,-260,421,0,sign*.21));

  const face = new Group();
  rig.add(face);
  const onyx = new MeshPhongMaterial({ color:0x0b1020, specular:0x565e75, shininess:65 });
  const glint = new MeshBasicMaterial({ color:0xffffff });
  const eyes = [-1,1].map(sign => {
    const eye = new Group();
    eye.position.set(sign*161,85,407);
    eye.add(new Mesh(oval(20,41,20),onyx));
    const bright = new Mesh(new SphereGeometry(5.5,10,8),glint);
    bright.position.set(6,19,17);
    eye.add(bright);
    face.add(eye);
    return eye;
  });
  const smile = new Mesh(new TubeGeometry(new CatmullRomCurve3([
    new Vector3(-44,11,0), new Vector3(-26,-6,0), new Vector3(0,-12,0),
    new Vector3(26,-6,0), new Vector3(44,11,0),
  ]),18,8,8,false),new MeshBasicMaterial({ color:0x101324 }));
  smile.position.set(0,35,426);
  face.add(smile);

  return { rig, face, eyes, smile, hands };
}

function createModel() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2",{ alpha:true, antialias:true });
  if (!gl) return;
  const renderer = new WebGLRenderer({ canvas, context:gl, alpha:true });
  const scene = new Scene();
  const camera = new OrthographicCamera(-710,710,710,-710,1,4000);
  camera.position.z = 2000;
  const image = new Image();
  const map = new Texture(image);
  map.colorSpace = SRGBColorSpace;
  const {rig,face,eyes,smile,hands} = buildKeeper(map);
  const sun = new DirectionalLight(0xfffaff,.86);
  sun.position.set(4,5,6);
  scene.add(rig,new AmbientLight(0xf8faff,2.52),sun);
  return { canvas, renderer, scene, camera, image, map, rig, face, eyes, smile, hands, sun };
}

// A short handoff lets the next screen reuse the same GL context, shaders and texture.
let parked: ReturnType<typeof createModel>;
let releaseTimer: number | undefined;
export function mount(host: HTMLButtonElement, area: HTMLElement, onReady: () => void) {
  window.clearTimeout(releaseTimer);
  const reused = !!parked;
  const model = parked ?? createModel();
  if (!model) return;
  parked = undefined;
  const { canvas, renderer, scene, camera, image, map, rig, face, eyes, smile, hands, sun } = model;
  const abort = new AbortController();
  const opts = {signal:abort.signal};
  let x=0, y=0, tx=0, ty=0, joy=0, nearby=false, tapped=-3000, lastMove=-3000;
  let frame=0, last=0, started=false, visible=true;
  let quality=1, elapsed=0, samples=0, healthy=0;
  let lift=0, speed=0, tilt=0, spin=0;
  const mobile = matchMedia("(pointer:coarse)").matches;
  // Next hides the outgoing page before unmount. Resizing its drawing buffer
  // to zero would force a GPU sync during the flight, then another on arrival.
  let handoffWidth = reused ? host.clientWidth : 0;
  function size() {
    if (!host.isConnected || area.dataset.leaving === "true") return;
    const width = host.clientWidth;
    if (!width || (width === handoffWidth && quality === 1)) return;
    handoffWidth = 0;
    const native = Math.min(mobile ? 720 : 1024, width * Math.min(devicePixelRatio,1.65));
    const side = Math.ceil(Math.min(native, Math.max(360, native*quality)));
    if (canvas.width !== side) renderer.setSize(side,side,false);
  }
  // Sample sustained frame time, not individual stalls. Recover resolution slowly.
  function adapt(dt:number) {
    if (dt>200) return;
    elapsed+=dt;
    samples++;
    if (elapsed<1000) return;
    const fps=samples*1000/elapsed;
    samples=elapsed=0;
    healthy=fps>=58 ? healthy+1 : 0;
    if (fps<53 && quality>.5) {
      quality=Math.max(.5,quality-.15);
      size();
    } else if (healthy>=8 && quality<1) {
      healthy=0;
      quality=Math.min(1,quality+.1);
      size();
    }
  }
  const observer = new ResizeObserver(size);
  observer.observe(host);
  const clamp = (n:number) => MathUtils.clamp(n,-1,1);
  let pointer:PointerEvent|null=null;
  function point(e:PointerEvent) {
    pointer=e;
  }
  function track(e:PointerEvent) {
    const r=host.getBoundingClientRect();
    tx=clamp((e.clientX-r.left)/r.width*2-1);
    ty=clamp(1-(e.clientY-r.top)/r.height*2);
    nearby=tx*tx+ty*ty<.79;
    lastMove=performance.now();
  }
  area.addEventListener("pointermove",point,opts);
  area.addEventListener("pointerdown",point,opts);
  area.addEventListener("pointerleave",()=>{ pointer=null; nearby=false; lastMove=-3000; },opts);
  host.addEventListener("click",()=>{
    tapped=performance.now();
    // Impulses change momentum, never position. Repeated taps keep the current pose.
    speed=Math.min(830,speed+760);
    spin=MathUtils.clamp(spin+(x<0 ? 1.25 : -1.25),-1.6,1.6);
  },opts);
  function spring(dt:number) {
    // Integrate in short steps so a delayed frame cannot destabilise the springs.
    let remaining=Math.min(dt,80)/1000;
    while (remaining>0) {
      const step=Math.min(remaining,1/120);
      speed-=step*(102*lift+10*speed);
      lift+=step*speed;
      spin-=step*(72*tilt+9*spin);
      tilt+=step*spin;
      remaining-=step;
    }
  }
  let firstFrame = true;
  let wakeTime = 0;
  function tick(now:number) {
    frame=requestAnimationFrame(tick);
    if (area.dataset.leaving === "true") { last=0; return; }
    const dt=last ? now-last : 1000/60;
    if (last) adapt(dt);
    if (pointer) { track(pointer); pointer=null; }
    last=now;
    spring(dt);
    if (firstFrame) wakeTime=now;
    const t=(now-wakeTime)*.001, follow=now-lastMove<2500;
    const awake=MathUtils.smoothstep(t,0,.42);
    const happy=(nearby && follow) || now-tapped<950 || host.matches(":focus-visible");
    const smooth=1-Math.exp(-dt/145);
    x+=((follow ? tx : Math.sin(t*1.17)*.24)-x)*smooth;
    y+=((follow ? ty : Math.cos(t*.74)*.21)-y)*smooth;
    joy+=((happy ? 1:0)-joy)*smooth;
    rig.rotation.set(-y*.07*awake+lift*.001, x*.125*awake, -.078-x*.055*awake+Math.sin(t*1.24)*.027+tilt);
    rig.position.set(8*Math.sin(t*.92),19*Math.sin(t*1.52)+lift,0);
    face.position.set(x*21*awake,y*16*awake,0);
    const blink=Math.min(1,Math.abs((t+Math.sin(t*.52)*.64)%4.4-3.5)*10);
    for(const eye of eyes) eye.scale.y=(.08+.92*blink)*(1-.18*joy);
    smile.scale.set(1+.34*joy,1+.63*joy,1);
    smile.position.y=35+joy*6;
    hands.forEach((hand,i)=>{ hand.position.y=-260+joy*14+Math.sin(t*2+i)*3; });
    sun.position.x=4+Math.sin(t*.8)*2;
    renderer.render(scene,camera);
    if (firstFrame) {
      firstFrame=false;
      host.dataset.ready="";
      onReady();
    }
  }
  function resume() {
    cancelAnimationFrame(frame);
    if (!document.hidden && visible && started) { last=0; frame=requestAnimationFrame(tick); }
  }
  const viewport=new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting;
    resume();
  });
  viewport.observe(host);
  document.addEventListener("visibilitychange",resume,opts);
  canvas.addEventListener("webglcontextlost",()=>{ started=false; resume(); delete host.dataset.ready; onReady(); },opts);
  canvas.addEventListener("webglcontextrestored",()=>{ firstFrame=true; started=true; resume(); },opts);
  function attach() {
    host.append(canvas);
    size();
    started=true;
    resume();
  }
  if (image.complete && image.naturalWidth) attach();
  else {
    image.onerror=onReady;
    image.onload=()=>{ map.needsUpdate=true; attach(); };
    image.src="/landing/keeper.webp";
  }
  return () => {
    abort.abort();
    observer.disconnect();
    viewport.disconnect();
    cancelAnimationFrame(frame);
    delete host.dataset.ready;
    canvas.remove();
    image.onload=image.onerror=null;
    const dispose = () => {
      rig.traverse(m=>{ if(m instanceof Mesh){ m.geometry.dispose(); m.material.dispose(); } });
      map.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    };
    if (!started || parked) return dispose();
    parked = model;
    releaseTimer = window.setTimeout(() => {
      if (parked !== model) return;
      parked = undefined;
      dispose();
    }, 1800);
  };
}
