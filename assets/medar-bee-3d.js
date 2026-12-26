/* Medar 3D Honeybee Ambient Overlay (Three.js r128 procedural PBR Apis mellifera) */
(() => {
  'use strict';
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  if (document.getElementById('medar-bees-3d-canvas')) return;
  if (window.matchMedia?.('(max-width: 767px)').matches) return;

  function loadThree(cb) {
    if (window.THREE && window.THREE.WebGLRenderer) { cb(window.THREE); return; }
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => { if (window.THREE && window.THREE.WebGLRenderer) cb(window.THREE); };
    s.onerror = () => {}; // Keep 2D SVG fallback silently
    document.head.appendChild(s);
  }

  function boot(THREE) {
    let renderer;
    const canvas = document.createElement('canvas');
    canvas.id = 'medar-bees-3d-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:25;opacity:0;transition:opacity .45s ease;';
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      return; // Keep 2D SVG fallback
    }
    const w0 = window.innerWidth || 1280;
    const h0 = window.innerHeight || 720;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w0, h0, false);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x000000, 0);
    document.body.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w0 / Math.max(1, h0), 0.1, 100);
    camera.position.set(0, 0, 14);
    camera.lookAt(0, 0, 0);

      function createStudioEnvMap() {
        const c = document.createElement('canvas');
        c.width = 512;
        c.height = 256;
        const ctx = c.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0.0, '#FFF8EC');
        grad.addColorStop(0.35, '#E9DFCE');
        grad.addColorStop(0.55, '#3A2E24');
        grad.addColorStop(1.0, '#120E0B');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 512, 256);

        // Softboxes for realistic specular highlights on eyes & abdomen
        ctx.fillStyle = 'rgba(255, 252, 245, 0.95)';
        ctx.fillRect(60, 28, 120, 48);
        ctx.fillStyle = 'rgba(255, 232, 185, 0.85)';
        ctx.fillRect(320, 42, 110, 44);
        ctx.fillStyle = 'rgba(210, 230, 255, 0.55)';
        ctx.fillRect(210, 12, 70, 26);

        const tex = new THREE.CanvasTexture(c);
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.encoding = THREE.sRGBEncoding;
        return tex;
      }
    scene.environment = createStudioEnvMap();

    const ambient = new THREE.HemisphereLight(0xfff4e0, 0x3b2a1a, 0.78);
    scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xfff4df, 1.95);
    keyLight.position.set(5, 8, 9);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xffcf82, 1.55);
    rimLight.position.set(-6, 4, -5);
    scene.add(rimLight);
    const fillLight = new THREE.DirectionalLight(0xe0ecff, 0.65);
    fillLight.position.set(-4, -3, 6);
    scene.add(fillLight);

      function createAbdomenTextures() {
        const w = 1024, h = 1024;
        const colorCanvas = document.createElement('canvas');
        const bumpCanvas = document.createElement('canvas');
        const roughCanvas = document.createElement('canvas');
        colorCanvas.width = bumpCanvas.width = roughCanvas.width = w;
        colorCanvas.height = bumpCanvas.height = roughCanvas.height = h;

        const cCtx = colorCanvas.getContext('2d');
        const bCtx = bumpCanvas.getContext('2d');
        const rCtx = roughCanvas.getContext('2d');

        // Base dark chitin
        cCtx.fillStyle = '#18120E';
        cCtx.fillRect(0, 0, w, h);
        bCtx.fillStyle = '#404040';
        bCtx.fillRect(0, 0, w, h);
        rCtx.fillStyle = '#555555';
        rCtx.fillRect(0, 0, w, h);

        // Realistic Apis mellifera tergite bands (v runs along abdomen length)
        const bands = [
          { y: 0.13, h: 0.12, c1: '#B56B14', c2: '#E39D28', c3: '#8B4D0C' },
          { y: 0.30, h: 0.13, c1: '#A85F10', c2: '#DF9522', c3: '#7C430A' },
          { y: 0.48, h: 0.12, c1: '#9C550E', c2: '#D4891C', c3: '#6A3808' },
          { y: 0.65, h: 0.09, c1: '#85460B', c2: '#BC7415', c3: '#4F2806' }
        ];

        bands.forEach(b => {
          const y0 = b.y * h;
          const bh = b.h * h;
          const g = cCtx.createLinearGradient(0, y0, 0, y0 + bh);
          g.addColorStop(0.0, '#1B140F');
          g.addColorStop(0.14, b.c1);
          g.addColorStop(0.52, b.c2);
          g.addColorStop(0.86, b.c3);
          g.addColorStop(1.0, '#16100C');
          cCtx.fillStyle = g;
          cCtx.fillRect(0, y0, w, bh);

          // Segment ridge in bump map
          const bg = bCtx.createLinearGradient(0, y0, 0, y0 + bh);
          bg.addColorStop(0.0, '#151515');
          bg.addColorStop(0.18, '#B8B8B8');
          bg.addColorStop(0.85, '#9A9A9A');
          bg.addColorStop(1.0, '#222222');
          bCtx.fillStyle = bg;
          bCtx.fillRect(0, y0, w, bh);

          // Roughness: amber bands slightly fuzzier, dark chitin glossier
          rCtx.fillStyle = '#999999';
          rCtx.fillRect(0, y0 + bh * 0.15, w, bh * 0.7);
        });

        // Micro-hair streaks across abdomen for organic realism
        for (let i = 0; i < 9000; i++) {
          const x = Math.random() * w;
          const y = Math.random() * h;
          const len = 5 + Math.random() * 14;
          const bright = y < h * 0.74;
          cCtx.strokeStyle = bright
            ? (Math.random() > 0.35 ? 'rgba(242, 198, 108, 0.28)' : 'rgba(65, 38, 12, 0.25)')
            : 'rgba(180, 145, 95, 0.16)';
          cCtx.lineWidth = 1.1;
          cCtx.beginPath();
          cCtx.moveTo(x, y);
          cCtx.lineTo(x + (Math.random() - 0.5) * 2.5, y + len);
          cCtx.stroke();

          bCtx.strokeStyle = 'rgba(235, 235, 235, 0.22)';
          bCtx.lineWidth = 1;
          bCtx.beginPath();
          bCtx.moveTo(x, y);
          bCtx.lineTo(x, y + len);
          bCtx.stroke();
        }

        const map = new THREE.CanvasTexture(colorCanvas);
        map.encoding = THREE.sRGBEncoding;
        const bumpMap = new THREE.CanvasTexture(bumpCanvas);
        const roughnessMap = new THREE.CanvasTexture(roughCanvas);
        return { map, bumpMap, roughnessMap };
      }

      function createThoraxTextures() {
        const w = 512, h = 512;
        const c = document.createElement('canvas');
        const b = document.createElement('canvas');
        c.width = b.width = w;
        c.height = b.height = h;
        const cCtx = c.getContext('2d');
        const bCtx = b.getContext('2d');

        const grad = cCtx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, w * 0.55);
        grad.addColorStop(0, '#C78E38');
        grad.addColorStop(0.55, '#8A5B1F');
        grad.addColorStop(1, '#3D2712');
        cCtx.fillStyle = grad;
        cCtx.fillRect(0, 0, w, h);

        bCtx.fillStyle = '#555555';
        bCtx.fillRect(0, 0, w, h);

        for (let i = 0; i < 8000; i++) {
          const x = Math.random() * w;
          const y = Math.random() * h;
          const len = 4 + Math.random() * 11;
          const ang = (Math.random() - 0.5) * 0.7 + Math.PI * 0.5;
          cCtx.strokeStyle = Math.random() > 0.3 ? 'rgba(236, 188, 98, 0.42)' : 'rgba(55, 34, 14, 0.38)';
          cCtx.lineWidth = 1.2;
          cCtx.beginPath();
          cCtx.moveTo(x, y);
          cCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
          cCtx.stroke();

          bCtx.strokeStyle = 'rgba(245,245,245,0.35)';
          bCtx.beginPath();
          bCtx.moveTo(x, y);
          bCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
          bCtx.stroke();
        }
        const map = new THREE.CanvasTexture(c);
        map.encoding = THREE.sRGBEncoding;
        const bumpMap = new THREE.CanvasTexture(b);
        return { map, bumpMap };
      }

      function createEyeBumpTexture() {
        const s = 256;
        const c = document.createElement('canvas');
        c.width = c.height = s;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#202020';
        ctx.fillRect(0, 0, s, s);
        const r = 4.2;
        const dx = r * 1.75;
        const dy = r * 1.5;
        for (let row = 0; row < s / dy + 2; row++) {
          for (let col = 0; col < s / dx + 2; col++) {
            const cx = col * dx + (row % 2 ? dx * 0.5 : 0);
            const cy = row * dy;
            const g = ctx.createRadialGradient(cx, cy, 0.2, cx, cy, r * 0.85);
            g.addColorStop(0, '#FFFFFF');
            g.addColorStop(1, '#303030');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(cx, cy, r * 0.85, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        const tex = new THREE.CanvasTexture(c);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(3, 3);
        return tex;
      }

      function createWingTexture() {
        const w = 1024, h = 512;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, w, h);

        // Wing silhouette path (root on left x=20, tip on right x=995)
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(24, 245);
        ctx.bezierCurveTo(180, 115, 580, 35, 955, 115);
        ctx.bezierCurveTo(1015, 130, 1018, 210, 960, 275);
        ctx.bezierCurveTo(830, 405, 480, 465, 220, 395);
        ctx.bezierCurveTo(100, 360, 42, 315, 24, 245);
        ctx.closePath();

        // Translucent iridescent membrane fill
        const memGrad = ctx.createLinearGradient(0, 80, 980, 380);
        memGrad.addColorStop(0.0, 'rgba(175, 130, 72, 0.56)');
        memGrad.addColorStop(0.38, 'rgba(195, 210, 228, 0.38)');
        memGrad.addColorStop(0.72, 'rgba(210, 178, 132, 0.34)');
        memGrad.addColorStop(1.0, 'rgba(180, 195, 215, 0.28)');
        ctx.fillStyle = memGrad;
        ctx.fill();
        ctx.clip();

        // Subtle wing surface sheen
        const sheen = ctx.createRadialGradient(540, 180, 30, 540, 220, 480);
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
        sheen.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = sheen;
        ctx.fillRect(0, 0, w, h);

        // Realistic dark chitin venation network
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        function vein(pts, width, color) {
          ctx.strokeStyle = color || 'rgba(46, 28, 12, 0.94)';
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i][0], pts[i][1]);
          }
          ctx.stroke();
        }

        // Leading costal vein (thickest)
        ctx.strokeStyle = 'rgba(54, 34, 16, 0.95)';
        ctx.lineWidth = 11;
        ctx.beginPath();
        ctx.moveTo(24, 240);
        ctx.bezierCurveTo(210, 118, 560, 55, 920, 118);
        ctx.stroke();

        // Stigma (darkened thickened spot on leading edge)
        ctx.fillStyle = 'rgba(66, 40, 18, 0.82)';
        ctx.beginPath();
        ctx.ellipse(575, 89, 44, 11, -0.05, 0, Math.PI * 2);
        ctx.fill();

        // Main longitudinal veins
        vein([[28, 250], [240, 185], [460, 140], [670, 130], [875, 165], [955, 195]], 6.5);
        vein([[34, 262], [275, 240], [505, 215], [715, 218], [885, 252]], 5.5);
        vein([[42, 278], [260, 315], [485, 312], [690, 318], [820, 330]], 4.8);
        vein([[60, 295], [220, 372], [440, 398], [620, 390]], 4.0);

        // Cross-veins forming honeybee cubital & discoidal cells
        vein([[240, 185], [275, 240], [260, 315]], 4.2);
        vein([[460, 140], [505, 215], [485, 312]], 4.0);
        vein([[585, 102], [625, 132], [610, 215]], 3.6);
        vein([[670, 130], [715, 218], [690, 318]], 3.5);
        vein([[765, 146], [805, 232]], 3.0);
        vein([[370, 158], [390, 226]], 3.2);
        vein([[380, 228], [365, 312]], 3.2);
        vein([[585, 216], [595, 314]], 3.0);

        // Outer fine border
        ctx.strokeStyle = 'rgba(72, 46, 22, 0.55)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(24, 245);
        ctx.bezierCurveTo(180, 115, 580, 35, 955, 115);
        ctx.bezierCurveTo(1015, 130, 1018, 210, 960, 275);
        ctx.bezierCurveTo(830, 405, 480, 465, 220, 395);
        ctx.bezierCurveTo(100, 360, 42, 315, 24, 245);
        ctx.stroke();

        ctx.restore();

        const tex = new THREE.CanvasTexture(c);
        tex.encoding = THREE.sRGBEncoding;
        return tex;
      }

      // --- Build Realistic Honeybee Group ---
      // Materials shared across all 3 bees

      // Materials
      const chitinDarkMat = new THREE.MeshStandardMaterial({
        color: 0x0b0806,
        roughness: 0.28,
        metalness: 0.06,
        envMapIntensity: 0.75
      });

      const eyeMat = new THREE.MeshStandardMaterial({
        color: 0x090605,
        roughness: 0.14,
        metalness: 0.08,
        bumpMap: createEyeBumpTexture(),
        bumpScale: 0.012,
        envMapIntensity: 0.95
      });

      const thoraxTex = createThoraxTextures();
      const thoraxMat = new THREE.MeshStandardMaterial({
        map: thoraxTex.map,
        bumpMap: thoraxTex.bumpMap,
        bumpScale: 0.045,
        roughness: 0.85,
        metalness: 0.04
      });

      const abdTex = createAbdomenTextures();
      const abdomenMat = new THREE.MeshStandardMaterial({
        map: abdTex.map,
        bumpMap: abdTex.bumpMap,
        bumpScale: 0.03,
        roughnessMap: abdTex.roughnessMap,
        roughness: 0.52,
        metalness: 0.08,
        envMapIntensity: 1.1
      });

      const legMat = new THREE.MeshStandardMaterial({
        color: 0x120c08,
        roughness: 0.36,
        metalness: 0.06,
        envMapIntensity: 0.7
      });

      const pollenMat = new THREE.MeshStandardMaterial({
        color: 0xd98a12,
        roughness: 0.86,
        metalness: 0.02
      });

      const wingTex = createWingTexture();
      const wingMat = new THREE.MeshPhysicalMaterial({
        map: wingTex,
        transparent: true,
        opacity: 0.94,
        alphaTest: 0.02,
        roughness: 0.12,
        metalness: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
        envMapIntensity: 1.4
      });



    function buildBee() {
      const beeRoot = new THREE.Group();
      const wingPivots = [];
      // 1. THORAX (centered at origin)
      const thoraxGeo = new THREE.SphereGeometry(0.62, 36, 28);
      thoraxGeo.scale(0.92, 0.9, 1.12);
      const thorax = new THREE.Mesh(thoraxGeo, thoraxMat);
      thorax.castShadow = true;
      thorax.receiveShadow = true;
      beeRoot.add(thorax);

      // Dense instanced golden-amber fur bristles on thorax for true lifelike fuzziness
      const hairCount = 1850;
      const hairGeo = new THREE.ConeGeometry(0.0075, 0.085, 4);
      hairGeo.translate(0, 0.042, 0);
      const hairMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.88,
        metalness: 0.0
      });
      const thoraxHair = new THREE.InstancedMesh(hairGeo, hairMat, hairCount);
      const dummy = new THREE.Object3D();
      const upVec = new THREE.Vector3(0, 1, 0);
      const col = new THREE.Color();

      for (let i = 0; i < hairCount; i++) {
        // Fibonacci sphere distribution for even coverage
        const y = 1 - (i / (hairCount - 1)) * 2;
        const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = i * 2.399963229728653;
        const nx = Math.cos(theta) * radiusAtY;
        const ny = y;
        const nz = Math.sin(theta) * radiusAtY;

        const px = nx * 0.55;
        const py = ny * 0.54;
        const pz = nz * 0.67;

        dummy.position.set(px, py, pz);
        // Sweep hairs slightly backward toward abdomen (-Z)
        const dir = new THREE.Vector3(nx * 0.35, ny * 0.45 + 0.12, nz * 0.3 - 0.88).normalize();
        dummy.quaternion.setFromUnitVectors(upVec, dir);
        const s = 0.68 + Math.random() * 0.52;
        dummy.scale.set(s, s * (0.8 + Math.random() * 0.35), s);
        dummy.updateMatrix();
        thoraxHair.setMatrixAt(i, dummy.matrix);

        // Rich velvety golden-amber fur (darker chestnut on sides/underside)
        const shade = ny > 0.1 ? 0.78 + Math.random() * 0.22 : 0.38 + Math.random() * 0.22;
        col.setRGB(0.76 * shade, 0.48 * shade, 0.14 * shade);
        thoraxHair.setColorAt(i, col);
      }
      thoraxHair.instanceMatrix.needsUpdate = true;
      if (thoraxHair.instanceColor) thoraxHair.instanceColor.needsUpdate = true;
      beeRoot.add(thoraxHair);

      // 2. HEAD (positioned at +Z front)
      const headGroup = new THREE.Group();
      headGroup.position.set(0, -0.04, 0.84);
      headGroup.rotation.x = 0.22;
      beeRoot.add(headGroup);

      const headGeo = new THREE.SphereGeometry(0.42, 32, 24);
      headGeo.scale(1.06, 0.96, 0.76);
      const headMesh = new THREE.Mesh(headGeo, chitinDarkMat);
      headMesh.castShadow = true;
      headGroup.add(headMesh);

      // Fine facial fuzz patch between eyes
      const faceHairCount = 90;
      const faceHairMat = new THREE.MeshStandardMaterial({ color: 0x8f5b1e, roughness: 0.9 });
      const faceHair = new THREE.InstancedMesh(hairGeo, faceHairMat, faceHairCount);
      for (let i = 0; i < faceHairCount; i++) {
        const ax = (Math.random() - 0.5) * 0.26;
        const ay = (Math.random() - 0.25) * 0.34;
        const az = 0.28 + Math.random() * 0.02;
        dummy.position.set(ax, ay, az);
        dummy.quaternion.setFromUnitVectors(upVec, new THREE.Vector3(ax * 0.25, -0.85, 0.45).normalize());
        const s = 0.42 + Math.random() * 0.28;
        dummy.scale.set(s, s * 0.65, s);
        dummy.updateMatrix();
        faceHair.setMatrixAt(i, dummy.matrix);
      }
      faceHair.instanceMatrix.needsUpdate = true;
      headGroup.add(faceHair);

      // Compound eyes (left & right)
      const eyeGeo = new THREE.SphereGeometry(0.24, 28, 24);
      eyeGeo.scale(0.68, 1.38, 0.82);
      [-1, 1].forEach(side => {
        const eye = new THREE.Mesh(eyeGeo, eyeMat);
        eye.position.set(side * 0.34, 0.04, 0.06);
        eye.rotation.y = side * 0.28;
        eye.rotation.z = -side * 0.14;
        headGroup.add(eye);
      });

      // 3 Ocelli (tiny simple eyes on top of head)
      const ocellusGeo = new THREE.SphereGeometry(0.032, 12, 12);
      [[-0.07, 0.34, 0.12], [0.07, 0.34, 0.12], [0, 0.31, 0.18]].forEach(p => {
        const oc = new THREE.Mesh(ocellusGeo, eyeMat);
        oc.position.set(p[0], p[1], p[2]);
        headGroup.add(oc);
      });

      // Elbowed Antennae
      const antennae = [];
      [-1, 1].forEach(side => {
        const antGroup = new THREE.Group();
        antGroup.position.set(side * 0.11, 0.06, 0.28);

        // Scape
        const scapeCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(side * 0.12, 0.12, 0.18),
          new THREE.Vector3(side * 0.22, 0.18, 0.28)
        ]);
        const scape = new THREE.Mesh(new THREE.TubeGeometry(scapeCurve, 12, 0.022, 8, false), chitinDarkMat);
        antGroup.add(scape);

        // Curved Flagellum
        const flagCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 0.22, 0.18, 0.28),
          new THREE.Vector3(side * 0.32, 0.08, 0.46),
          new THREE.Vector3(side * 0.36, -0.08, 0.62),
          new THREE.Vector3(side * 0.33, -0.22, 0.72)
        ]);
        const flag = new THREE.Mesh(new THREE.TubeGeometry(flagCurve, 16, 0.018, 8, false), chitinDarkMat);
        antGroup.add(flag);

        headGroup.add(antGroup);
        antennae.push({ group: antGroup, side });
      });

      // Mandibles
      [-1, 1].forEach(side => {
        const mand = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 10), chitinDarkMat);
        mand.position.set(side * 0.09, -0.34, 0.16);
        mand.rotation.z = side * 0.35;
        mand.rotation.x = 2.85;
        headGroup.add(mand);
      });

      // 3. ABDOMEN (sculpted lathe teardrop extending toward -Z)
      const abdPoints = [];
      const abdSteps = 36;
      for (let i = 0; i <= abdSteps; i++) {
        const t = i / abdSteps; // 0 = waist, 1 = stinger tip
        // Organic honeybee abdomen profile
        const r = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.66 * (1 - 0.16 * t);
        const y = (t - 0.5) * 1.92;
        abdPoints.push(new THREE.Vector2(Math.max(0.008, r), y));
      }
      const abdGeo = new THREE.LatheGeometry(abdPoints, 42);
      // Slight organic downward curve + subtle flattening
      const posAttr = abdGeo.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        const vz = posAttr.getZ(i);
        const t = (vy + 0.96) / 1.92;
        posAttr.setX(i, vx * 0.96);
        posAttr.setZ(i, vz * 0.92 - Math.pow(t, 2.2) * 0.22);
      }
      abdGeo.computeVertexNormals();

      const abdomenGroup = new THREE.Group();
      abdomenGroup.position.set(0, -0.06, -0.64);
      abdomenGroup.rotation.x = -0.22;
      beeRoot.add(abdomenGroup);

      const abdomen = new THREE.Mesh(abdGeo, abdomenMat);
      abdomen.rotation.x = -Math.PI / 2;
      abdomen.position.set(0, 0, -0.82);
      abdomen.castShadow = true;
      abdomen.receiveShadow = true;
      abdomenGroup.add(abdomen);

      // Petiole (tiny waist connecting thorax & abdomen)
      const petiole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.24, 14), chitinDarkMat);
      petiole.rotation.x = Math.PI / 2;
      petiole.position.set(0, -0.04, -0.62);
      beeRoot.add(petiole);

      // 4. REALISTIC VEINED WINGS (2 Forewings + 2 Hindwings)
      function buildWingMesh(length, width, isRight) {
        const geo = new THREE.PlaneGeometry(length, width, 16, 8);
        // Move pivot to wing root (x = 0)
        geo.translate(length * 0.5, 0, 0);
        // Subtle aerodynamic camber curve
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i);
          const y = p.getY(i);
          const u = x / length;
          const v = y / width;
          const camber = Math.sin(u * Math.PI) * 0.065 - Math.abs(v) * 0.03;
          p.setZ(i, camber);
        }
        geo.computeVertexNormals();
        if (!isRight) {
          geo.scale(-1, 1, 1);
        }
        const mesh = new THREE.Mesh(geo, wingMat);
        mesh.renderOrder = 2;
        return mesh;
      }

      [-1, 1].forEach(side => {
        const isRight = side === 1;
        // Forewing pivot
        const forePivot = new THREE.Group();
        forePivot.position.set(side * 0.34, 0.42, 0.08);
        forePivot.rotation.order = 'YXZ';
        const foreMesh = buildWingMesh(2.05, 0.82, isRight);
        foreMesh.rotation.x = -Math.PI / 2 + 0.14;
        foreMesh.rotation.z = -side * 0.28;
        forePivot.add(foreMesh);
        beeRoot.add(forePivot);

        // Hindwing pivot (slightly smaller, tucked behind)
        const hindPivot = new THREE.Group();
        hindPivot.position.set(side * 0.31, 0.36, -0.14);
        hindPivot.rotation.order = 'YXZ';
        const hindMesh = buildWingMesh(1.42, 0.56, isRight);
        hindMesh.rotation.x = -Math.PI / 2 + 0.1;
        hindMesh.rotation.z = -side * 0.52;
        hindPivot.add(hindMesh);
        beeRoot.add(hindPivot);

        wingPivots.push({ fore: forePivot, hind: hindPivot, side });
      });

      // 5. SIX ARTICULATED LEGS WITH GOLDEN POLLEN BASKETS ON HIND LEGS
      function createLeg(points, radius, withPollen) {
        const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])));
        const legGroup = new THREE.Group();
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 22, radius, 8, false), legMat);
        tube.castShadow = true;
        legGroup.add(tube);

        // Tiny claw tip
        const last = points[points.length - 1];
        const claw = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.1, 8, 8), legMat);
        claw.position.set(last[0], last[1], last[2]);
        legGroup.add(claw);

        // Golden pollen basket (corbicula) on hind legs
        if (withPollen) {
          const mid = curve.getPoint(0.56);
          const pollenGroup = new THREE.Group();
          pollenGroup.position.copy(mid);
          for (let i = 0; i < 7; i++) {
            const lump = new THREE.Mesh(new THREE.SphereGeometry(0.055 + Math.random() * 0.03, 10, 10), pollenMat);
            lump.position.set(
              (Math.random() - 0.5) * 0.07,
              (Math.random() - 0.5) * 0.09,
              (Math.random() - 0.5) * 0.07
            );
            pollenGroup.add(lump);
          }
          legGroup.add(pollenGroup);
        }
        return legGroup;
      }

      const legs = [];
      [-1, 1].forEach(side => {
        // Foreleg
        const fore = createLeg([
          [side * 0.28, -0.36, 0.34],
          [side * 0.48, -0.58, 0.48],
          [side * 0.42, -0.84, 0.62],
          [side * 0.30, -0.96, 0.72]
        ], 0.036, false);
        beeRoot.add(fore);

        // Midleg
        const mid = createLeg([
          [side * 0.34, -0.40, 0.02],
          [side * 0.62, -0.66, -0.04],
          [side * 0.56, -1.02, -0.14],
          [side * 0.44, -1.18, -0.22]
        ], 0.04, false);
        beeRoot.add(mid);

        // Hindleg with golden pollen basket
        const hind = createLeg([
          [side * 0.30, -0.38, -0.32],
          [side * 0.64, -0.68, -0.56],
          [side * 0.58, -1.08, -0.86],
          [side * 0.42, -1.32, -1.08]
        ], 0.046, true);
        beeRoot.add(hind);
        legs.push(fore, mid, hind);
      });

      // Slight heroic upward flight posture
      beeRoot.rotation.x = -0.12;
      return { root: beeRoot, wingPivots, legs };
    }

    const rand = (a, b) => a + Math.random() * (b - a);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    function visibleBounds(z) {
      const dist = camera.position.z - z;
      const halfH = Math.tan((camera.fov * Math.PI) / 360) * dist;
      const halfW = halfH * camera.aspect;
      return { halfW, halfH };
    }

    function pickTarget(z) {
      const { halfW, halfH } = visibleBounds(z);
      const wide = window.innerWidth >= 900;
      if (wide && Math.random() < 0.72) {
        const left = Math.random() < 0.5;
        return {
          x: (left ? rand(-0.92, -0.62) : rand(0.62, 0.92)) * halfW,
          y: rand(-0.78, 0.76) * halfH,
          z: rand(-1.8, 1.6)
        };
      }
      return {
        x: rand(-0.88, 0.88) * halfW,
        y: rand(-0.76, 0.74) * halfH,
        z: rand(-1.8, 1.6)
      };
    }

    const count = window.innerWidth < 640 ? 2 : 3;
    const baseScales = window.innerWidth < 640 ? [0.24, 0.19] : [0.30, 0.24, 0.27];
    const bees = Array.from({ length: count }, (_, i) => {
      const model = buildBee();
      model.root.scale.setScalar(baseScales[i]);
      const startZ = rand(-1.4, 1.4);
      const start = pickTarget(startZ);
      const target = pickTarget(startZ);
      model.root.position.set(start.x, start.y, start.z);
      scene.add(model.root);
      return {
        ...model,
        x: start.x, y: start.y, z: start.z,
        vx: (target.x >= start.x ? 1 : -1) * rand(0.8, 1.4),
        vy: rand(-0.2, 0.2),
        vz: rand(-0.15, 0.15),
        tx: target.x, ty: target.y, tz: target.z,
        maxSpeed: rand(1.9, 3.1),
        hover: i === 1 ? rand(0.6, 1.6) : 0,
        yaw: target.x >= start.x ? Math.PI * 0.42 : -Math.PI * 0.42,
        pitch: -0.1,
        bank: 0,
        phase: rand(0, Math.PI * 2) + i * 2.1,
        flapPhase: rand(0, Math.PI * 2),
        flapSpeed: rand(52, 64)
      };
    });

    function resize() {
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }
    window.addEventListener('resize', resize, { passive: true });

    // First render → fade in 3D canvas and hide 2D SVG fallback
    let revealed = false;
    let last = performance.now();
    function tick(now) {
      requestAnimationFrame(tick);
      if (document.hidden) { last = now; return; }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;

      for (const b of bees) {
        if (b.hover > 0) {
          b.hover -= dt;
          b.vx += (Math.sin(t * 2.6 + b.phase) * 0.45 - b.vx) * (1 - Math.exp(-4.5 * dt));
          b.vy += (Math.cos(t * 5.0 + b.phase) * 0.28 - b.vy) * (1 - Math.exp(-4.5 * dt));
          b.vz += (Math.sin(t * 1.9 + b.phase) * 0.16 - b.vz) * (1 - Math.exp(-4 * dt));
          if (b.hover <= 0) {
            const p = pickTarget(b.z);
            b.tx = p.x; b.ty = p.y; b.tz = p.z;
            b.maxSpeed = rand(1.9, 3.2);
          }
        } else {
          const dx = b.tx - b.x, dy = b.ty - b.y, dz = b.tz - b.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 0.45) {
            b.hover = Math.random() < 0.72 ? rand(0.9, 2.4) : 0;
            if (b.hover === 0) {
              const p = pickTarget(b.z);
              b.tx = p.x; b.ty = p.y; b.tz = p.z;
            }
          } else {
            const speed = Math.min(b.maxSpeed, Math.max(0.75, dist * 1.55));
            const perpX = -dy / dist, perpY = dx / dist;
            const sway = Math.sin(t * 2.9 + b.phase) * 0.45;
            const dvx = (dx / dist) * speed + perpX * sway;
            const dvy = (dy / dist) * speed + perpY * sway;
            const dvz = (dz / dist) * speed * 0.55;
            const blend = 1 - Math.exp(-2.8 * dt);
            b.vx += (dvx - b.vx) * blend;
            b.vy += (dvy - b.vy) * blend;
            b.vz += (dvz - b.vz) * blend;
          }
        }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z = clamp(b.z + b.vz * dt, -2.2, 2.0);

        const bob = Math.sin(t * 6.4 + b.phase) * 0.065;
        b.root.position.set(b.x, b.y + bob, b.z);

        // Smooth 3D heading (nose points along +Z in the uploaded bee model)
        const hSpeed = Math.hypot(b.vx, b.vz);
        if (hSpeed > 0.12) {
          const targetYaw = Math.atan2(b.vx, b.vz);
          let diff = ((targetYaw - b.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          b.yaw += diff * (1 - Math.exp(-4.8 * dt));
          const targetBank = clamp(-diff * 0.45, -0.35, 0.35);
          b.bank += (targetBank - b.bank) * (1 - Math.exp(-5.5 * dt));
        } else {
          b.bank *= Math.exp(-4 * dt);
        }
        const totalSpeed = Math.max(0.6, Math.hypot(b.vx, b.vz));
        const targetPitch = clamp(-Math.atan2(b.vy, totalSpeed) * 0.65 - 0.10, -0.42, 0.32);
        b.pitch += (targetPitch - b.pitch) * (1 - Math.exp(-5 * dt));

        b.root.rotation.order = 'YXZ';
        b.root.rotation.set(b.pitch, b.yaw, b.bank);

        // Realistic high-frequency wing flutter from uploaded 3D model
        b.flapPhase += dt * b.flapSpeed;
        const flap = Math.sin(b.flapPhase);
        const wingAngle = flap * 0.46 + 0.36;
        for (const w of b.wingPivots) {
          w.fore.rotation.z = w.side * wingAngle;
          w.fore.rotation.y = w.side * (Math.cos(b.flapPhase) * 0.15);
          w.hind.rotation.z = w.side * (wingAngle * 0.92 - 0.05);
        }
      }

      renderer.render(scene, camera);
      if (!revealed) {
        revealed = true;
        canvas.style.opacity = '1';
        const svgLayer = document.getElementById('medar-bees-layer');
        if (svgLayer) svgLayer.style.display = 'none';
      }
    }
    requestAnimationFrame(tick);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => loadThree(boot), { once: true });
  } else {
    loadThree(boot);
  }
})();
