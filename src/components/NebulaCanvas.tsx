import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AtlasNodePosDto,
  DreamRecordDto,
  DreamRelationDto,
  EntityDto,
  getDreamDisplayTitle
} from '../types/domain';

interface NebulaCanvasProps {
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  dreamRelations?: DreamRelationDto[];
  positions: Record<string, AtlasNodePosDto>;
  selectedNode: string | null;
  onSelectNode: (nodeKey: string | null) => void;
  onDoubleClickDream: (dreamId: string) => void;
  onDragNode: (nodeKey: string, x: number, y: number) => void;
  onCommitPositions: (updated: AtlasNodePosDto[]) => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  pan: { x: number; y: number };
  onPanChange: (pan: { x: number; y: number }) => void;
}

interface RenderNode {
  key: string;
  kind: 'dream' | 'person' | 'location' | 'symbol';
  label: string;
  x: number;
  y: number;
  radius: number;
  color: string;
  pinned: boolean;
}

const LOGICAL_W = 960;
const LOGICAL_H = 560;

// 确定性星空背景粒子
const STARS = Array.from({ length: 95 }, (_, i) => ({
  x: ((i * 197 + 31) % 940) + 10,
  y: ((i * 283 + 57) % 540) + 10,
  r: i % 5 === 0 ? 1.5 : 0.85,
  alpha: 0.14 + ((i * 17) % 40) / 100
}));

export const NebulaCanvas: React.FC<NebulaCanvasProps> = ({
  dreams,
  entities,
  dreamRelations = [],
  positions,
  selectedNode,
  onSelectNode,
  onDoubleClickDream,
  onDragNode,
  onCommitPositions,
  zoom,
  onZoomChange,
  pan,
  onPanChange
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ w: 860, h: 480 });
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const dragRef = useRef<{
    nodeKey: string | null;
    panning: boolean;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    lastPos: { x: number; y: number } | null;
  }>({
    nodeKey: null,
    panning: false,
    startClientX: 0,
    startClientY: 0,
    moved: false,
    lastPos: null
  });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const nodes = useMemo<RenderNode[]>(() => {
    const out: RenderNode[] = [];
    dreams.forEach((d, idx) => {
      const key = `drm:${d.id}`;
      const p = positions[key] ?? {
        nodeKey: key,
        x: LOGICAL_W / 2 + Math.cos((idx / Math.max(1, dreams.length)) * Math.PI * 2) * 200,
        y: LOGICAL_H / 2 + Math.sin((idx / Math.max(1, dreams.length)) * Math.PI * 2) * 165,
        pinned: false
      };
      out.push({
        key,
        kind: 'dream',
        label: getDreamDisplayTitle(d).text.slice(0, 10),
        x: p.x,
        y: p.y,
        radius: 14,
        color: '#7e94ff',
        pinned: p.pinned
      });
    });

    entities.forEach((e, idx) => {
      const key = `ent:${e.id}`;
      const p = positions[key] ?? {
        nodeKey: key,
        x: LOGICAL_W / 2 + Math.cos((idx / Math.max(1, entities.length)) * Math.PI * 2 + 0.4) * 95,
        y: LOGICAL_H / 2 + Math.sin((idx / Math.max(1, entities.length)) * Math.PI * 2 + 0.4) * 95,
        pinned: false
      };
      const color =
        e.entityType === 'person'
          ? '#38e2c7'
          : e.entityType === 'location'
            ? '#b08eff'
            : '#f5b971';
      out.push({
        key,
        kind: e.entityType === 'person' ? 'person' : e.entityType === 'location' ? 'location' : 'symbol',
        label: e.name,
        x: p.x,
        y: p.y,
        radius: 10,
        color,
        pinned: p.pinned
      });
    });
    return out;
  }, [dreams, entities, positions]);

  const nodeMap = useMemo(() => new Map(nodes.map(n => [n.key, n])), [nodes]);

  const edges = useMemo(() => {
    const list: Array<{ from: RenderNode; to: RenderNode; hot: boolean; isDreamRel: boolean }> = [];
    for (const d of dreams) {
      const from = nodeMap.get(`drm:${d.id}`);
      if (!from) continue;
      for (const eid of d.confirmedEntityIds) {
        const to = nodeMap.get(`ent:${eid}`);
        if (!to) continue;
        list.push({
          from,
          to,
          hot: selectedNode === from.key || selectedNode === to.key,
          isDreamRel: false
        });
      }
    }
    for (const rel of dreamRelations) {
      const from = nodeMap.get(`drm:${rel.sourceDreamId}`);
      const to = nodeMap.get(`drm:${rel.targetDreamId}`);
      if (!from || !to) continue;
      list.push({
        from,
        to,
        hot: selectedNode === from.key || selectedNode === to.key,
        isDreamRel: true
      });
    }
    return list;
  }, [dreams, dreamRelations, nodeMap, selectedNode]);

  const connectedSet = useMemo(() => {
    const set = new Set<string>();
    if (!selectedNode) return set;
    set.add(selectedNode);
    edges.forEach(ed => {
      if (ed.from.key === selectedNode) set.add(ed.to.key);
      if (ed.to.key === selectedNode) set.add(ed.from.key);
    });
    return set;
  }, [edges, selectedNode]);

  const baseScale = useMemo(
    () => Math.min(size.w / LOGICAL_W, size.h / LOGICAL_H),
    [size.w, size.h]
  );

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const offsetX = (size.w - LOGICAL_W * baseScale) / 2;
      const offsetY = (size.h - LOGICAL_H * baseScale) / 2;
      return {
        x: (sx - offsetX - pan.x) / (baseScale * zoom),
        y: (sy - offsetY - pan.y) / (baseScale * zoom)
      };
    },
    [baseScale, pan.x, pan.y, size.h, size.w, zoom]
  );

  const hitTestNode = useCallback(
    (wx: number, wy: number): RenderNode | null => {
      for (let i = nodes.length - 1; i >= 0; i -= 1) {
        const n = nodes[i];
        const dx = wx - n.x;
        const dy = wy - n.y;
        const hitR = n.radius + 7;
        if (dx * dx + dy * dy <= hitR * hitR) return n;
      }
      return null;
    },
    [nodes]
  );

  // 按需绘制（静止零 CPU/rAF 空转）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size.w, size.h);

    // 1. 深空底纹星云
    const bgGrad = ctx.createRadialGradient(
      size.w * 0.5,
      size.h * 0.44,
      20,
      size.w * 0.5,
      size.h * 0.44,
      Math.max(size.w, size.h) * 0.65
    );
    bgGrad.addColorStop(0, 'rgba(34, 48, 92, 0.52)');
    bgGrad.addColorStop(0.55, 'rgba(13, 19, 36, 0.85)');
    bgGrad.addColorStop(1, 'rgba(6, 9, 18, 0.96)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size.w, size.h);

    // 2. 静态微星
    for (const st of STARS) {
      ctx.fillStyle = `rgba(220, 232, 255, ${st.alpha})`;
      ctx.beginPath();
      ctx.arc((st.x / LOGICAL_W) * size.w, (st.y / LOGICAL_H) * size.h, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const offsetX = (size.w - LOGICAL_W * baseScale) / 2;
    const offsetY = (size.h - LOGICAL_H * baseScale) / 2;
    ctx.translate(offsetX + pan.x, offsetY + pan.y);
    ctx.scale(baseScale * zoom, baseScale * zoom);

    // 3. 星轨连线
    for (const ed of edges) {
      const dimmed = Boolean(selectedNode && !ed.hot);
      const mx = (ed.from.x + ed.to.x) / 2;
      const my = (ed.from.y + ed.to.y) / 2 - (ed.isDreamRel ? 28 : 18);
      ctx.save();
      if (ed.isDreamRel) {
        ctx.setLineDash([5, 4]);
      }
      ctx.beginPath();
      ctx.moveTo(ed.from.x, ed.from.y);
      ctx.quadraticCurveTo(mx, my, ed.to.x, ed.to.y);
      ctx.strokeStyle = ed.isDreamRel
        ? ed.hot
          ? 'rgba(176, 142, 255, 0.95)'
          : dimmed
            ? 'rgba(176, 142, 255, 0.10)'
            : 'rgba(176, 142, 255, 0.55)'
        : ed.hot
          ? 'rgba(126, 148, 255, 0.92)'
          : dimmed
            ? 'rgba(150, 172, 240, 0.08)'
            : 'rgba(155, 178, 250, 0.24)';
      ctx.lineWidth = ed.hot ? 2.2 : ed.isDreamRel ? 1.5 : 1.1;
      ctx.stroke();
      ctx.restore();
    }

    // 4. 星云节点与微光光晕
    for (const n of nodes) {
      const sel = selectedNode === n.key;
      const hov = hoveredKey === n.key;
      const dimmed = Boolean(selectedNode && !connectedSet.has(n.key));
      const r = sel ? n.radius + 4 : hov ? n.radius + 2 : n.radius;

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.22 : 1;

      // 外围径向光晕
      const haloR = r * (sel ? 2.8 : 2.1);
      const halo = ctx.createRadialGradient(n.x, n.y, r * 0.2, n.x, n.y, haloR);
      halo.addColorStop(0, `${n.color}55`);
      halo.addColorStop(1, 'transparent');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(n.x, n.y, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 核心球体
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fillStyle = n.kind === 'dream' ? '#162140' : `${n.color}38`;
      ctx.fill();
      ctx.lineWidth = sel ? 2.6 : 1.6;
      ctx.strokeStyle = sel ? '#f5b971' : n.color;
      ctx.stroke();

      if (n.pinned) {
        ctx.beginPath();
        ctx.arc(n.x + r * 0.7, n.y - r * 0.7, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = '#f5b971';
        ctx.fill();
      }

      // 清晰高对比中文标签
      ctx.font = `${sel ? '600 ' : ''}11.5px "Inter", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(7, 11, 20, 0.88)';
      ctx.strokeText(n.label, n.x, n.y + r + 5);
      ctx.fillStyle = n.kind === 'dream' ? '#eef2ff' : n.color;
      ctx.fillText(n.label, n.x, n.y + r + 5);

      ctx.restore();
    }

    ctx.restore();
  }, [baseScale, connectedSet, edges, hoveredKey, nodes, pan.x, pan.y, selectedNode, size.h, size.w, zoom]);

  return (
    <div ref={wrapRef} className="atlas-canvas-wrap">
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: hoveredKey ? 'pointer' : 'grab'
        }}
        onWheel={e => {
          e.preventDefault();
          const canvas = canvasRef.current;
          if (!canvas) return;
          const rect = canvas.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          const nextZoom = Math.min(2.8, Math.max(0.45, zoom * factor));
          const ratio = nextZoom / zoom;
          const offsetX = (size.w - LOGICAL_W * baseScale) / 2;
          const offsetY = (size.h - LOGICAL_H * baseScale) / 2;
          const nextPanX = sx - offsetX - (sx - offsetX - pan.x) * ratio;
          const nextPanY = sy - offsetY - (sy - offsetY - pan.y) * ratio;
          onZoomChange(nextZoom);
          onPanChange({ x: nextPanX, y: nextPanY });
        }}
        onPointerDown={e => {
          const w = clientToWorld(e.clientX, e.clientY);
          const hit = hitTestNode(w.x, w.y);
          dragRef.current = {
            nodeKey: hit?.key ?? null,
            panning: !hit,
            startClientX: e.clientX,
            startClientY: e.clientY,
            moved: false,
            lastPos: hit ? { x: hit.x, y: hit.y } : null
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          const dr = dragRef.current;
          if (!dr.nodeKey && !dr.panning) {
            const w = clientToWorld(e.clientX, e.clientY);
            const hit = hitTestNode(w.x, w.y);
            setHoveredKey(hit?.key ?? null);
            return;
          }
          const dx = e.clientX - dr.startClientX;
          const dy = e.clientY - dr.startClientY;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dr.moved = true;
          dr.startClientX = e.clientX;
          dr.startClientY = e.clientY;

          if (dr.nodeKey) {
            const w = clientToWorld(e.clientX, e.clientY);
            const clampedX = Math.max(30, Math.min(LOGICAL_W - 30, w.x));
            const clampedY = Math.max(30, Math.min(LOGICAL_H - 30, w.y));
            dr.lastPos = { x: clampedX, y: clampedY };
            onDragNode(dr.nodeKey, clampedX, clampedY);
          } else if (dr.panning) {
            onPanChange({ x: pan.x + dx, y: pan.y + dy });
          }
        }}
        onPointerUp={() => {
          const dr = dragRef.current;
          if (dr.nodeKey) {
            if (!dr.moved) {
              const key = dr.nodeKey;
              onSelectNode(selectedNode === key ? null : key);
            } else if (dr.lastPos) {
              onCommitPositions([
                {
                  nodeKey: dr.nodeKey,
                  x: dr.lastPos.x,
                  y: dr.lastPos.y,
                  pinned: true
                }
              ]);
            }
          }
          dragRef.current = {
            nodeKey: null,
            panning: false,
            startClientX: 0,
            startClientY: 0,
            moved: false,
            lastPos: null
          };
        }}
        onDoubleClick={e => {
          const w = clientToWorld(e.clientX, e.clientY);
          const hit = hitTestNode(w.x, w.y);
          if (hit?.kind === 'dream') {
            onDoubleClickDream(hit.key.slice(4));
          }
        }}
      />
    </div>
  );
};
