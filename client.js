/**
 * Memory graph — browser half.
 *
 * Adds one entry to the Session header ("记忆图谱") and a frame-wide overlay
 * that draws the memory base as a graph: entries are nodes, links are shared
 * tags, semantic nearness and the supersede chain. Everything is read from the
 * host routes registered by ./index.js; this half never writes.
 */

window.__ModuleLoader__.load({
  id: 'dsh-memory-kit',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /*
     * PI TOWER palette: warm orange is the only action / focus accent; mint is
     * reserved for "ready / active" status lights; everything else stays in
     * quiet slate tones so the graph itself carries the colour.
     */
    /* Theme-aware palette: every colour is a CSS custom property defined in MK_THEME_CSS
     * below. :root holds the light values; body[data-ds-dark-theme] restores the original
     * dark slate palette, so the whole plugin follows the DSH theme automatically. */
    const PI = {
      accent: 'var(--mk-accent)',
      accentHover: 'var(--mk-accent-hover)',
      accentSoft: 'var(--mk-accent-soft)',
      accentLine: 'var(--mk-accent-line)',
      accentRing: 'var(--mk-accent-ring)',
      ok: 'var(--mk-ok)',
      surface: 'var(--mk-surface)',
      base: 'var(--mk-base)',
      text: 'var(--mk-text)',
      secondary: 'var(--mk-text-2)',
      muted: 'var(--mk-text-3)',
      border: 'var(--mk-border)',
      borderSoft: 'var(--mk-border-soft)',
      hover: 'var(--mk-hover)',
      active: 'var(--mk-active)',
      font: '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans SC","Hiragino Sans GB","Source Han Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
    };

    const MK_THEME_CSS = [
      ':root{--mk-base:#ffffff;--mk-surface:#f7f8fa;--mk-text:#1f2328;--mk-text-2:#4b5563;--mk-text-3:#6b7280;--mk-border:rgba(15,23,42,0.18);--mk-border-soft:rgba(15,23,42,0.10);--mk-hover:rgba(15,23,42,0.06);--mk-active:rgba(15,23,42,0.10);--mk-accent:#a85a24;--mk-accent-hover:#8f4a1c;--mk-accent-ink:#8f4a1c;--mk-accent-soft:rgba(168,90,36,0.10);--mk-accent-line:rgba(168,90,36,0.42);--mk-accent-ring:rgba(168,90,36,0.24);--mk-on-accent:#ffffff;--mk-ok:#0a7a64;--mk-ok-soft:rgba(10,122,100,0.08);--mk-ok-line:rgba(10,122,100,0.32);--mk-warn:#92400e;--mk-warn-soft:rgba(180,83,9,0.08);--mk-warn-line:rgba(180,83,9,0.32);--mk-danger:#b91c1c;--mk-danger-soft:rgba(185,28,28,0.07);--mk-danger-line:rgba(185,28,28,0.30);--mk-focus-ring:rgba(168,90,36,0.16);--mk-toolbar-bg:rgba(15,23,42,0.03);--mk-graph-label-bg:rgba(255,255,255,0.95);--mk-graph-label-text:rgba(31,35,40,0.88);--mk-graph-label-focus:#8f4a1c;--mk-kind-decision:#a85a24;--mk-kind-lesson:#b91c1c;--mk-kind-fact:#0a7a64;--mk-kind-state:#92400e;--mk-kind-journal:#6d28d9;--mk-kind-note:#1d4ed8;--mk-kind-goal:#b45309;--mk-kind-fallback:#4b5563;--mk-edge-near:rgba(29,78,216,0.55);--mk-edge-tag:rgba(168,90,36,0.60);--mk-edge-supersede:rgba(185,28,28,0.80)}',
      'body[data-ds-dark-theme]{--mk-base:#0d1219;--mk-surface:#151b23;--mk-text:#e2e8f0;--mk-text-2:#94a3b8;--mk-text-3:#64748b;--mk-border:rgba(148,163,184,0.24);--mk-border-soft:rgba(148,163,184,0.14);--mk-hover:rgba(148,163,184,0.12);--mk-active:rgba(148,163,184,0.16);--mk-accent:#d99a6c;--mk-accent-hover:#e7ae84;--mk-accent-ink:#f3e4d7;--mk-accent-soft:rgba(217,154,108,0.14);--mk-accent-line:rgba(217,154,108,0.45);--mk-accent-ring:rgba(217,154,108,0.28);--mk-on-accent:#1a1208;--mk-ok:#7ee0c6;--mk-ok-soft:rgba(126,224,198,0.10);--mk-ok-line:rgba(126,224,198,0.35);--mk-warn:#e6c884;--mk-warn-soft:rgba(230,200,132,0.10);--mk-warn-line:rgba(230,200,132,0.35);--mk-danger:#e58b8b;--mk-danger-soft:rgba(229,139,139,0.10);--mk-danger-line:rgba(229,139,139,0.35);--mk-focus-ring:rgba(217,154,108,0.16);--mk-toolbar-bg:rgba(13,18,25,0.55);--mk-graph-label-bg:rgba(15,20,27,0.94);--mk-graph-label-text:rgba(226,232,240,0.86);--mk-graph-label-focus:#f2e4d8;--mk-kind-decision:#d99a6c;--mk-kind-lesson:#e07a7a;--mk-kind-fact:#7ee0c6;--mk-kind-state:#e6c884;--mk-kind-journal:#b3a1d6;--mk-kind-note:#8fb6d9;--mk-kind-goal:#f0b27a;--mk-kind-fallback:#94a3b8;--mk-edge-near:rgba(143,182,217,0.55);--mk-edge-tag:rgba(217,154,108,0.55);--mk-edge-supersede:rgba(224,122,122,0.85)}',
    ].join('\n');

    function ensureThemeCss() {
      if (typeof document === 'undefined' || !document.head) return;
      if (document.getElementById('mk-theme-vars')) return;
      const style = document.createElement('style');
      style.id = 'mk-theme-vars';
      style.textContent = MK_THEME_CSS;
      document.head.appendChild(style);
    }

    const KIND_META = {
      decision: { label: '决策', color: 'var(--mk-kind-decision)' },
      lesson: { label: '教训', color: 'var(--mk-kind-lesson)' },
      fact: { label: '事实', color: 'var(--mk-kind-fact)' },
      state: { label: '状态', color: 'var(--mk-kind-state)' },
      journal: { label: '流水', color: 'var(--mk-kind-journal)' },
      note: { label: '笔记', color: 'var(--mk-kind-note)' },
      goal: { label: '目标', color: 'var(--mk-kind-goal)' },
    };
    const FALLBACK_COLOR = 'var(--mk-kind-fallback)';
    const EDGE_META = {
      near: { label: '语义相近', color: 'var(--mk-edge-near)' },
      tag: { label: '共同标签', color: 'var(--mk-edge-tag)' },
      supersede: { label: '取代', color: 'var(--mk-edge-supersede)', dash: '5 3' },
    };
    const STATUS_LABEL = { active: '在用', superseded: '已被取代', archived: '已归档' };

    const TOKEN = {
      bg: PI.surface,
      canvas: PI.base,
      text: PI.text,
      dim: PI.secondary,
      faint: PI.muted,
      border: PI.border,
      borderSoft: PI.borderSoft,
      hover: PI.hover,
      active: PI.active,
      accent: PI.accent,
      accentSoft: PI.accentSoft,
      accentLine: PI.accentLine,
      ok: PI.ok,
      font: PI.font,
    };

    /*
     * Native select popups do not inherit the page palette (Windows renders
     * options white by default, so light text becomes invisible). Every native
     * select/option in this plugin must set its own background, text colour and
     * color-scheme explicitly.
     */
    const NATIVE_SELECT_STYLE = {
      background: PI.surface, backgroundColor: PI.surface, color: PI.text,
      cursor: 'pointer',
    };
    const NATIVE_OPTION_STYLE = {
      background: PI.surface, backgroundColor: PI.surface, color: PI.text,
    };

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

    /* ---------------- shared state between the two slot entries ------------- */

    function createStore(initial) {
      let value = initial;
      const listeners = new Set();
      return {
        get: () => value,
        set: (next) => {
          if (next === value) return;
          value = next;
          for (const listener of [...listeners]) listener(value);
        },
        subscribe: (listener) => {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
      };
    }

    const openStore = createStore(false);

    function useStore(store) {
      const [value, setValue] = React.useState(store.get);
      React.useEffect(() => store.subscribe(setValue), [store]);
      return value;
    }

    /* ---------------- small helpers ---------------- */

    const shortDate = (iso) => {
      if (!iso) return '—';
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '—';
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    };

    const clip = (text, max) => {
      const flat = String(text ?? '');
      return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
    };

    const kindMeta = (kind) => KIND_META[kind] ?? { label: kind, color: FALLBACK_COLOR };

    /* ---------------- 3D force layout ---------------- */

    /**
     * Deterministic 3D force layout. Nodes start on a golden spiral inside a
     * unit ball, repel each other in 3D, and linked nodes pull together, so the
     * cloud has real depth to rotate through. Coordinates are centered and
     * normalized to a radius of ~0.9 for the perspective camera.
     */
    function layoutGraph3D(nodes, edges) {
      const count = nodes.length;
      if (!count) return new Map();

      const index = new Map(nodes.map((node, i) => [String(node.id), i]));
      const xs = new Float64Array(count);
      const ys = new Float64Array(count);
      const zs = new Float64Array(count);
      const vx = new Float64Array(count);
      const vy = new Float64Array(count);
      const vz = new Float64Array(count);
      const golden = Math.PI * (1 + Math.sqrt(5));

      nodes.forEach((node, i) => {
        const seed = Number.isFinite(node.seed) ? node.seed : i * 97 + 13;
        const t = (i + 0.5) / count;
        const polar = Math.acos(1 - 2 * t);
        const azimuth = golden * i + ((seed % 360) / 180) * Math.PI * 0.35;
        const radius = 0.6 + ((seed % 89) / 89) * 0.4;
        xs[i] = Math.cos(azimuth) * Math.sin(polar) * radius;
        ys[i] = Math.cos(polar) * radius;
        zs[i] = Math.sin(azimuth) * Math.sin(polar) * radius;
      });

      const springs = [];
      for (const edge of edges) {
        const a = index.get(String(edge.a));
        const b = index.get(String(edge.b));
        if (a === undefined || b === undefined || a === b) continue;
        springs.push({ a, b, weight: clamp(edge.weight ?? 0.5, 0.1, 1) });
      }

      const iterations = count > 140 ? 90 : count > 70 ? 130 : 190;
      const restLength = count > 120 ? 0.34 : count > 60 ? 0.42 : 0.6;
      const repulsion = 0.0018;
      const springK = 0.02;

      for (let step = 0; step < iterations; step += 1) {
        const cooling = 1 - step / iterations;
        for (let i = 0; i < count; i += 1) {
          for (let j = i + 1; j < count; j += 1) {
            let dx = xs[i] - xs[j];
            let dy = ys[i] - ys[j];
            let dz = zs[i] - zs[j];
            let distanceSq = dx * dx + dy * dy + dz * dz;
            if (distanceSq < 0.0006) {
              dx = ((i % 3) - 1) * 0.012 + 0.01;
              dy = ((j % 3) - 1) * 0.012 + 0.007;
              dz = (((i + j) % 3) - 1) * 0.012 + 0.005;
              distanceSq = dx * dx + dy * dy + dz * dz;
            }
            const distance = Math.sqrt(distanceSq);
            const force = (repulsion / distanceSq) * cooling;
            const ux = dx / distance;
            const uy = dy / distance;
            const uz = dz / distance;
            vx[i] += ux * force; vy[i] += uy * force; vz[i] += uz * force;
            vx[j] -= ux * force; vy[j] -= uy * force; vz[j] -= uz * force;
          }
        }
        for (const spring of springs) {
          const dx = xs[spring.b] - xs[spring.a];
          const dy = ys[spring.b] - ys[spring.a];
          const dz = zs[spring.b] - zs[spring.a];
          const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.0001;
          const force = (distance - restLength) * springK * spring.weight * cooling;
          const ux = dx / distance;
          const uy = dy / distance;
          const uz = dz / distance;
          vx[spring.a] += ux * force; vy[spring.a] += uy * force; vz[spring.a] += uz * force;
          vx[spring.b] -= ux * force; vy[spring.b] -= uy * force; vz[spring.b] -= uz * force;
        }
        for (let i = 0; i < count; i += 1) {
          vx[i] += -xs[i] * 0.02 * cooling;
          vy[i] += -ys[i] * 0.02 * cooling;
          vz[i] += -zs[i] * 0.02 * cooling;
          vx[i] *= 0.8; vy[i] *= 0.8; vz[i] *= 0.8;
          xs[i] += vx[i]; ys[i] += vy[i]; zs[i] += vz[i];
        }
      }

      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < count; i += 1) { cx += xs[i]; cy += ys[i]; cz += zs[i]; }
      cx /= count; cy /= count; cz /= count;
      let maxRadius = 0;
      for (let i = 0; i < count; i += 1) {
        xs[i] -= cx; ys[i] -= cy; zs[i] -= cz;
        maxRadius = Math.max(maxRadius, Math.hypot(xs[i], ys[i], zs[i]));
      }
      const normalize = maxRadius > 1e-6 ? 0.9 / maxRadius : 1;

      const positions = new Map();
      for (let i = 0; i < count; i += 1) {
        positions.set(String(nodes[i].id), {
          x: xs[i] * normalize,
          y: ys[i] * normalize,
          z: zs[i] * normalize,
        });
      }
      return positions;
    }

    /* ---------------- header entry ---------------- */

    function GraphIcon({ size = 14 }) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' },
      },
      h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' },
        h('path', { d: 'M6 7.5 12 5l6 3.5M6 7.5v8L12 19l6-4.5v-8M12 5v14' }),
        h('circle', { cx: 6, cy: 7.5, r: 1.8, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 18, cy: 7.5, r: 1.8, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 12, cy: 19, r: 1.8, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 12, cy: 5, r: 1.6, fill: 'currentColor', stroke: 'none' })));
    }

    function MemoryGraphAction() {
      const [hover, setHover] = React.useState(false);
      return h('button', {
        type: 'button',
        title: '把记忆库画成一张图',
        'aria-label': '记忆图谱',
        onClick: () => openStore.set(true),
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 6,
          height: 28, padding: '0 9px', marginRight: 4,
          border: `1px solid ${hover ? TOKEN.accentLine : TOKEN.border}`, borderRadius: 8,
          background: hover ? TOKEN.accentSoft : 'transparent',
          color: hover ? 'var(--mk-accent-ink)' : TOKEN.dim,
          font: 'inherit', fontSize: 12, lineHeight: '1', whiteSpace: 'nowrap',
          cursor: 'pointer', transition: 'background-color .15s ease, border-color .15s ease, color .15s ease',
        },
      }, h(GraphIcon, null), h('span', { style: { fontSize: 12 } }, '记忆图谱'));
    }

    /* ---------------- overlay ---------------- */

    const BACKDROP = {
      position: 'fixed', inset: 0, zIndex: 400, display: 'flex',
      alignItems: 'center', justifyContent: 'center',
      background: 'rgba(4,7,11,0.68)', pointerEvents: 'auto',
    };
    const DIALOG = {
      position: 'relative', display: 'flex', flexDirection: 'column',
      width: 'min(1180px, 94vw)', height: 'min(820px, 90vh)',
      background: TOKEN.bg, color: TOKEN.text,
      border: `1px solid ${TOKEN.border}`, borderRadius: 12,
      boxShadow: '0 28px 72px rgba(0,0,0,0.55)', overflow: 'hidden',
      fontFamily: TOKEN.font,
    };

    function Chip({ active, onClick, children, title }) {
      return h('button', {
        type: 'button', onClick, title,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 5,
          height: 24, padding: '0 9px', borderRadius: 999,
          border: `1px solid ${active ? TOKEN.accentLine : TOKEN.borderSoft}`,
          background: active ? TOKEN.accentSoft : 'transparent',
          color: active ? TOKEN.text : TOKEN.faint,
          font: 'inherit', fontSize: 11, cursor: 'pointer', whiteSpace: 'nowrap',
          transition: 'background-color .15s ease, border-color .15s ease, color .15s ease',
        },
      }, children);
    }

    function GraphButton({ onClick, title, label, children }) {
      const [hover, setHover] = React.useState(false);
      return h('button', {
        type: 'button', onClick, title, 'aria-label': title,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          minWidth: 28, height: 28, padding: '0 8px', borderRadius: 8,
          border: `1px solid ${hover ? TOKEN.accentLine : TOKEN.border}`, background: hover ? TOKEN.hover : 'transparent',
          color: hover ? TOKEN.text : TOKEN.dim, font: 'inherit', fontSize: 12, cursor: 'pointer',
          transition: 'background-color .15s ease, border-color .15s ease, color .15s ease',
        },
      }, children ?? label);
    }

    const KIND_RGB = {
      decision: [217, 154, 108],
      lesson: [224, 122, 122],
      fact: [126, 224, 198],
      state: [230, 200, 132],
      journal: [179, 161, 214],
      note: [143, 182, 217],
      goal: [240, 178, 122],
    };
    const FALLBACK_RGB = [148, 163, 184];
    const EDGE_RGB = {
      near: [143, 182, 217],
      tag: [217, 154, 108],
      supersede: [224, 122, 122],
    };

    const rgba = (rgb, alpha) =>
      `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp(alpha, 0, 1).toFixed(3)})`;

    function roundedRectPath(ctx, x, y, width, height, radius) {
      const r = Math.min(radius, width / 2, height / 2);
      if (typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, r);
        return;
      }
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + width, y, x + width, y + height, r);
      ctx.arcTo(x + width, y + height, x, y + height, r);
      ctx.arcTo(x, y + height, x, y, r);
      ctx.arcTo(x, y, x + width, y, r);
      ctx.closePath();
    }

    /*
     * Canvas 3D view: the layout stays fixed in place and the camera orbits it.
     * Nothing is written to disk here; all data comes from the props.
     */
    function GraphCanvas3D({ nodes, edges, positions, selectedId, hoverId, onHover, onSelect }) {
      const wrapRef = React.useRef(null);
      const canvasRef = React.useRef(null);
      const camRef = React.useRef({ yaw: 0.56, pitch: -0.3, zoom: 1, tx: 0, ty: 0, w: 0, h: 0 });
      const dragRef = React.useRef(null);
      const projectedRef = React.useRef([]);
      const latestRef = React.useRef({ nodes, edges, positions, selectedId, hoverId });
      latestRef.current = { nodes, edges, positions, selectedId, hoverId };

      const draw = React.useCallback(() => {
        const canvas = canvasRef.current;
        const wrap = wrapRef.current;
        if (!canvas || !wrap) return;

        const rect = wrap.getBoundingClientRect();
        const w = Math.max(1, Math.round(rect.width));
        const h = Math.max(1, Math.round(rect.height));
        const cam = camRef.current;
        cam.w = w;
        cam.h = h;

        const dpr = Math.min(2.5, window.devicePixelRatio || 1);
        const pixelW = Math.max(1, Math.round(w * dpr));
        const pixelH = Math.max(1, Math.round(h * dpr));
        if (canvas.width !== pixelW) canvas.width = pixelW;
        if (canvas.height !== pixelH) canvas.height = pixelH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        // Theme-aware canvas colours: read the CSS custom properties in effect right now
        // (canvas cannot use var()), so the 3D view follows light/dark switches.
        const cs = window.getComputedStyle(canvas);
        const cssVar = (name, fallback) => {
          const value = cs.getPropertyValue(name).trim();
          return value || fallback;
        };
        const parseHex = (value, fallback) => {
          const m = /^#([0-9a-fA-F]{6})$/.exec(String(value || '').trim());
          if (!m) return fallback;
          const n = parseInt(m[1], 16);
          return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        };
        const kindRgb = (kind) => parseHex(cssVar('--mk-kind-' + kind, ''), KIND_RGB[kind] ?? FALLBACK_RGB);
        const edgeRgb = (kind) => (kind === 'near' ? kindRgb('note') : kind === 'tag' ? kindRgb('decision') : kindRgb('lesson'));
        const accentRgb = parseHex(cssVar('--mk-accent', ''), [217, 154, 108]);
        const textRgb = parseHex(cssVar('--mk-text', ''), [226, 232, 240]);
        const mutedRgb = parseHex(cssVar('--mk-kind-fallback', ''), [148, 163, 184]);
        const labelBg = cssVar('--mk-graph-label-bg', 'rgba(15,20,27,0.94)');
        const labelText = cssVar('--mk-graph-label-text', 'rgba(226,232,240,0.86)');
        const labelFocus = cssVar('--mk-graph-label-focus', '#f2e4d8');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        projectedRef.current = [];
        if (w < 2 || h < 2) return;

        const current = latestRef.current;
        const list = current.nodes;
        if (!list.length) return;
        const selected = current.selectedId == null ? null : String(current.selectedId);
        const hovered = current.hoverId == null ? null : String(current.hoverId);
        let focusId = hovered ?? selected;

        const cosY = Math.cos(cam.yaw);
        const sinY = Math.sin(cam.yaw);
        const cosX = Math.cos(cam.pitch);
        const sinX = Math.sin(cam.pitch);
        const camDist = 3.2;
        const focal = Math.min(w, h) * 1.25 * cam.zoom;
        const zoomScale = Math.sqrt(cam.zoom);

        const projected = [];
        const byId = new Map();
        for (const node of list) {
          const id = String(node.id);
          const point = current.positions.get(id);
          if (!point) continue;
          const x1 = point.x * cosY + point.z * sinY;
          const z1 = -point.x * sinY + point.z * cosY;
          const y2 = point.y * cosX - z1 * sinX;
          const z2 = point.y * sinX + z1 * cosX;
          const denom = camDist - z2;
          const perspective = camDist / denom;
          const sx = w / 2 + cam.tx + (x1 * focal) / denom;
          const sy = h / 2 + cam.ty + (y2 * focal) / denom;
          const r = clamp((node.radius ?? 8) * 0.78 * perspective * zoomScale, 2.4, 26);
          const depthT = clamp((z2 + 0.95) / 1.9, 0, 1);
          const item = { id, node, sx, sy, z2, depthT, r };
          projected.push(item);
          byId.set(id, item);
        }
        projected.sort((a, b) => a.z2 - b.z2);
        projectedRef.current = projected;
        if (focusId && !byId.has(focusId)) focusId = null;

        const neighbours = new Set();
        if (focusId) {
          for (const edge of current.edges) {
            const a = String(edge.a);
            const b = String(edge.b);
            if (a === focusId) neighbours.add(b);
            else if (b === focusId) neighbours.add(a);
          }
        }

        // ---- links: barely visible by default, only the focused star is lit ----
        ctx.lineCap = 'round';
        for (const edge of current.edges) {
          const from = byId.get(String(edge.a));
          const to = byId.get(String(edge.b));
          if (!from || !to) continue;
          const touchesFocus = focusId
            ? (from.id === focusId || to.id === focusId)
            : false;
          if (focusId && !touchesFocus) continue;

          const rgb = edgeRgb(edge.kind);
          const supersede = edge.kind === 'supersede';
          let alpha;
          let width;
          if (focusId) {
            alpha = 0.9;
            width = 1.6;
          } else if (supersede) {
            alpha = 0.34 + 0.24 * ((from.depthT + to.depthT) / 2);
            width = 1;
          } else {
            const depth = (from.depthT + to.depthT) / 2;
            const tag = edge.kind === 'tag';
            alpha = (tag ? 0.075 : 0.055) + (tag ? 0.065 : 0.055) * depth;
            width = 0.8;
          }
          ctx.beginPath();
          ctx.moveTo(from.sx, from.sy);
          ctx.lineTo(to.sx, to.sy);
          ctx.strokeStyle = rgba(rgb, alpha);
          ctx.lineWidth = width;
          ctx.setLineDash(supersede ? [4, 3] : []);
          ctx.stroke();
        }
        ctx.setLineDash([]);

        // ---- nodes: far to near, depth fades the back of the cloud ----
        for (const item of projected) {
          const { id, node, sx, sy, r, depthT } = item;
          const isSelected = id === selected;
          const isHovered = id === hovered;
          const isFocus = id === focusId;
          const isNeighbour = neighbours.has(id);
          const dimmed = Boolean(focusId) && !isFocus && !isSelected && !isNeighbour;
          const rgb = kindRgb(node.kind);

          let alpha = 0.42 + 0.58 * depthT;
          if (node.status === 'archived') alpha *= 0.55;
          if (isFocus || isSelected) alpha = 1;
          else if (isNeighbour) alpha = Math.max(alpha, 0.78);
          if (dimmed) alpha *= 0.16;

          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fillStyle = rgba(rgb, alpha * (isFocus ? 0.4 : 0.3));
          ctx.fill();
          if (node.status === 'superseded') ctx.setLineDash([3, 2]);
          ctx.strokeStyle = rgba(rgb, alpha * 0.95);
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.setLineDash([]);

          if (isSelected || isHovered) {
            ctx.beginPath();
            ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
            ctx.strokeStyle = rgba(accentRgb, 0.95);
            ctx.lineWidth = 1.8;
            ctx.stroke();
          } else if (isNeighbour) {
            ctx.beginPath();
            ctx.arc(sx, sy, r + 3, 0, Math.PI * 2);
            ctx.strokeStyle = rgba(textRgb, 0.38);
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        // ---- labels: only when there is a focus, so the resting view stays clean ----
        if (focusId) {
          const labelIds = new Set(neighbours);
          labelIds.add(focusId);
          if (selected) labelIds.add(selected);
          const labelled = [];
          for (const id of labelIds) {
            const item = byId.get(id);
            if (item) labelled.push(item);
          }
          labelled.sort((a, b) => b.z2 - a.z2);
          ctx.font = '11px system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const item of labelled) {
            const text = clip(item.node.title ?? `#${item.id}`, 22);
            const boxW = Math.ceil(ctx.measureText(text).width) + 14;
            const boxH = 20;
            let bx = item.sx - boxW / 2;
            let by = item.sy + item.r + 5;
            if (by + boxH > h - 4) by = item.sy - item.r - 5 - boxH;
            bx = clamp(bx, 4, Math.max(4, w - boxW - 4));
            by = clamp(by, 4, Math.max(4, h - boxH - 4));
            roundedRectPath(ctx, bx, by, boxW, boxH, 6);
            ctx.fillStyle = labelBg;
            ctx.fill();
            ctx.strokeStyle = item.id === focusId
              ? rgba(accentRgb, 0.68)
              : rgba(mutedRgb, 0.24);
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = item.id === focusId ? labelFocus : labelText;
            ctx.fillText(text, bx + boxW / 2, by + boxH / 2 + 0.5);
          }
        }
      }, []);

      const hitTest = React.useCallback((clientX, clientY) => {
        const canvas = canvasRef.current;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        const projected = projectedRef.current;
        for (let i = projected.length - 1; i >= 0; i -= 1) {
          const item = projected[i];
          const dx = x - item.sx;
          const dy = y - item.sy;
          const hitRadius = Math.max(item.r + 4, 10);
          if (dx * dx + dy * dy <= hitRadius * hitRadius) return item;
        }
        return null;
      }, []);

      const zoomBy = (factor) => {
        const cam = camRef.current;
        cam.zoom = clamp(cam.zoom * factor, 0.45, 3.6);
        draw();
      };

      const resetCamera = () => {
        const cam = camRef.current;
        cam.yaw = 0.56;
        cam.pitch = -0.3;
        cam.zoom = 1;
        cam.tx = 0;
        cam.ty = 0;
        draw();
      };

      React.useEffect(() => {
        draw();
      });

      React.useEffect(() => {
        const wrap = wrapRef.current;
        const canvas = canvasRef.current;
        if (!wrap || !canvas) return undefined;
        draw();

        let observer = null;
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => draw());
          observer.observe(wrap);
        }
        const onWindowResize = () => draw();
        window.addEventListener('resize', onWindowResize);
        // Redraw when DSH switches between light and dark while the graph is open:
        // the stylesheet flips --mk-* at once, the canvas colours are read at draw time.
        let themeObserver = null;
        if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
          themeObserver = new MutationObserver(() => draw());
          themeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
        }

        const onWheel = (event) => {
          event.preventDefault();
          const cam = camRef.current;
          const rect = canvas.getBoundingClientRect();
          if (cam.w < 2 || cam.h < 2) return;
          const previous = cam.zoom;
          const next = clamp(previous * Math.exp(-event.deltaY * 0.0012), 0.45, 3.6);
          if (next === previous) return;
          const px = event.clientX - rect.left;
          const py = event.clientY - rect.top;
          const mx = px - cam.w / 2 - cam.tx;
          const my = py - cam.h / 2 - cam.ty;
          const ratio = next / previous - 1;
          cam.tx -= mx * ratio;
          cam.ty -= my * ratio;
          cam.zoom = next;
          draw();
        };
        canvas.addEventListener('wheel', onWheel, { passive: false });

        return () => {
          if (observer) observer.disconnect();
          if (themeObserver) themeObserver.disconnect();
          window.removeEventListener('resize', onWindowResize);
          canvas.removeEventListener('wheel', onWheel);
        };
      }, [draw]);

      const onPointerDown = (event) => {
        if (event.button !== 0 && event.button !== 2) return;
        const cam = camRef.current;
        const pan = event.button === 2 || event.shiftKey;
        dragRef.current = {
          pointerId: event.pointerId,
          sx: event.clientX,
          sy: event.clientY,
          yaw: cam.yaw,
          pitch: cam.pitch,
          tx: cam.tx,
          ty: cam.ty,
          pan,
          moved: false,
        };
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch { /* capture is best-effort */ }
        event.currentTarget.style.cursor = pan ? 'move' : 'grabbing';
      };

      const onPointerMove = (event) => {
        const drag = dragRef.current;
        if (drag && drag.pointerId === event.pointerId) {
          const dx = event.clientX - drag.sx;
          const dy = event.clientY - drag.sy;
          if (!drag.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) drag.moved = true;
          const cam = camRef.current;
          if (drag.pan) {
            cam.tx = drag.tx + dx;
            cam.ty = drag.ty + dy;
          } else {
            cam.yaw = drag.yaw + dx * 0.008;
            cam.pitch = clamp(drag.pitch + dy * 0.008, -1.45, 1.45);
          }
          event.currentTarget.style.cursor = drag.pan ? 'move' : 'grabbing';
          draw();
          return;
        }
        const hit = hitTest(event.clientX, event.clientY);
        event.currentTarget.style.cursor = hit ? 'pointer' : 'grab';
        onHover(hit ? hit.id : null);
      };

      const finishPointer = (event, cancelled) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        dragRef.current = null;
        try {
          event.currentTarget.releasePointerCapture?.(event.pointerId);
        } catch { /* capture may already be gone */ }
        if (cancelled) {
          event.currentTarget.style.cursor = 'grab';
          onHover(null);
          return;
        }
        const hit = hitTest(event.clientX, event.clientY);
        event.currentTarget.style.cursor = hit ? 'pointer' : 'grab';
        onHover(hit ? hit.id : null);
        if (drag.moved || drag.pan) return;
        onSelect(hit ? hit.id : null);
      };

      const onPointerLeave = (event) => {
        if (dragRef.current) return;
        event.currentTarget.style.cursor = 'grab';
        onHover(null);
      };

      return h('div', {
        ref: wrapRef,
        style: { position: 'absolute', inset: 0, overflow: 'hidden' },
      },
      h('canvas', {
        ref: canvasRef,
        role: 'img',
        'aria-label': `记忆图谱 3D 视图：${nodes.length} 个节点、${edges.length} 条连线。拖动旋转视角，右键或按住 Shift 拖动平移，滚轮缩放。`,
        onPointerDown,
        onPointerMove,
        onPointerUp: (event) => finishPointer(event, false),
        onPointerCancel: (event) => finishPointer(event, true),
        onPointerLeave,
        onContextMenu: (event) => event.preventDefault(),
        onDoubleClick: resetCamera,
        style: {
          width: '100%', height: '100%', display: 'block',
          touchAction: 'none', cursor: 'grab', userSelect: 'none',
        },
      }),
      h('div', {
        style: {
          position: 'absolute', left: 12, bottom: 12, display: 'flex', gap: 6,
          background: TOKEN.bg, padding: 4, borderRadius: 8,
          border: `1px solid ${TOKEN.borderSoft}`,
        },
      },
      h(GraphButton, { title: '放大', onClick: () => zoomBy(1.25), children: '＋' }),
      h(GraphButton, { title: '缩小', onClick: () => zoomBy(0.8), children: '－' }),
      h(GraphButton, {
        title: '复位视角（双击画布同效）',
        onClick: resetCamera,
        children: '⤢',
      })),
      h('div', {
        style: {
          position: 'absolute', right: 12, bottom: 16,
          pointerEvents: 'none', userSelect: 'none',
          fontSize: 11, lineHeight: 1.4, color: 'var(--mk-text-3)',
          textAlign: 'right', maxWidth: 'calc(100% - 140px)',
        },
      }, '拖动旋转 · 右键 / Shift 拖动平移 · 滚轮缩放 · 点节点看内容'));
    }

    function Legend() {
      return h('div', {
        style: { display: 'flex', flexWrap: 'wrap', gap: '6px 10px', fontSize: 11, color: TOKEN.faint },
      },
      Object.entries(KIND_META).map(([kind, meta]) => h('span', {
        key: `kind-${kind}`, title: kind,
        style: { display: 'inline-flex', alignItems: 'center', gap: 5 },
      }, h('span', { style: { width: 8, height: 8, borderRadius: '50%', background: meta.color } }), meta.label)),
      Object.entries(EDGE_META).map(([kind, meta]) => h('span', {
        key: `edge-${kind}`,
        style: { display: 'inline-flex', alignItems: 'center', gap: 5 },
      }, h('span', {
        style: {
          width: 14, height: 0, borderTop: `2px ${meta.dash ? 'dashed' : 'solid'} ${meta.color}`,
        },
      }), meta.label)));
    }

    function MemoryGraphOverlay() {
      const open = useStore(openStore);
      return open ? h(GraphDialog) : null;
    }

    function GraphDialog() {
      const [phase, setPhase] = React.useState('loading');
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState('');
      const [project, setProject] = React.useState('*');
      const [showArchived, setShowArchived] = React.useState(false);
      const [kindFilter, setKindFilter] = React.useState({});
      const [edgeFilter, setEdgeFilter] = React.useState({ near: true, tag: true, supersede: true });
      const [selectedId, setSelectedId] = React.useState(null);
      const [entry, setEntry] = React.useState(null);
      const [entryError, setEntryError] = React.useState('');
      const [hoverId, setHoverId] = React.useState(null);

      const closeRef = React.useRef(null);

      const close = React.useCallback(() => openStore.set(false), []);

      /** Load the graph; keeps the dialog open on failure so the error is readable. */
      const load = React.useCallback(async (signal) => {
        setPhase('loading');
        setError('');
        try {
          const res = await fetch('/dsh-memory-kit/graph', {
            headers: { accept: 'application/json' },
            signal,
          });
          const body = await res.json().catch(() => null);
          if (!res.ok || !body?.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
          setData(body);
          setKindFilter(Object.fromEntries(Object.keys(body.kinds ?? {}).map((kind) => [kind, true])));
          setPhase('ready');
        } catch (cause) {
          if (cause?.name === 'AbortError') return;
          setError(cause?.message ?? String(cause));
          setPhase('error');
        }
      }, []);

      React.useEffect(() => {
        const controller = new AbortController();
        load(controller.signal);
        closeRef.current?.focus();
        return () => controller.abort();
      }, [load]);

      React.useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
          }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
      }, [close]);

      const visibleNodes = React.useMemo(() => {
        if (!data) return [];
        return data.nodes.filter((node) => {
          if (!showArchived && node.status === 'archived') return false;
          if (project !== '*' && node.project !== project) return false;
          return kindFilter[node.kind] !== false;
        });
      }, [data, project, showArchived, kindFilter]);

      const visibleIds = React.useMemo(
        () => new Set(visibleNodes.map((node) => String(node.id))),
        [visibleNodes],
      );

      const visibleEdges = React.useMemo(() => {
        if (!data) return [];
        return data.edges.filter((edge) => {
          if (!visibleIds.has(String(edge.a)) || !visibleIds.has(String(edge.b))) return false;
          return (edge.types ?? [edge.kind]).some((kind) => edgeFilter[kind] !== false);
        });
      }, [data, visibleIds, edgeFilter]);

      const positions = React.useMemo(() => {
        if (!visibleNodes.length) return new Map();
        return layoutGraph3D(visibleNodes, visibleEdges);
      }, [visibleNodes, visibleEdges]);

      const nodeById = React.useMemo(() => {
        const map = new Map();
        for (const node of visibleNodes) map.set(String(node.id), node);
        return map;
      }, [visibleNodes]);

      React.useEffect(() => {
        if (!selectedId) { setEntry(null); setEntryError(''); return undefined; }
        const controller = new AbortController();
        let alive = true;
        setEntry(null);
        setEntryError('');
        (async () => {
          try {
            const res = await fetch(`/dsh-memory-kit/entry?id=${encodeURIComponent(selectedId)}`, {
              headers: { accept: 'application/json' },
              signal: controller.signal,
            });
            const body = await res.json().catch(() => null);
            if (!res.ok || !body?.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
            if (alive) setEntry(body.entry);
          } catch (cause) {
            if (cause?.name === 'AbortError' || !alive) return;
            setEntryError(cause?.message ?? String(cause));
          }
        })();
        return () => { alive = false; controller.abort(); };
      }, [selectedId]);

      const connected = React.useMemo(() => {
        const map = new Map();
        if (!selectedId) return [];
        for (const edge of visibleEdges) {
          const a = String(edge.a);
          const b = String(edge.b);
          if (a === String(selectedId) && nodeById.has(b)) map.set(b, nodeById.get(b));
          if (b === String(selectedId) && nodeById.has(a)) map.set(a, nodeById.get(a));
        }
        return [...map.values()].slice(0, 10);
      }, [visibleEdges, selectedId, nodeById]);

      const header = h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '12px 16px', borderBottom: `1px solid ${TOKEN.borderSoft}`,
          background: TOKEN.bg,
        },
      },
      h('span', { style: { display: 'inline-flex', color: TOKEN.accent } }, h(GraphIcon, { size: 17 })),
      h('span', { style: { fontSize: 15, fontWeight: 700, letterSpacing: 'normal' } }, '记忆图谱'),
      h('span', {
        style: {
          fontSize: 10, lineHeight: '16px', padding: '0 6px', borderRadius: 999,
          border: `1px solid ${TOKEN.accentLine}`, color: TOKEN.accent, background: TOKEN.accentSoft,
          letterSpacing: '0.04em', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        },
      }, '3D'),
      h('span', { style: { fontSize: 11, color: TOKEN.faint } },
        phase === 'ready' && data
          ? `${visibleNodes.length} / ${data.nodes.length} 个条目 · ${visibleEdges.length} 条连线`
          : '记忆库'),
      phase === 'ready' && data
        ? h('span', {
          title: data.vectorEnabled ? '已启用 embedding：检索与图谱会使用语义相近' : '纯文本模式：关键词 / 子串 / 标签检索；配置 embedding 后更强',
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11,
            color: TOKEN.dim, whiteSpace: 'nowrap',
          },
        },
        h('span', {
          style: {
            width: 6, height: 6, borderRadius: '50%',
            background: data.vectorEnabled ? TOKEN.ok : TOKEN.faint,
          },
        }),
        `${data.backend === 'mariadb' ? 'MariaDB' : 'SQLite'} · ${data.vectorEnabled ? '语义检索' : '文本检索'}`)
        : null,
      h('div', { style: { flex: 1 } }),
      phase === 'ready' ? h(GraphButton, { title: '刷新', onClick: () => load() }, '刷新') : null,
      h(GraphButton, { title: '关闭', onClick: close, children: '✕' }));

      const toolbar = phase !== 'ready' || !data ? null : h('div', {
        style: {
          display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8,
          padding: '8px 16px', borderBottom: `1px solid ${TOKEN.borderSoft}`,
          background: 'var(--mk-toolbar-bg)',
        },
      },
      h('select', {
        value: project,
        onChange: (event) => setProject(event.target.value),
        title: '按项目过滤',
        style: {
          ...NATIVE_SELECT_STYLE,
          height: 24, borderRadius: 6,
          border: `1px solid ${TOKEN.border}`, font: 'inherit', fontSize: 11, padding: '0 6px',
        },
      },
      h('option', { value: '*', style: NATIVE_OPTION_STYLE }, `全部项目 (${data.projects.length})`),
      data.projects.map((key) => h('option', { key, value: key, style: NATIVE_OPTION_STYLE }, key))),
      Object.keys(data.kinds ?? {}).sort().map((kind) => {
        const meta = kindMeta(kind);
        const active = kindFilter[kind] !== false;
        return h(Chip, {
          key: `chip-kind-${kind}`,
          active,
          title: `${active ? '隐藏' : '显示'}${meta.label}`,
          onClick: () => setKindFilter((current) => ({ ...current, [kind]: !active })),
        },
        h('span', { style: { width: 7, height: 7, borderRadius: '50%', background: meta.color } }),
        `${meta.label} ${data.kinds[kind]}`);
      }),
      h('span', { style: { width: 1, height: 16, background: TOKEN.borderSoft } }),
      Object.entries(EDGE_META).map(([kind, meta]) => h(Chip, {
        key: `chip-edge-${kind}`,
        active: edgeFilter[kind] !== false,
        title: `${edgeFilter[kind] !== false ? '隐藏' : '显示'}「${meta.label}」连线`,
        onClick: () => setEdgeFilter((current) => ({ ...current, [kind]: current[kind] === false })),
      },
      h('span', {
        style: { width: 12, height: 0, borderTop: `2px ${meta.dash ? 'dashed' : 'solid'} ${meta.color}` },
      }), meta.label)),
      h('div', { style: { flex: 1 } }),
      h(Chip, {
        active: showArchived,
        title: '是否显示已归档条目',
        onClick: () => setShowArchived((current) => !current),
      }, '含归档'));

      let canvas;
      if (phase === 'loading') {
        canvas = h('div', { style: { padding: 24, color: TOKEN.dim, fontSize: 12 } }, '正在读取记忆库…');
      } else if (phase === 'error') {
        canvas = h('div', { style: { padding: 24, color: 'var(--mk-kind-lesson)', fontSize: 12, whiteSpace: 'pre-wrap' } },
          `读取失败：${error}`,
          h('div', { style: { marginTop: 10 } },
            h(GraphButton, { title: '重试', onClick: () => load(), children: '重试' })));
      } else {
        canvas = h(GraphCanvas3D, {
          nodes: visibleNodes,
          edges: visibleEdges,
          positions,
          selectedId,
          hoverId,
          onHover: setHoverId,
          onSelect: setSelectedId,
        });
      }

      const detail = h('div', {
        style: {
          width: 320, flex: '0 0 320px', borderLeft: `1px solid ${TOKEN.borderSoft}`,
          display: 'flex', flexDirection: 'column', minHeight: 0, background: TOKEN.bg,
        },
      },
      h('div', {
        style: {
          padding: '10px 14px', borderBottom: `1px solid ${TOKEN.borderSoft}`,
          fontSize: 11, color: TOKEN.faint,
        },
      }, selectedId ? `条目 #${selectedId}` : '点一个节点看内容'),
      h('div', {
        style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '12px 14px', fontSize: 12, lineHeight: 1.6 },
      },
      !selectedId
        ? h('div', { style: { color: TOKEN.faint } },
          '节点大小跟正文长度相关；虚线圆表示这条记录已被更新的一条取代。拖动旋转，右键或按住 Shift 拖动平移，滚轮缩放；悬停或点选节点会高亮与它相连的连线并显示标签。')
        : entryError
          ? h('div', { style: { color: 'var(--mk-kind-lesson)', whiteSpace: 'pre-wrap' } }, `读取失败：${entryError}`)
          : !entry
            ? h('div', { style: { color: TOKEN.faint } }, '读取中…')
            : h('div', null,
              h('div', { style: { fontSize: 13, fontWeight: 600, lineHeight: 1.45 } }, entry.title),
              h('div', {
                style: { display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0 10px' },
              },
              h('span', {
                style: {
                  display: 'inline-flex', alignItems: 'center', gap: 5, padding: '1px 8px',
                  borderRadius: 999, fontSize: 11, color: kindMeta(entry.kind).color,
                  border: `1px solid color-mix(in srgb, ${kindMeta(entry.kind).color} 34%, transparent)`,
                },
              }, kindMeta(entry.kind).label),
              h('span', {
                style: {
                  padding: '1px 8px', borderRadius: 999, fontSize: 11, color: TOKEN.dim,
                  border: `1px solid ${TOKEN.borderSoft}`,
                },
              }, STATUS_LABEL[entry.status] ?? entry.status),
              h('span', {
                style: {
                  padding: '1px 8px', borderRadius: 999, fontSize: 11, color: TOKEN.faint,
                  border: `1px solid ${TOKEN.borderSoft}`,
                },
              }, entry.project)),
              entry.body
                ? h('div', {
                  style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: TOKEN.text },
                }, String(entry.body))
                : null,
              Array.isArray(entry.tags) && entry.tags.length
                ? h('div', {
                  style: { marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 5 },
                }, entry.tags.map((tag) => h('span', {
                  key: tag,
                  style: {
                    padding: '1px 7px', borderRadius: 6, fontSize: 10.5, color: TOKEN.dim,
                    background: TOKEN.hover, border: `1px solid ${TOKEN.borderSoft}`,
                  },
                }, `#${tag}`)))
                : null,
              h('div', { style: { marginTop: 12, fontSize: 11, color: TOKEN.faint } },
                `更新于 ${shortDate(entry.updated_at)}`),
              entry.superseded_by
                ? h('div', { style: { marginTop: 8, fontSize: 11, color: 'var(--mk-kind-lesson)' } },
                  `这条已被 #${entry.superseded_by} 取代`,
                  h('button', {
                    type: 'button',
                    onClick: () => setSelectedId(String(entry.superseded_by)),
                    style: {
                      marginLeft: 6, padding: 0, border: 'none', background: 'none',
                      color: TOKEN.accent, font: 'inherit', fontSize: 11, cursor: 'pointer',
                    },
                  }, '查看'))
                : null,
              connected.length
                ? h('div', { style: { marginTop: 14 } },
                  h('div', { style: { fontSize: 11, color: TOKEN.faint, marginBottom: 4 } }, '相邻条目'),
                  connected.map((node) => h('button', {
                    key: `near-${node.id}`,
                    type: 'button',
                    onClick: () => setSelectedId(String(node.id)),
                    style: {
                      display: 'flex', alignItems: 'baseline', gap: 6, width: '100%',
                      padding: '3px 0', border: 'none', background: 'none', textAlign: 'left',
                      color: TOKEN.dim, font: 'inherit', fontSize: 11.5, cursor: 'pointer',
                    },
                  },
                  h('span', {
                    style: { width: 6, height: 6, borderRadius: '50%', flex: '0 0 6px', background: kindMeta(node.kind).color },
                  }),
                  h('span', { style: { flex: 1 } }, clip(node.title, 26)))))
                : null)),
      h('div', {
        style: { padding: '8px 14px', borderTop: `1px solid ${TOKEN.borderSoft}` },
      }, h(Legend)));

      return h('div', {
        style: BACKDROP,
        onMouseDown: (event) => { if (event.target === event.currentTarget) close(); },
      },
      h('div', { style: DIALOG, role: 'dialog', 'aria-modal': 'true', 'aria-label': '记忆图谱' },
        header,
        toolbar,
        h('div', {
          style: { flex: '1 1 auto', display: 'flex', minHeight: 0 },
        },
        h('div', {
          style: { flex: '1 1 auto', minWidth: 0, position: 'relative', background: TOKEN.canvas },
        },
        canvas,
        phase === 'ready' && positions.size === 0
          ? h('div', {
            style: {
              position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: TOKEN.faint, fontSize: 12, pointerEvents: 'none',
            },
          }, '没有符合筛选条件的条目')
          : null),
        detail)));
    }

    /* ================================================================ *
     * 记忆系统管理 · 可视化工作台（左侧菜单条目 + 主区域面板）
     *   上半：记忆系统自身（状态、统计、最近条目、3D 图谱入口）
     *   下半：MariaDB 11.8.8 实例（健康、数据库列表、建库、账号与授权）
     * ================================================================ */

    const WORKBENCH_CSS = [
      '.mk-wb *{box-sizing:border-box}',
      '.mk-wb-input{transition:border-color .15s ease,box-shadow .15s ease}',
      '.mk-wb-input::placeholder{color:var(--mk-text-3)}',
      '.mk-wb-input:focus{border-color:var(--mk-accent) !important;box-shadow:0 0 0 3px var(--mk-focus-ring)}',
      '.mk-wb-btn{cursor:pointer;transition:background-color .15s ease,border-color .15s ease,color .15s ease}',
      '.mk-wb-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.mk-wb-btn.primary:hover:not(:disabled){background:var(--mk-accent-hover) !important;border-color:var(--mk-accent-hover) !important}',
      '.mk-wb-btn.ghost:hover:not(:disabled){background:var(--mk-hover) !important;color:var(--mk-text) !important;border-color:var(--mk-border) !important}',
      '.mk-wb-row:hover{background:var(--mk-toolbar-bg)}',
      '.mk-wb-scroll{scrollbar-width:thin;scrollbar-color:var(--mk-border) transparent}',
    ].join('\n');

    const wbInput = (extra) => ({
      width: '100%', height: 34, padding: '0 10px', borderRadius: 8,
      border: `1px solid ${PI.border}`, background: PI.base, color: PI.text,
      font: 'inherit', fontSize: 13, outline: 'none', ...extra,
    });
    const wbBtn = (kind, extra) => kind === 'primary'
      ? {
        height: 34, padding: '0 16px', borderRadius: 8, border: `1px solid ${PI.accent}`,
        background: PI.accent, color: 'var(--mk-on-accent)', font: 'inherit', fontSize: 13, fontWeight: 600,
        whiteSpace: 'nowrap', ...extra,
      }
      : {
        height: 30, padding: '0 12px', borderRadius: 8, border: `1px solid ${PI.border}`,
        background: 'transparent', color: PI.secondary, font: 'inherit', fontSize: 12,
        whiteSpace: 'nowrap', ...extra,
      };
    const wbTable = { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 };
    const wbTh = { textAlign: 'left', color: PI.muted, fontWeight: 500, fontSize: 11.5, letterSpacing: '.03em', padding: '7px 10px', borderBottom: `1px solid ${PI.borderSoft}`, whiteSpace: 'nowrap' };
    const wbTd = { padding: '9px 10px', borderBottom: `1px solid ${PI.borderSoft}`, verticalAlign: 'middle' };
    const wbCode = { padding: '1px 6px', borderRadius: 5, background: PI.base, border: `1px solid ${PI.borderSoft}`, color: PI.text, fontSize: 12 };

    function MemoryWorkbenchIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        h('ellipse', { cx: 10.5, cy: 5.5, rx: 6.5, ry: 2.7 }),
        h('path', { d: 'M4 5.5v6.2c0 1.5 2.9 2.7 6.5 2.7s6.5-1.2 6.5-2.7V5.5' }),
        h('path', { d: 'M4 11.7v6.1c0 1.5 2.9 2.7 6.5 2.7' }),
        h('circle', { cx: 18.2, cy: 17.3, r: 3.2, stroke: PI.accent }),
        h('path', { d: 'M16.9 17.3l.95.95 1.8-1.9', stroke: PI.accent }));
    }

    // Modified by dsh-memory-kit contributors 2026-12-30: restyle the embedded ledger board
    // so that it shares the workbench palette (warm orange accent / mint status / dark slate).
    const LEDGER_EMBED_CSS = [
      '.mk-wb .plb-board{height:auto;min-height:0;overflow:visible;padding:0;background:transparent;color:var(--mk-text);font-size:13px;line-height:1.55;font-family:inherit}',
      '.mk-wb .plb-board *{box-sizing:border-box}',
      '.mk-wb .plb-board .plb-head,.mk-wb .plb-board .plb-actions,.mk-wb .plb-board .plb-tabs{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.mk-wb .plb-board input,.mk-wb .plb-board select,.mk-wb .plb-board textarea,.mk-wb .plb-board .plb-button{font:inherit;color:var(--mk-text);background:var(--mk-base);border:1px solid var(--mk-border);border-radius:8px;padding:7px 10px;max-width:100%;min-width:0}',
      '.mk-wb .plb-board input::placeholder,.mk-wb .plb-board textarea::placeholder{color:var(--mk-text-3)}',
      '.mk-wb .plb-board input:focus-visible,.mk-wb .plb-board textarea:focus-visible,.mk-wb .plb-board select:focus-visible,.mk-wb .plb-board .plb-button:focus-visible{outline:2px solid var(--mk-accent);outline-offset:2px}',
      '.mk-wb .plb-board .plb-button{cursor:pointer;min-height:32px;text-align:left;background:var(--mk-surface)}',
      '.mk-wb .plb-board .plb-button:hover:not(:disabled){border-color:rgba(217,154,108,0.5);color:var(--mk-accent)}',
      '.mk-wb .plb-board .plb-button:disabled{opacity:0.5;cursor:not-allowed}',
      '.mk-wb .plb-board .plb-primary,.mk-wb .plb-board .plb-button[aria-current="true"]{border-color:var(--mk-accent);color:var(--mk-accent);background:var(--mk-accent-soft);font-weight:600}',
      '.mk-wb .plb-board .plb-tabs{gap:6px;margin:4px 0 14px;padding-bottom:10px;border-bottom:1px solid var(--mk-border-soft)}',
      '.mk-wb .plb-board .plb-grid{display:grid;grid-template-columns:minmax(180px,260px) minmax(0,1fr);gap:16px}',
      '.mk-wb .plb-board .plb-nav{min-width:0}',
      '.mk-wb .plb-board .plb-nav h3{font-size:13px;font-weight:600;color:var(--mk-text);margin:0 0 8px}',
      '.mk-wb .plb-board .plb-nav input{width:100%;margin-bottom:8px}',
      '.mk-wb .plb-board .plb-list{display:flex;flex-direction:column;gap:4px;max-height:55vh;overflow:auto}',
      '.mk-wb .plb-board .plb-list .plb-button{white-space:normal;overflow-wrap:anywhere;text-align:left}',
      '.mk-wb .plb-board .plb-editor{min-width:0;display:flex;flex-direction:column;gap:10px;background:var(--mk-surface);border:1px solid var(--mk-border-soft);border-radius:12px;padding:16px 18px}',
      '.mk-wb .plb-board .plb-editor h3{font-size:15px;font-weight:600;color:var(--mk-text);margin:0}',
      '.mk-wb .plb-board .plb-text{width:100%;min-height:320px;font-family:ui-monospace,monospace !important;background:var(--mk-base);color:var(--mk-text);line-height:1.7}',
      '.mk-wb .plb-board .plb-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
      '.mk-wb .plb-board .plb-field{display:flex;flex-direction:column;gap:4px}',
      '.mk-wb .plb-board .plb-field textarea{min-height:82px}',
      '.mk-wb .plb-board .plb-wide{grid-column:1/-1}',
      '.mk-wb .plb-board .plb-notice{padding:10px 12px;margin:8px 0;border:1px solid var(--mk-accent-line);border-radius:8px;background:var(--mk-accent-soft);overflow-wrap:anywhere}',
      '.mk-wb .plb-board .plb-error{color:var(--mk-danger);border-color:var(--mk-danger-line);background:var(--mk-danger-soft)}',
      '.mk-wb .plb-board .plb-muted{color:var(--mk-text-3);font-size:12px}',
      '.mk-wb .plb-board .plb-preview{white-space:pre-wrap;overflow-wrap:anywhere;max-height:55vh;overflow:auto;padding:12px;background:var(--mk-base);color:var(--mk-text-2);border:1px solid var(--mk-border-soft);border-radius:8px}',
      '.mk-wb .plb-board .plb-searchbox{flex:1;min-width:180px !important}',
      '.mk-wb .plb-board .plb-snippet{display:block;font-size:12px;color:var(--mk-text-3);margin-top:3px}',
      '.mk-wb .plb-board .plb-project{flex:1;max-width:520px !important;background:var(--mk-base);color:var(--mk-text)}',
      '.mk-wb .plb-board option{background:var(--mk-surface);color:var(--mk-text)}',
      '.mk-wb .plb-board .plb-drafts{margin:8px 0}',
      '.mk-wb .plb-board .plb-drafts summary{cursor:pointer}',
      '@media(max-width:700px){.mk-wb .plb-board .plb-grid{grid-template-columns:minmax(0,1fr)}.mk-wb .plb-board .plb-list{max-height:220px}.mk-wb .plb-board .plb-text{min-height:220px}}',
    ].join('\n');

    // Random password made of uppercase letters, lowercase letters and digits (at least one of
    // each class, shuffled). Look-alike characters (0/O, 1/l/I) are skipped so it is easy to copy.
    function generateDbPassword(length = 20) {
      const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
      const lower = 'abcdefghijkmnpqrstuvwxyz';
      const digits = '23456789';
      const all = upper + lower + digits;
      const c = (typeof globalThis !== 'undefined' && globalThis.crypto) ? globalThis.crypto : null;
      const rnd = (n) => {
        if (c && typeof c.getRandomValues === 'function') {
          const buf = new Uint32Array(1);
          const limit = Math.floor(4294967296 / n) * n;
          let v = 0;
          do { c.getRandomValues(buf); v = buf[0]; } while (v >= limit);
          return v % n;
        }
        return Math.floor(Math.random() * n);
      };
      const pick = (set) => set[rnd(set.length)];
      const chars = [pick(upper), pick(lower), pick(digits)];
      while (chars.length < length) chars.push(pick(all));
      for (let i = chars.length - 1; i > 0; i--) { const j = rnd(i + 1); const t = chars[i]; chars[i] = chars[j]; chars[j] = t; }
      return chars.join('');
    }

    // Copy text to the clipboard; resolves true on success, falls back to execCommand when the
    // async clipboard API is unavailable (e.g. older WebView / non-secure context).
    function copyTextToClipboard(text) {
      return new Promise((resolve) => {
        const fallback = () => {
          try {
            const ta = document.createElement('textarea');
            ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            const ok = document.execCommand ? document.execCommand('copy') : false;
            document.body.removeChild(ta); resolve(Boolean(ok));
          } catch (e) { resolve(false); }
        };
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => resolve(true), fallback);
            return;
          }
        } catch (e) { /* fall through */ }
        fallback();
      });
    }

    function WorkbenchPanel(props) {
      const [state, setState] = React.useState(null);
      const [loading, setLoading] = React.useState(true);
      const [fetchError, setFetchError] = React.useState('');
      const [busy, setBusy] = React.useState('');
      const [notice, setNotice] = React.useState(null);
      const [dbName, setDbName] = React.useState('');
      const [dbCollation, setDbCollation] = React.useState('utf8mb4_general_ci');
      const [dbInitSchema, setDbInitSchema] = React.useState(true);
      const [dbPassword, setDbPassword] = React.useState(() => generateDbPassword(20));
      const [dbPwCopied, setDbPwCopied] = React.useState(false);
      const [accUser, setAccUser] = React.useState('');
      const [accDb, setAccDb] = React.useState('');
      const [accMode, setAccMode] = React.useState('readwrite');
      const [accPassword, setAccPassword] = React.useState('');
      const [accSwitch, setAccSwitch] = React.useState(true);
      const [copied, setCopied] = React.useState(false);
      const [tab, setTab] = React.useState('overview');
      const [pEdit, setPEdit] = React.useState(null);

      const load = React.useCallback(async () => {
        try {
          const res = await fetch('/dsh-memory-kit/workbench', { credentials: 'same-origin', headers: { accept: 'application/json' } });
          let data = null;
          try { data = await res.json(); } catch (e) { data = null; }
          if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || `HTTP ${res.status}`);
          setState(data);
          setFetchError('');
          const dbs = ((data.server && data.server.databases) || []).filter((d) => !d.system);
          setAccDb((prev) => {
            if (prev && dbs.some((d) => d.name === prev)) return prev;
            const current = dbs.find((d) => d.name === data.kit.database);
            if (current) return current.name;
            const first = dbs.find((d) => d.utf8mb4);
            return first ? first.name : '';
          });
        } catch (err) {
          setFetchError(String(err && err.message ? err.message : err));
        } finally {
          setLoading(false);
        }
      }, []);

      React.useEffect(() => { load(); }, [load]);

      const act = React.useCallback(async (action, payload, onDone) => {
        setBusy(action);
        setNotice(null);
        setCopied(false);
        try {
          const res = await fetch('/dsh-memory-kit/workbench', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action, ...(payload || {}) }),
          });
          let data = null;
          try { data = await res.json(); } catch (e) { data = null; }
          if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || `HTTP ${res.status}`);
          setNotice({
            kind: data.password ? 'reveal' : 'ok', text: data.message || '已完成',
            password: data.password || '', passwordFile: data.passwordFile || '',
          });
          await load();
          if (onDone) onDone();
        } catch (err) {
          setNotice({ kind: 'err', text: String(err && err.message ? err.message : err) });
        } finally {
          setBusy('');
        }
      }, [load]);

      const copyPassword = () => {
        if (!notice || !notice.password) { setCopied(false); return; }
        copyTextToClipboard(notice.password).then((ok) => setCopied(ok));
      };
      const copyDbPassword = () => {
        if (!dbPassword) { setDbPwCopied(false); return; }
        copyTextToClipboard(dbPassword).then((ok) => setDbPwCopied(ok));
      };

      const server = (state && state.server) || {};
      const mem = (state && state.memory) || {};
      const kit = (state && state.kit) || {};
      const reachable = Boolean(server.reachable);
      const isAdmin = Boolean(server.isAdmin);
      const databases = (server.databases || []).filter((d) => !d.system);
      const systemCount = (server.databases || []).length - databases.length;
      const users = server.users || [];
      const accounts = users.filter((u) => !u.system);
      const systemAccounts = users.length - accounts.length;
      // MariaDB stores one grant record per account@host, so the same user name can appear several
      // times (e.g. appuser@127.0.0.1 / @192.168.1.% / @localhost). Show ONE row per account name
      // and list all of its hosts next to it, localhost and loopback first.
      const accountMap = new Map();
      for (const u of accounts) {
        const name = String(u.user);
        if (!accountMap.has(name)) accountMap.set(name, { user: name, hosts: [] });
        const group = accountMap.get(name);
        const host = String(u.host);
        if (!group.hosts.includes(host)) group.hosts.push(host);
      }
      const hostRank = (host) => (host === 'localhost' ? 0 : host === '127.0.0.1' ? 1 : host === '::1' ? 2 : 3);
      for (const group of accountMap.values()) group.hosts.sort((a, b) => (hostRank(a) - hostRank(b)) || a.localeCompare(b));
      const accountGroups = Array.from(accountMap.values());
      // Safety: once a working memory database is bound, never render any "设为记忆库" button or
      // the "让记忆系统使用这个账号与数据库" checkbox. A stray click would repoint the live
      // memory system at another database (possibly someone else's shared library). When the
      // binding is missing or broken (mem.ok false) the buttons stay available for first-time
      // setup / recovery; an intentional rebind afterwards is a manual config.json edit.
      const boundDatabase = String(kit.database || '').trim();
      const hasBoundLibrary = Boolean(boundDatabase) && Boolean(mem.ok);

      const chip = (text, tone) => {
        const tones = {
          ok: { color: PI.ok, background: 'var(--mk-ok-soft)', border: '1px solid var(--mk-ok-line)' },
          accent: { color: PI.accent, background: PI.accentSoft, border: `1px solid ${PI.accentLine}` },
          warn: { color: 'var(--mk-warn)', background: 'var(--mk-warn-soft)', border: '1px solid var(--mk-warn-line)' },
          danger: { color: 'var(--mk-danger)', background: 'var(--mk-danger-soft)', border: '1px solid var(--mk-danger-line)' },
          muted: { color: PI.muted, background: 'transparent', border: `1px solid ${PI.borderSoft}` },
        };
        return h('span', {
          style: { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 8px', borderRadius: 999, fontSize: 11, lineHeight: '18px', whiteSpace: 'nowrap', ...(tones[tone] || tones.muted) },
        }, text);
      };
      const eyebrow = (text) => h('div', { style: { fontSize: 11, letterSpacing: '.08em', color: PI.muted, marginBottom: 6 } }, text);
      const sectionHead = (title, sub, right) => h('div', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, flexWrap: 'wrap' },
      },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', minWidth: 0 } },
          h('h3', { style: { margin: 0, fontSize: 15, fontWeight: 600, color: PI.text } }, title),
          sub ? h('span', { style: { fontSize: 12, color: PI.muted, wordBreak: 'break-all' } }, sub) : null),
        right || null);
      const card = (children, extra) => h('section', {
        style: { background: PI.surface, border: `1px solid ${PI.borderSoft}`, borderRadius: 12, padding: '18px 20px', ...(extra || {}) },
      }, children);
      const field = (label, control, flex) => h('div', { style: { flex: flex || '1 1 170px', minWidth: 140 } },
        h('div', { style: { fontSize: 12, color: PI.secondary, marginBottom: 5 } }, label), control);

      if (loading && !state) {
        return h('div', {
          className: 'mk-wb', style: { padding: '28px 30px', color: PI.secondary, background: PI.base, minHeight: '100%', fontFamily: PI.font, fontSize: 13 },
        }, '正在读取记忆系统与数据库状态…');
      }

      const header = h('div', {
        style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 18 },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 } },
          h('div', {
            style: { width: 40, height: 40, borderRadius: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', background: PI.accentSoft, border: `1px solid ${PI.accentLine}`, color: PI.accent, flex: '0 0 auto' },
          }, h(MemoryWorkbenchIcon)),
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { fontSize: 18, fontWeight: 650, color: PI.text, lineHeight: 1.3 } }, '记忆系统管理'),
            h('div', { style: { fontSize: 12, color: PI.muted, marginTop: 3 } }, '记忆库 · 项目 · 记忆台账 · MariaDB 实例管理（建库 / 建账号 / 授权 / 切换记忆库）'))),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          mem.ok ? chip(mem.backend === 'mariadb' ? '● 记忆系统在线' : '● 记忆系统在线 · SQLite 旧数据源', mem.backend === 'mariadb' ? 'ok' : 'warn') : chip('● 记忆系统未就绪', 'warn'),
          reachable ? chip(`● MariaDB ${server.version}`, 'ok') : chip('● MariaDB 未连接', 'warn'),
          h('button', {
            type: 'button', className: 'mk-wb-btn ghost', onClick: () => load(), style: wbBtn('ghost'),
          }, '刷新状态')));

      const noticeBanner = notice ? h('div', {
        style: {
          position: 'sticky', top: 0, zIndex: 30,
          display: 'flex', alignItems: 'flex-start', gap: 12, justifyContent: 'space-between',
          padding: '12px 16px', borderRadius: 10, marginBottom: 14, fontSize: 13, lineHeight: 1.6,
          border: `1px solid ${notice.kind === 'err' ? 'var(--mk-danger-line)' : notice.kind === 'reveal' ? PI.accentLine : 'var(--mk-ok-line)'}`,
          background: notice.kind === 'err' ? 'var(--mk-danger-soft)' : notice.kind === 'reveal' ? PI.accentSoft : 'var(--mk-ok-soft)',
          color: PI.text,
        },
      },
        h('div', { style: { minWidth: 0 } },
          h('div', null, notice.text),
          notice.kind === 'reveal' && notice.password ? h('div', { style: { marginTop: 8 } },
            h('div', { style: { fontSize: 12, color: PI.secondary, wordBreak: 'break-all' } }, `一次性密码（只显示这一次；也已写入受限文件 ${notice.passwordFile || ''}）：`),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' } },
              h('code', {
                style: { padding: '6px 10px', borderRadius: 8, background: PI.base, border: `1px solid ${PI.border}`, color: PI.accent, fontSize: 13, letterSpacing: '.04em', wordBreak: 'break-all', userSelect: 'all' },
              }, notice.password),
              h('button', { type: 'button', className: 'mk-wb-btn ghost', onClick: copyPassword, style: wbBtn('ghost') }, copied ? '已复制' : '复制密码'))) : null),
        h('button', { type: 'button', className: 'mk-wb-btn ghost', onClick: () => setNotice(null), style: wbBtn('ghost'), 'aria-label': '关闭提示' }, '关闭')) : null;

      const fetchBanner = fetchError ? h('div', {
        style: { padding: '10px 14px', borderRadius: 10, marginBottom: 14, fontSize: 12.5, lineHeight: 1.6, border: '1px solid var(--mk-danger-line)', background: 'var(--mk-danger-soft)', color: 'var(--mk-danger)', wordBreak: 'break-word' },
      }, `读取工作台状态失败：${fetchError}`) : null;

      const counts = mem.counts || {};
      const store = mem.store || {};
      const overviewGrid = mem.ok ? h('div', {
        style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginBottom: 16 },
      }, [
        ['后端实例', mem.backend === 'mariadb' ? `MariaDB ${store.version || ''}` : 'SQLite（旧数据源）', mem.backend === 'mariadb' ? `服务器 ${kit.host || '—'}:${kit.port || ''} · utf8mb4` : 'SQLite 仅在迁移旧数据时兼容'],
        ['记忆条目', String(counts.total ?? 0), `在用 ${counts.active ?? 0} · 已取代 ${counts.superseded ?? 0} · 归档 ${counts.archived ?? 0}`],
        ['向量记忆', mem.embedding && mem.embedding.enabled ? '已启用' : '纯文本模式', mem.embedding && mem.embedding.enabled ? `${mem.embedding.model || ''} · ${mem.embeddedRows ?? 0} 条带向量` : '未配置 embedding（可选但推荐）'],
        ['当前记忆库', kit.database || '—', `${kit.user || '—'} @ ${kit.host || '—'}:${kit.port || ''} · 项目 ${mem.project || kit.project || 'default'}`],
      ].map(([label, value, sub]) => h('div', {
        key: label, style: { background: PI.surface, border: `1px solid ${PI.borderSoft}`, borderRadius: 12, padding: '14px 16px', minWidth: 0 },
      },
        h('div', { style: { fontSize: 11.5, color: PI.muted, letterSpacing: '.02em' } }, label),
        h('div', { title: value, style: { fontSize: 17, fontWeight: 600, color: PI.text, marginTop: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, value),
        h('div', { style: { fontSize: 11.5, color: PI.muted, marginTop: 5, lineHeight: 1.5, wordBreak: 'break-word' } }, sub)))) : null;

      const recent = mem.recent || [];
      const recentTable = recent.length
        ? h('div', { style: { overflowX: 'auto' } }, h('table', { style: wbTable },
          h('thead', null, h('tr', null, ['#', '标题', '类型', '状态', '更新时间'].map((t) => h('th', { key: t, style: wbTh }, t)))),
          h('tbody', null, recent.map((row) => h('tr', { key: row.id, className: 'mk-wb-row' },
            h('td', { style: { ...wbTd, color: PI.muted } }, `#${row.id}`),
            h('td', { title: row.title, style: { ...wbTd, color: PI.text, fontWeight: 500, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.title),
            h('td', { style: wbTd }, kindMeta(row.kind).label),
            h('td', { style: wbTd }, chip(STATUS_LABEL[row.status] || row.status, row.status === 'active' ? 'ok' : 'muted')),
            h('td', { style: { ...wbTd, color: PI.muted, whiteSpace: 'nowrap' } }, shortDate(row.updated_at)))))))
        : h('div', { style: { fontSize: 13, color: PI.muted, padding: '6px 0' } }, '还没有记忆条目。在对话里让 agent 调用 memory_write 写入第一条记忆。');

      const setupCard = card([
        sectionHead('还没有可用的记忆系统', '先安装 MariaDB 11.8.8 实例并完成配置'),
        h('div', { style: { fontSize: 13, color: PI.secondary, lineHeight: 1.8, wordBreak: 'break-all' } },
          '当前配置的后端：', h('b', { style: { color: PI.text } }, kit.adapter === 'sqlite' ? 'SQLite（旧数据源，仅迁移兼容）' : 'MariaDB 11.8.8'),
          ` · 配置文件 ${kit.configFile || ''}`),
        h('div', { style: { marginTop: 8, padding: '10px 12px', borderRadius: 8, background: PI.base, border: `1px solid ${PI.borderSoft}`, fontSize: 12.5, color: 'var(--mk-danger)', lineHeight: 1.6, wordBreak: 'break-word' } }, mem.error || '未知错误'),
        h('ol', { style: { margin: '12px 0 0', paddingLeft: 20, fontSize: 13, color: PI.secondary, lineHeight: 1.9 } },
          h('li', null, '加载安装技能 ', h('code', { style: wbCode }, 'dsh-memory-kit-mariadb-install'), '，让 agent 运行脚本安装 MariaDB 11.8.8 实例（校验下载、初始化、建库建账号、写入配置）。'),
          h('li', null, '本机已有 MariaDB 11.8.8 实例：在本页下方「MariaDB 实例与数据库」建库、再建账号并授权，然后点「设为记忆库」。'),
          h('li', null, '已有旧 SQLite 数据：加载迁移技能 ', h('code', { style: wbCode }, 'dsh-memory-kit-migrate'), '，把数据导入 MariaDB 后再切换。')),
      ]);

      const memoryCard = mem.ok ? card([
        sectionHead('记忆系统', `${mem.backend === 'mariadb' ? `MariaDB ${store.version || ''}` : 'SQLite'} · 配置 ${kit.configFile || ''}`,
          h('button', {
            type: 'button', className: 'mk-wb-btn primary', onClick: () => openStore.set(true), style: wbBtn('primary'),
          }, '打开 3D 记忆图谱')),
        mem.backend !== 'mariadb' ? h('div', {
          style: { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 8, background: 'var(--mk-warn-soft)', border: '1px solid var(--mk-warn-line)', fontSize: 12.5, color: 'var(--mk-warn)', lineHeight: 1.6, marginBottom: 12 },
        }, '当前仍指向旧 SQLite 数据源（仅用于旧数据读取与迁移）。请加载迁移技能 dsh-memory-kit-migrate，把数据导入 MariaDB 11.8.8 后切换到新库。') : null,
        h('div', { style: { fontSize: 12.5, color: PI.secondary, marginBottom: 10, lineHeight: 1.6 } },
          `项目 ${mem.project || kit.project || 'default'} · 共 ${counts.total ?? 0} 条记忆 · ${mem.embeddedRows ?? 0} 条带向量 · 显示最近 ${recent.length} 条`),
        recentTable,
      ]) : setupCard;

      const dbRows = databases.map((db) => h('tr', { key: db.name, className: 'mk-wb-row' },
        h('td', { style: wbTd },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('span', { style: { color: PI.text, fontWeight: db.current ? 600 : 500, fontSize: 13 } }, db.name),
            db.current ? chip('当前记忆库', 'accent') : null,
            db.memoryEntries !== null ? chip(`记忆表 ${db.memoryEntries} 条`, 'muted') : null)),
        h('td', { style: { ...wbTd, color: db.utf8mb4 ? PI.secondary : 'var(--mk-warn)', whiteSpace: 'nowrap' } }, `${db.charset} / ${db.collation}`),
        h('td', { style: { ...wbTd, color: PI.secondary, whiteSpace: 'nowrap' } }, `${db.tables} 表 · ${db.sizeMb < 0.01 ? '< 0.01' : db.sizeMb} MB`),
        h('td', { style: { ...wbTd, color: PI.secondary, whiteSpace: 'nowrap' } }, db.memoryEntries === null ? '—' : `${db.activeEntries ?? 0} 在用 / ${db.memoryEntries} 总`),
        h('td', { style: { ...wbTd, textAlign: 'right', whiteSpace: 'nowrap' } },
          db.current ? h('span', { style: { fontSize: 12, color: PI.muted } }, '使用中')
            : hasBoundLibrary ? null
              : h('button', {
                type: 'button', className: 'mk-wb-btn ghost', disabled: busy !== '' || !db.utf8mb4,
                title: db.utf8mb4 ? '把记忆系统切换到该数据库（用当前账号；若没有权限请先建账号并授权）' : '非 utf8mb4 字符集不能作为记忆库',
                onClick: () => act('kit-use', { database: db.name }), style: wbBtn('ghost'),
              }, '设为记忆库'))));

      const dbForm = isAdmin ? h('div', { style: { marginTop: 16, paddingTop: 16, borderTop: `1px solid ${PI.borderSoft}` } },
        eyebrow('建立新数据库'),
        h('div', { style: { fontSize: 12, color: PI.muted, lineHeight: 1.6, marginBottom: 10 } },
          '新数据库会同时创建与库名相同的专用账号（只授权这个库），并预填一个由大小写字母与数字组成的随机密码；创建前可复制或改成自己的密码。'),
        h('div', { style: { display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' } },
          field('数据库名', h('input', {
            className: 'mk-wb-input', value: dbName, placeholder: '例如 dsh_memory_agent2（字母、数字、下划线）', spellCheck: false, autoComplete: 'off',
            onChange: (e) => { setDbName(e.target.value); setDbPwCopied(false); }, style: wbInput(),
          }), '1 1 200px'),
          field('用户名（与数据库名相同）', h('input', {
            className: 'mk-wb-input', value: dbName.trim(), placeholder: '随数据库名自动填写', readOnly: true, tabIndex: -1,
            title: '用户名就是数据库名，无需另填',
            style: { ...wbInput(), color: PI.secondary, background: PI.base, cursor: 'default' },
          }), '0 1 170px'),
          field('密码（自动生成）', h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', {
              className: 'mk-wb-input', value: dbPassword, spellCheck: false, autoComplete: 'off',
              title: '由大小写字母与数字组成的随机密码，可自行修改（10–128 位）',
              onChange: (e) => { setDbPassword(e.target.value); setDbPwCopied(false); },
              style: { ...wbInput(), fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', letterSpacing: '.02em' },
            }),
            h('button', { type: 'button', className: 'mk-wb-btn ghost', onClick: copyDbPassword, style: { ...wbBtn('ghost'), whiteSpace: 'nowrap' } }, dbPwCopied ? '已复制' : '复制密码'),
            h('button', { type: 'button', className: 'mk-wb-btn ghost', onClick: () => { setDbPassword(generateDbPassword(20)); setDbPwCopied(false); }, title: '重新生成一个新的随机密码', style: { ...wbBtn('ghost'), whiteSpace: 'nowrap' } }, '重新生成')), '1 1 260px'),
          h('div', { style: { flex: '0 0 190px' } },
            h('div', { style: { fontSize: 12, color: PI.secondary, marginBottom: 5 } }, '字符集 / 排序规则'),
            h('select', {
              className: 'mk-wb-input', value: dbCollation, onChange: (e) => setDbCollation(e.target.value),
              style: { ...NATIVE_SELECT_STYLE, height: 34, padding: '0 8px', borderRadius: 8, border: `1px solid ${PI.border}`, font: 'inherit', fontSize: 13, width: '100%' },
            },
              h('option', { value: 'utf8mb4_general_ci', style: NATIVE_OPTION_STYLE }, 'utf8mb4_general_ci（推荐）'),
              h('option', { value: 'utf8mb4_unicode_ci', style: NATIVE_OPTION_STYLE }, 'utf8mb4_unicode_ci'),
              h('option', { value: 'utf8mb4_bin', style: NATIVE_OPTION_STYLE }, 'utf8mb4_bin'))),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: PI.secondary, height: 34, cursor: 'pointer', userSelect: 'none' } },
            h('input', { type: 'checkbox', checked: dbInitSchema, onChange: (e) => setDbInitSchema(e.target.checked), style: { accentColor: PI.accent, width: 14, height: 14, cursor: 'pointer' } }),
            '同时建立记忆表'),
          h('button', {
            type: 'button', className: 'mk-wb-btn primary', disabled: busy !== '' || !dbName.trim() || dbPassword.length < 10,
            title: dbPassword.length < 10 && dbPassword.length > 0 ? '密码至少 10 位' : '建立数据库，同时创建同名账号并授权',
            onClick: () => act('db-create', { name: dbName.trim(), username: dbName.trim(), password: dbPassword, collation: dbCollation, initSchema: dbInitSchema }, () => { setDbName(''); setDbPassword(generateDbPassword(20)); setDbPwCopied(false); }),
            style: wbBtn('primary'),
          }, busy === 'db-create' ? '正在建立…' : '建立数据库'))) : null;

      const accForm = isAdmin ? h('div', { style: { marginTop: 16, paddingTop: 16, borderTop: `1px solid ${PI.borderSoft}` } },
        eyebrow('建立数据库账号并授权'),
        !databases.length
          ? h('div', { style: { fontSize: 12.5, color: 'var(--mk-warn)' } }, '还没有可选的业务数据库，请先在上方建立数据库。')
          : h('div', { style: { display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' } },
            field('账号名', h('input', {
              className: 'mk-wb-input', value: accUser, placeholder: '例如 dsh_memory_agent2', spellCheck: false, autoComplete: 'off',
              onChange: (e) => setAccUser(e.target.value), style: wbInput(),
            })),
            field('授权数据库', h('select', {
              className: 'mk-wb-input', value: accDb, onChange: (e) => setAccDb(e.target.value),
              style: { ...NATIVE_SELECT_STYLE, height: 34, padding: '0 8px', borderRadius: 8, border: `1px solid ${PI.border}`, font: 'inherit', fontSize: 13, width: '100%' },
            }, databases.map((d) => h('option', { key: d.name, value: d.name, style: NATIVE_OPTION_STYLE }, d.name + (d.utf8mb4 ? '' : '（非 utf8mb4）'))))),
            field('权限', h('select', {
              className: 'mk-wb-input', value: accMode, onChange: (e) => setAccMode(e.target.value),
              style: { ...NATIVE_SELECT_STYLE, height: 34, padding: '0 8px', borderRadius: 8, border: `1px solid ${PI.border}`, font: 'inherit', fontSize: 13, width: '100%' },
            },
              h('option', { value: 'readwrite', style: NATIVE_OPTION_STYLE }, '读写（推荐）'),
              h('option', { value: 'readonly', style: NATIVE_OPTION_STYLE }, '只读'),
              h('option', { value: 'all', style: NATIVE_OPTION_STYLE }, '该库全部权限'))),
            field('密码（留空自动生成）', h('input', {
              className: 'mk-wb-input', type: 'password', value: accPassword, placeholder: '留空 = 自动生成 32 位字母+数字随机密码', autoComplete: 'new-password',
              onChange: (e) => setAccPassword(e.target.value), style: wbInput(),
            })),
            hasBoundLibrary ? null : h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: PI.secondary, height: 34, cursor: 'pointer', userSelect: 'none' } },
              h('input', { type: 'checkbox', checked: accSwitch, onChange: (e) => setAccSwitch(e.target.checked), style: { accentColor: PI.accent, width: 14, height: 14, cursor: 'pointer' } }),
              '创建后让记忆系统使用这个账号与数据库'),
            h('button', {
              type: 'button', className: 'mk-wb-btn primary', disabled: busy !== '' || !accUser.trim() || !accDb,
              onClick: () => act('user-create', { user: accUser.trim(), database: accDb, mode: accMode, password: accPassword, switchKit: hasBoundLibrary ? false : accSwitch }, () => { setAccUser(''); setAccPassword(''); }),
              style: wbBtn('primary'),
            }, busy === 'user-create' ? '正在创建…' : '创建账号并授权')),
        h('div', { style: { fontSize: 11.5, color: PI.muted, marginTop: 8, lineHeight: 1.6 } },
          '每个账号只建一条记录：本机实例为 localhost，远程实例为当前电脑的来源地址（不含通配符 %）；密码写入记忆目录 secrets/mariadb-<账号>.pw（仅当前用户可读）。已存在的账号不会被覆盖。')) : null;

      const serverCard = card([
        sectionHead('MariaDB 实例与数据库', reachable ? `${server.host}:${server.port} · 管理员连接${isAdmin ? '可用' : '不可用（只读视图）'}` : `目标 ${kit.host || '—'}:${kit.port || ''}`),
        !reachable
          ? h('div', { style: { fontSize: 13, color: PI.secondary, lineHeight: 1.7 } },
            h('div', { style: { padding: '10px 12px', borderRadius: 8, background: PI.base, border: `1px solid ${PI.borderSoft}`, color: 'var(--mk-danger)', fontSize: 12.5, wordBreak: 'break-word' } }, server.error || '无法连接 MariaDB'),
            server.adminError ? h('div', { style: { marginTop: 8, fontSize: 12, color: PI.muted, wordBreak: 'break-word' } }, `管理员连接：${server.adminError}`) : null,
            h('div', { style: { marginTop: 10 } },
              '先加载安装技能 dsh-memory-kit-mariadb-install 安装并启动 MariaDB 11.8.8 实例；已有实例则检查 config.json 的 mariadb.host / port / user / passwordFile 是否正确。'))
          : [
            !isAdmin ? h('div', {
              style: { fontSize: 12.5, color: 'var(--mk-warn)', background: 'var(--mk-warn-soft)', border: '1px solid var(--mk-warn-line)', borderRadius: 8, padding: '9px 12px', marginBottom: 12, lineHeight: 1.6, wordBreak: 'break-word' },
            }, server.usersNote || '管理员连接不可用：当前只能查看数据库列表；建库、建账号、授权需要 config.json 中的管理员凭据（安装脚本会配置 adminUser / adminPasswordFile）。') : null,
            h('div', { style: { fontSize: 12.5, color: PI.secondary, marginBottom: 8 } },
              `数据库（${databases.length} 个业务库${systemCount ? `，已隐藏 ${systemCount} 个系统库` : ''}）`),
            databases.length ? h('div', { style: { overflowX: 'auto' } }, h('table', { style: wbTable },
              h('thead', null, h('tr', null, ['数据库', '字符集 / 排序规则', '规模', '记忆条目', ''].map((t) => h('th', { key: t, style: wbTh }, t)))),
              h('tbody', null, dbRows)))
              : h('div', { style: { fontSize: 12.5, color: PI.muted, padding: '4px 0 2px' } }, isAdmin ? '还没有业务数据库。用下面的表单建立第一个数据库（同时建好记忆表）。' : '没有可见的业务数据库。'),
            hasBoundLibrary ? h('div', { style: { fontSize: 11.5, color: PI.muted, marginTop: 8, lineHeight: 1.6 } },
              `当前已绑定记忆库 ${boundDatabase}：「设为记忆库」切换入口已隐藏，避免误操作改动记忆库。如确需更换，请先备份数据，再手工修改 config.json 的 mariadb.database。`) : null,
            dbForm,
          ].filter(Boolean),
      ]);

      const usersCard = isAdmin ? card([
        sectionHead('数据库账号', `${accountGroups.length} 个业务账号${accounts.length > accountGroups.length ? `（共 ${accounts.length} 条主机授权）` : ''}${systemAccounts ? ` · 已隐藏 ${systemAccounts} 个系统账号` : ''}`),
        accountGroups.length ? h('div', { style: { overflowX: 'auto' } }, h('table', { style: wbTable },
          h('thead', null, h('tr', null, ['账号', '允许登录的主机', ''].map((t) => h('th', { key: t, style: wbTh }, t)))),
          h('tbody', null, accountGroups.map((g) => h('tr', { key: g.user, className: 'mk-wb-row' },
            h('td', { style: { ...wbTd, color: PI.text, fontWeight: 500, whiteSpace: 'nowrap' } }, g.user),
            h('td', { style: { ...wbTd, color: PI.secondary } }, h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
              g.hosts.map((host) => h('span', {
                key: host,
                title: `允许 ${g.user}@${host} 登录`,
                style: { display: 'inline-block', padding: '1px 8px', borderRadius: 6, border: `1px solid ${PI.borderSoft}`, background: PI.base, fontSize: 12, lineHeight: '20px', color: PI.secondary, whiteSpace: 'nowrap' },
              }, host)))),
            h('td', { style: { ...wbTd, textAlign: 'right' } }, g.user === kit.user ? chip('记忆系统当前账号', 'accent') : null))))))
          : h('div', { style: { fontSize: 12.5, color: PI.muted, padding: '2px 0 4px' } }, '还没有业务账号。'),
        accForm,
      ]) : null;

      const projectStatusLabel = (s) => ({ active: '在用', paused: '暂停', archived: '已归档' }[s] || s || 'active');
      const openProjectEditor = (p) => setPEdit(p ? {
        key: p.key, name: p.name || '', description: p.description || '', category: p.category || '',
        tags: Array.isArray(p.tags) ? p.tags.join(', ') : (p.tags || ''), status: p.status || 'active',
        workspacePath: p.workspacePath || '', ledgerDir: p.ledgerDir || '', _editing: true,
      } : { key: '', name: '', description: '', category: '', tags: '', status: 'active', workspacePath: '', ledgerDir: '', _editing: false });
      const projectItems = (state && state.projects && state.projects.items) || [];

      const projectsView = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 16 } },
        card([
          sectionHead('项目', '项目主数据存放在记忆库（memory_projects）；每个项目可绑定工作区与记忆台账目录',
            h('div', { style: { display: 'flex', gap: 8 } },
              h('button', { type: 'button', className: 'mk-wb-btn primary', onClick: () => openProjectEditor(null), style: wbBtn('primary') }, '新建项目'),
              h('button', { type: 'button', className: 'mk-wb-btn ghost', onClick: () => load(), style: wbBtn('ghost') }, '刷新'))),
          state && state.projects && state.projects.error ? h('div', { style: { color: 'var(--mk-danger)', fontSize: 12.5 } }, state.projects.error) : null,
          state && state.projects && state.projects.supported === false ? h('div', { style: { color: 'var(--mk-warn)', fontSize: 12.5, lineHeight: 1.7 } }, state.projects.note || '项目主数据需要 MariaDB 记忆库；当前后端为旧 SQLite 数据源。') : null,
          !projectItems.length ? h('div', { style: { fontSize: 13, color: PI.muted, padding: '4px 0' } }, '还没有项目。写入第一条记忆会自动登记项目，也可以点右上角「新建项目」。') : null,
          projectItems.length ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, projectItems.map((p) => {
            const c = p.counts || {};
            const ledger = p.ledger || {};
            return h('div', { key: p.key, style: { border: `1px solid ${PI.borderSoft}`, borderRadius: 10, padding: '12px 14px', background: PI.base } },
              h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 } },
                  h('span', { style: { fontSize: 14, fontWeight: 600, color: PI.text } }, p.name || p.key),
                  chip(p.key, 'muted'),
                  p.category ? chip(p.category, 'accent') : null,
                  chip(projectStatusLabel(p.status), p.status === 'active' ? 'ok' : 'muted'),
                  (Array.isArray(p.tags) ? p.tags : []).map((t) => chip('#' + t, 'muted'))),
                h('button', { type: 'button', className: 'mk-wb-btn ghost', onClick: () => openProjectEditor(p), style: wbBtn('ghost') }, '编辑')),
              h('div', { style: { fontSize: 12, color: PI.muted, marginTop: 8, lineHeight: 1.7 } },
                `记忆 ${c.total ?? 0} 条（在用 ${c.active ?? 0} · 已取代 ${c.superseded ?? 0} · 已归档 ${c.archived ?? 0}）` + (p.lastUpdated ? ` · 最近更新 ${shortDate(p.lastUpdated)}` : '')),
              p.description ? h('div', { style: { fontSize: 12.5, color: PI.secondary, marginTop: 6, lineHeight: 1.7, whiteSpace: 'pre-wrap' } }, p.description) : null,
              h('div', { style: { fontSize: 12, color: PI.muted, marginTop: 6, lineHeight: 1.7, wordBreak: 'break-all' } },
                `工作区：${p.workspacePath || '未绑定'} · 台账目录：${p.ledgerDir || ledger.dir || '未绑定'}`),
              h('div', { style: { marginTop: 8, padding: '9px 11px', borderRadius: 8, border: `1px solid ${PI.borderSoft}`, background: PI.surface, fontSize: 12.5, color: PI.secondary, lineHeight: 1.7 } },
                ledger && ledger.found
                  ? h(React.Fragment, null,
                    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4 } },
                      chip('记忆台账已绑定', 'ok'),
                      chip(`${ledger.lineCount ?? 0} 行`, 'muted'),
                      ledger.revision ? chip(`修订号 ${ledger.revision}`, 'muted') : null,
                      ledger.updatedAt ? chip(`更新 ${shortDate(ledger.updatedAt)}`, 'muted') : null,
                      ledger.decisions !== undefined ? chip(`决策 ${ledger.decisions}`, 'muted') : null,
                      ledger.lessons !== undefined ? chip(`教训/经验 ${ledger.lessons}`, 'muted') : null),
                    h('div', null, h('b', { style: { color: PI.text } }, '当前状态：'), ledger.currentState || '（未找到「## 当前状态」小节）'),
                    h('div', { style: { marginTop: 3 } }, h('b', { style: { color: PI.text } }, '下一步：'), ledger.nextStep || '（未找到「## 下一步」小节）'))
                  : h('span', null, ledger && ledger.note ? `记忆台账：${ledger.note}` : '尚未绑定记忆台账目录（可在「编辑」中填写工作区或台账目录；留空会自动查找工作区下的 *-ledger-memory 目录）。')));
          })) : null,
        ]),
        pEdit ? card([
          eyebrow('编辑项目'),
          h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
            field('项目键（project key）', h('input', { className: 'mk-wb-input', value: pEdit.key, disabled: Boolean(pEdit._editing), placeholder: '例如 dsh-pi-tower', style: wbInput(), onChange: (e) => setPEdit({ ...pEdit, key: e.target.value }) }), '1 1 190px'),
            field('显示名称', h('input', { className: 'mk-wb-input', value: pEdit.name, placeholder: '例如 派塔台', style: wbInput(), onChange: (e) => setPEdit({ ...pEdit, name: e.target.value }) }), '1 1 200px'),
            field('分类', h('input', { className: 'mk-wb-input', value: pEdit.category, placeholder: '例如 工具 / 研究 / 写作', style: wbInput(), onChange: (e) => setPEdit({ ...pEdit, category: e.target.value }) }), '1 1 150px'),
            field('状态', h('select', { className: 'mk-wb-input', value: pEdit.status, onChange: (e) => setPEdit({ ...pEdit, status: e.target.value }), style: { ...NATIVE_SELECT_STYLE, height: 34, padding: '0 8px', borderRadius: 8, border: `1px solid ${PI.border}`, font: 'inherit', fontSize: 13, width: '100%' } },
              [['active', '在用'], ['paused', '暂停'], ['archived', '已归档']].map(([v, l]) => h('option', { key: v, value: v, style: NATIVE_OPTION_STYLE }, l))), '0 0 120px')),
          h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 } },
            field('标签（逗号分隔）', h('input', { className: 'mk-wb-input', value: pEdit.tags, placeholder: '例如 开源, DSH', style: wbInput(), onChange: (e) => setPEdit({ ...pEdit, tags: e.target.value }) }), '1 1 200px'),
            field('工作区路径（可选）', h('input', { className: 'mk-wb-input', value: pEdit.workspacePath, placeholder: '例如 C:\\Users\\you\\Documents\\my-project', style: wbInput(), onChange: (e) => setPEdit({ ...pEdit, workspacePath: e.target.value }) }), '2 1 300px')),
          h('div', { style: { marginTop: 10 } },
            field('记忆台账目录（可选，留空自动查找工作区下的 *-ledger-memory）', h('input', { className: 'mk-wb-input', value: pEdit.ledgerDir, placeholder: '例如 C:\\Users\\you\\Documents\\my-project\\my-project-ledger-memory', style: wbInput(), onChange: (e) => setPEdit({ ...pEdit, ledgerDir: e.target.value }) }), '1 1 100%')),
          h('div', { style: { marginTop: 10 } },
            field('描述', h('textarea', { className: 'mk-wb-input', rows: 2, value: pEdit.description, style: { ...wbInput(), height: 'auto', minHeight: 56, padding: '8px 10px', resize: 'vertical' }, onChange: (e) => setPEdit({ ...pEdit, description: e.target.value }) }), '1 1 100%')),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' } },
            h('button', { type: 'button', className: 'mk-wb-btn ghost', onClick: () => setPEdit(null), style: wbBtn('ghost') }, '取消'),
            h('button', { type: 'button', className: 'mk-wb-btn primary', disabled: busy !== '' || !pEdit.key.trim(), onClick: () => act('project-save', { project: pEdit }, () => setPEdit(null)), style: wbBtn('primary') }, busy === 'project-save' ? '正在保存…' : '保存项目'))]) : null);

      const ledgerHandle = (typeof globalThis !== 'undefined' && globalThis.__dshMemoryLedgerBoard && globalThis.__dshMemoryLedgerBoard.ok) ? globalThis.__dshMemoryLedgerBoard : null;
      const ledgerView = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h('style', null, LEDGER_EMBED_CSS),
        ledgerHandle && typeof ledgerHandle.LedgerBoard === 'function'
          ? h(ledgerHandle.LedgerBoard, { useSessions: props && props.useSessions })
          : h('div', { style: { fontSize: 12.5, color: 'var(--mk-warn)', lineHeight: 1.7, padding: '10px 12px', border: '1px solid var(--mk-warn-line)', borderRadius: 8, background: 'var(--mk-warn-soft)' } },
            '记忆台账界面尚未加载（dsh-ledger-memory 客户端未就绪）。请确认随包插件已启用后刷新页面。'));

      const tabsBar = h('div', { role: 'tablist', style: { display: 'flex', gap: 4, marginBottom: 16, borderBottom: `1px solid ${PI.borderSoft}`, flexWrap: 'wrap' } },
        [['overview', '概览'], ['projects', '项目'], ['ledger', '记忆台账']].map(([k, label]) => h('button', {
          key: k, type: 'button', role: 'tab', 'aria-selected': tab === k, onClick: () => setTab(k),
          style: { appearance: 'none', background: 'transparent', border: 'none', borderBottom: `2px solid ${tab === k ? PI.accent : 'transparent'}`, color: tab === k ? PI.text : PI.muted, padding: '8px 14px', fontSize: 13, fontWeight: tab === k ? 600 : 500, cursor: 'pointer', fontFamily: PI.font, marginBottom: -1 },
        }, label)));

      const footer = h('div', { style: { fontSize: 11.5, color: PI.muted, lineHeight: 1.7, marginTop: 2 } },
        '工作台通过本机 ~/.dsh/memory/config.json 连接数据库：查看状态用记忆系统自身账号；建库、建账号、授权使用配置里的管理员账号。工作台不会删除数据库，也不会显示已有账号的密码。');

      const overviewBody = h(React.Fragment, null,
        overviewGrid,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 16 } },
          memoryCard,
          serverCard,
          usersCard,
          footer));

      return h('div', {
        className: 'mk-wb mk-wb-scroll',
        style: { height: '100%', overflowY: 'auto', background: PI.base, color: PI.text, fontFamily: PI.font, fontSize: 13 },
      },
        h('style', null, WORKBENCH_CSS),
        h('div', { style: { maxWidth: tab === 'ledger' ? 1400 : 1140, margin: '0 auto', padding: '20px 24px 44px' } },
          header,
          tabsBar,
          fetchBanner,
          noticeBanner,
          tab === 'ledger' ? ledgerView : tab === 'projects' ? projectsView : overviewBody));
    }

    /* ---------------- registration ---------------- */

    return {
      inject: ['slots'],
      apply(ctx) {
        ensureThemeCss();
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'memory-graph',
          order: -3,
        }, MemoryGraphAction));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'memory-graph.overlay',
        }, MemoryGraphOverlay));
        // 左侧菜单「记忆系统管理」+ 主区域工作台面板（main 是 keyed slot，必须传 key）。
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'memory-kit-workbench',
          order: 70,
          label: '记忆系统管理',
        }, MemoryWorkbenchIcon));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'memory-kit-workbench',
          order: 70,
        }, (bprops) => h(WorkbenchPanel, Object.assign({}, bprops))));
      },
    };
  },
});
