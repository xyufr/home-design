import { ToolbarIcon, iconPaths } from './ToolbarIcons';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import { Arc, Arrow, Circle, Group, Image as KImage, Layer, Line, Path, Rect, Shape, Stage, Text } from 'react-konva';
import { fitInsideWalls, snapFurniture, useScene, type PickRef } from '../store/sceneStore';
import { boxCorners, itemsInBox } from '../lib/boxSelect';
import { usePrefs } from '../store/prefsStore';
import { useRuntime } from '../store/runtimeStore';
import type { FurnitureItem, Opening, Scene, TourPoint, Vec2, Wall } from '../types/scene';
import {
  add,
  dist,
  mul,
  perp,
  projectOnSegment,
  sceneBounds,
  snapValue,
  snapWallPoint,
  wallJoint,
  wallAngle,
  wallDir,
  wallLength,
  wallPolygon,
  wallEndExtensions,
} from '../lib/geometry';
import { getDraggedFurniture, getDraggedOpeningStyle } from './dragData';
import { DEFAULT_STYLE, freeOffset, isDoubleLeaf, nearestWallHit, openingFromStyle, openingStyle, wallOpenings } from '../lib/openingStyles';
import { walkEntryOf, walkStart, WALK_RADIUS } from '../lib/walkStart';
import { guidePose, useTour } from '../store/tourStore';
import { flashLevel, useFlash } from '../store/flashStore';
import { bendRoute, moveRoutePoint, nearestOnRoute } from '../lib/tourRoute';
import { roomIndexAt, sceneRooms, type RoomMap } from '../lib/rooms';
import { detectWallsFromPlan } from '../lib/autoDetect';
import { useLang, useT } from '../i18n';
import { itemName } from '../lib/appliances';
import { useTheme, type Theme } from '../lib/theme';
import { FloorPlanContextMenu, type ContextMenuPos } from './FloorPlanContextMenu';

const flat = (pts: Vec2[]) => pts.flatMap((p) => [p.x, p.y]);
const fmt = (m: number) => (m >= 1 ? `${m.toFixed(2)} m` : `${Math.round(m * 100)} cm`);
const deg = (r: number) => (r * 180) / Math.PI;

const EMPTY_LOCKED = new Set<string>();

/** Plan colours that follow the UI theme (the pane background itself comes from app.css). */
const PLAN_COLORS: Record<Theme, {
  gridMinor: string; gridMajor: string; wall: string; wallLine: string; ink: string; cut: string;
  dimText: string; roomLabel: string; roomLabelOn: string; roomLabelLocked: string; handle: string;
}> = {
  light: {
    gridMinor: 'rgba(20,30,50,0.06)', gridMajor: 'rgba(20,30,50,0.14)', wall: '#2b3038', wallLine: '#1b1e23', ink: '#2b3038',
    cut: '#fafaf7', dimText: '#5b6270', roomLabel: '#9aa0a8', roomLabelOn: '#0058a3', roomLabelLocked: '#9a6b00', handle: '#fff',
  },
  dark: {
    gridMinor: 'rgba(200,215,235,0.06)', gridMajor: 'rgba(200,215,235,0.15)', wall: '#c3c8d0', wallLine: '#e6e8ec', ink: '#c3c8d0',
    cut: '#121418', dimText: '#9098a5', roomLabel: '#7d8390', roomLabelOn: '#5aa2ea', roomLabelLocked: '#e0aa40', handle: '#1d2127',
  },
  gold: {
    gridMinor: 'rgba(110,80,20,0.08)', gridMajor: 'rgba(110,80,20,0.18)', wall: '#3a2f1c', wallLine: '#2a2212', ink: '#3a2f1c',
    cut: '#fbf3dc', dimText: '#7a6a48', roomLabel: '#a89670', roomLabelOn: '#94711a', roomLabelLocked: '#9a5b00', handle: '#fffaf0',
  },
};
const usePlanColors = () => PLAN_COLORS[useTheme()];
const labelWidthCache = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null = null;
function measureRoomLabel(text: string): number {
  let w = labelWidthCache.get(text);
  if (w === undefined) {
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (measureCtx) {
      measureCtx.font = 'bold 11px Arial, sans-serif';
      w = measureCtx.measureText(text).width;
    } else {
      w = text.length * 11;
    }
    labelWidthCache.set(text, w);
  }
  return w;
}

function useImage(src: string | undefined) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) {
      setImg(null);
      return;
    }
    let cancelled = false;
    const i = new window.Image();
    i.onload = () => {
      if (!cancelled) setImg(i);
    };
    i.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);
  return img;
}

function useSize(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 300, height: 300 });
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** the extent of the plan: walls, furniture and the uploaded floor-plan image */
function planBounds() {
  const st = useScene.getState().scene;
  let { min, max } = sceneBounds(st.walls, st.furniture);
  if (st.background) {
    const b = st.background;
    min = { x: Math.min(min.x, b.x), y: Math.min(min.y, b.y) };
    max = { x: Math.max(max.x, b.x + b.pixelWidth * b.metersPerPixel), y: Math.max(max.y, b.y + b.pixelHeight * b.metersPerPixel) };
  }
  return { min, max };
}

export const Editor2D = memo(function Editor2D() {
  const pc = usePlanColors();
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const cursorHudRef = useRef<HTMLSpanElement>(null);
  const t = useT();
  const lang = useLang();
  const wheelPending = useRef<{ deltaY: number; x: number; y: number } | null>(null);
  const wheelRaf = useRef(0);
  const cursorPending = useRef<Vec2 | null>(null);
  const cursorRaf = useRef(0);
  const size = useSize(containerRef);
  const [view, setView] = useState({ x: 0, y: 0, scale: 80 });
  /** only populated when the canvas needs a live pointer overlay (drawing wall / calibrating) */
  const [cursor, setCursor] = useState<Vec2 | null>(null);
  const [wallStart, setWallStart] = useState<Vec2 | null>(null);
  const [calib, setCalib] = useState<Vec2[]>([]);
  const [calibInput, setCalibInput] = useState('');
  /** ghost of a door / window being dragged from the palette */
  const [dropGhost, setDropGhost] = useState<{ wall: Wall; opening: Omit<Opening, 'id'> } | null>(null);
  /** footprint of a catalogue item being dragged in */
  const [furnitureGhost, setFurnitureGhost] = useState<Omit<FurnitureItem, 'id'> | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuPos | null>(null);
  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);

  const sceneId = useScene((s) => s.scene.id);
  const walls = useScene((s) => s.scene.walls);
  const sceneWallColor = useScene((s) => s.scene.settings.wallColor);
  const openings = useScene((s) => s.scene.openings);
  const furniture = useScene((s) => s.scene.furniture);
  // draw low pieces first, so a hob, sink or tap on a worktop stays on top of
  // (and clickable over) the cabinet below it, whichever was added first
  const furnitureByHeight = useMemo(() => [...furniture].sort((a, b) => a.elevation - b.elevation), [furniture]);
  const roomMeta = useScene((s) => s.scene.rooms);
  const background = useScene((s) => s.scene.background);
  const gridSize = useScene((s) => s.scene.settings.gridSize);
  const snapToGrid = useScene((s) => s.scene.settings.snapToGrid);
  const defaultWallThickness = useScene((s) => s.scene.settings.defaultWallThickness);
  const tool = useScene((s) => s.tool);
  const selection = useScene((s) => s.selection);
  const wallsLocked = useScene((s) => !!s.scene.settings.lockWalls);
  const collisions = useScene((s) => s.collisions);
  // lang: default room names are in the UI language
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rooms = useMemo(() => sceneRooms({ walls, rooms: roomMeta }), [walls, roomMeta, lang]);
  const wallById = useMemo(() => new Map(walls.map((w) => [w.id, w])), [walls]);
  const wallExt = useMemo(() => wallEndExtensions(walls), [walls]);
  const wallOutlines = useMemo(
    () =>
      walls.map((w) => {
        const e = wallExt.get(w.id);
        return { id: w.id, points: flat(wallPolygon(w, e?.a, e?.b)) };
      }),
    [walls, wallExt],
  );
  const lockedFurniture = useMemo(() => {
    const roomLocks = !!rooms && rooms.rooms.some((r) => r.locked);
    if (!roomLocks && !furniture.some((f) => f.locked)) return EMPTY_LOCKED;
    const set = new Set<string>();
    for (const f of furniture) {
      if (f.locked) set.add(f.id);
      if (!rooms || !roomLocks) continue;
      const ri = roomIndexAt(rooms, f.position);
      if (ri >= 0 && rooms.rooms[ri].locked) set.add(f.id);
    }
    return set;
  }, [furniture, rooms]);
  const highlight = useRuntime((s) => s.highlightRoom);
  const showDims = usePrefs((s) => s.showDimensions);
  // the walk entry marker only matters while walking in the 3D pane
  const walkVisible = useScene((s) => (s.viewMode === 'walk' || s.viewMode === 'tour') && s.layout !== '2d');
  const tourVisible = useScene((s) => s.viewMode === 'tour' && s.layout !== '2d');
  const bgImg = useImage(background?.src);
  const px = 1 / view.scale; // one screen pixel in metres

  useEffect(
    () => () => {
      cancelAnimationFrame(wheelRaf.current);
      cancelAnimationFrame(cursorRaf.current);
    },
    [],
  );

  const fitView = useCallback(() => {
    const { min, max } = planBounds();
    const w = Math.max(max.x - min.x, 1);
    const h = Math.max(max.y - min.y, 1);
    const scale = Math.min(size.width / (w * 1.2), size.height / (h * 1.2), 400);
    setView({ scale, x: size.width / 2 - ((min.x + max.x) / 2) * scale, y: size.height / 2 - ((min.y + max.y) / 2) * scale });
  }, [size.width, size.height]);

  // fit on explicit request and whenever another project is loaded
  useEffect(() => {
    if (size.width > 50) requestAnimationFrame(fitView);
  }, [sceneId, fitView, size.width > 50]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = () => requestAnimationFrame(fitView);
    window.addEventListener('irp:fit', h);
    return () => window.removeEventListener('irp:fit', h);
  }, [fitView]);

  // reset transient tool state when the tool changes
  useEffect(() => {
    setWallStart(null);
    setCalib([]);
    setCursor(null);
  }, [tool]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWallStart(null);
        setCalib([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Shift+drag on empty space: a selection box; everything it touches is picked
  const [marquee, setMarquee] = useState<{ a: Vec2; b: Vec2 } | null>(null);
  const boxedAt = useRef(0);
  const onStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const stage = stageRef.current;
    if (!stage || tool !== 'select' || !e.evt.shiftKey || e.evt.button !== 0) return;
    // only from empty space or a room label: never from something that can be dragged
    for (let n: Konva.Node | null = e.target; n && n !== stage; n = n.getParent()) if (n.draggable()) return;
    e.evt.preventDefault();
    stage.draggable(false);
    const toWorld = (ev: MouseEvent): Vec2 => {
      const r = stage.container().getBoundingClientRect();
      return stage.getAbsoluteTransform().copy().invert().point({ x: ev.clientX - r.left, y: ev.clientY - r.top });
    };
    const a = toWorld(e.evt);
    let b = a;
    setMarquee({ a, b });
    const move = (ev: MouseEvent) => {
      b = toWorld(ev);
      setMarquee({ a, b });
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      stage.draggable(true);
      setMarquee(null);
      boxedAt.current = performance.now();
      if (Math.abs(b.x - a.x) < 4 / view.scale && Math.abs(b.y - a.y) < 4 / view.scale) return;
      const st = useScene.getState();
      st.pick(itemsInBox(st.scene, a, b));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const worldPointer = (): Vec2 | null => {
    const p = stageRef.current?.getRelativePointerPosition();
    return p ? { x: p.x, y: p.y } : null;
  };

  const snapPoint = (p: Vec2, from: Vec2 | null, evt?: MouseEvent, excludeId?: string, skipPoint?: Vec2) =>
    snapWallPoint(p, walls, from, {
      endpointRadius: 12 * px,
      grid: snapToGrid && !evt?.altKey ? gridSize : null,
      angle: !evt?.altKey,
      excludeId,
      skipPoint,
    });

  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = stageRef.current!;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    if (wheelPending.current) {
      wheelPending.current.deltaY += e.evt.deltaY;
      wheelPending.current.x = pointer.x;
      wheelPending.current.y = pointer.y;
    } else {
      wheelPending.current = { deltaY: e.evt.deltaY, x: pointer.x, y: pointer.y };
      wheelRaf.current = requestAnimationFrame(() => {
        const pending = wheelPending.current;
        wheelPending.current = null;
        if (!pending) return;
        const factor = Math.exp(-pending.deltaY * 0.0015);
        // zoom about the plan's centre and keep it in the middle of the canvas
        const { min, max } = planBounds();
        const cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2;
        setView((v) => {
          const scale = Math.max(5, Math.min(1000, v.scale * factor));
          return { scale, x: size.width / 2 - cx * scale, y: size.height / 2 - cy * scale };
        });
      });
    }
  };

  const onStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0) return;
    const p = worldPointer();
    if (!p) return;
    const st = useScene.getState();
    if (tool === 'wall') {
      const q = snapPoint(p, wallStart, e.evt);
      if (!wallStart) return setWallStart(q);
      if (dist(q, wallStart) > 0.05) st.addWall(wallStart, q);
      setWallStart(q);
      return;
    }
    if (tool === 'door' || tool === 'window') {
      const hit = nearestWallHit(p, walls, 0.4);
      if (!hit) return;
      const o = openingFromStyle(DEFAULT_STYLE[tool], hit.wall, hit.along, wallOpenings(st.scene, hit.wall.id));
      if (o) st.select({ kind: 'opening', id: st.addOpening(o) });
      return;
    }
    if (tool === 'calibrate') {
      if (calib.length >= 2) return;
      setCalib([...calib, p]);
      return;
    }
    // select tool: clicking empty space clears the selection (not right after a box-select)
    if (boxedAt.current && performance.now() - boxedAt.current < 300) return;
    if (e.target === e.target.getStage()) st.select(null);
  };

  const onDblClick = () => {
    if (tool === 'wall') setWallStart(null);
  };

  const onMouseMove = () => {
    const p = worldPointer();
    if (cursorHudRef.current) {
      cursorHudRef.current.textContent = p ? `x ${p.x.toFixed(2)} · y ${p.y.toFixed(2)} m` : '';
    }
    if (tool === 'wall' || (tool === 'calibrate' && calib.length === 1)) {
      cursorPending.current = p;
      if (!cursorRaf.current) {
        cursorRaf.current = requestAnimationFrame(() => {
          cursorRaf.current = 0;
          setCursor(cursorPending.current);
        });
      }
    }
  };

  const applyCalibration = () => {
    const real = parseFloat(calibInput.replace(',', '.'));
    const bg = background;
    if (calib.length === 2 && real > 0) {
      const measured = dist(calib[0], calib[1]);
      const factor = real / measured;
      const st = useScene.getState();
      if (bg) {
        const p0 = calib[0];
        st.updateBackground({
          metersPerPixel: bg.metersPerPixel * factor,
          x: p0.x + (bg.x - p0.x) * factor,
          y: p0.y + (bg.y - p0.y) * factor,
        });
      }
    }
    setCalib([]);
    setCalibInput('');
    useScene.getState().setTool('select');
    // with a real scale known, trace the walls automatically
    if (bg && real > 0) detectWallsFromPlan();
  };

  const dropPoint = (e: React.DragEvent) => {
    const stage = stageRef.current!;
    stage.setPointersPositions(e.nativeEvent);
    return stage.getRelativePointerPosition();
  };
  /** a palette door / window snaps to the nearest wall under the cursor */
  const openingDrop = (e: React.DragEvent) => {
    const style = getDraggedOpeningStyle(e);
    const p = style && dropPoint(e);
    if (!style || !p) return null;
    const sc = useScene.getState().scene;
    const hit = nearestWallHit(p, sc.walls, Math.max(0.6, 24 / view.scale));
    const opening = hit && openingFromStyle(style, hit.wall, hit.along, wallOpenings(sc, hit.wall.id));
    return hit && opening ? { wall: hit.wall, opening } : null;
  };

  // HTML5 drop from the furniture library / door & window palette
  const onDrop = (e: React.DragEvent) => {
    setDropGhost(null);
    if (getDraggedOpeningStyle(e)) {
      e.preventDefault();
      const target = openingDrop(e);
      if (!target) return;
      const st = useScene.getState();
      st.select({ kind: 'opening', id: st.addOpening(target.opening) });
      return;
    }
    if (!getDraggedFurniture(e)) return;
    e.preventDefault();
    setFurnitureGhost(null);
    const f = furnitureDropAt(e);
    if (f) useScene.getState().addFurniture(f);
  };
  const furnitureDropAt = (e: React.DragEvent) => {
    const make = getDraggedFurniture(e);
    const p = make && dropPoint(e);
    if (!make || !p) return null;
    const scene = useScene.getState().scene;
    const f = snapFurniture(make({ x: p.x, y: p.y }), scene, { orient: true });
    return fitInsideWalls(f, scene) ?? f;
  };
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (getDraggedFurniture(e)) {
      const f = furnitureDropAt(e);
      setFurnitureGhost((prev) =>
        prev && f && prev.catalogId === f.catalogId && Math.abs(prev.position.x - f.position.x) < 1e-3 && Math.abs(prev.position.y - f.position.y) < 1e-3 && Math.abs(prev.rotation - f.rotation) < 1e-3
          ? prev
          : f,
      );
      return;
    }
    if (!getDraggedOpeningStyle(e)) return;
    const target = openingDrop(e);
    e.dataTransfer.dropEffect = target ? 'copy' : 'none';
    setDropGhost((prev) =>
      prev && target && prev.wall.id === target.wall.id && Math.abs(prev.opening.offset - target.opening.offset) < 0.01 ? prev : target,
    );
  };

  const preview = tool === 'wall' && wallStart && cursor ? snapPoint(cursor, wallStart) : null;
  const cursorClass = tool === 'select' ? 'cur-default' : tool === 'pan' ? 'cur-grab' : 'cur-cross';

  return (
    <div
      ref={containerRef}
      className={`editor2d ${cursorClass}`}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropGhost(null);
          setFurnitureGhost(null);
        }
      }}
      onDrop={onDrop}
    >
      <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        x={view.x}
        y={view.y}
        scaleX={view.scale}
        scaleY={view.scale}
        draggable={tool === 'select' || tool === 'pan'}
        onDragEnd={(e) => {
          if (e.target === stageRef.current) setView((v) => ({ ...v, x: e.target.x(), y: e.target.y() }));
        }}
        onWheel={onWheel}
        onMouseDown={onStageMouseDown}
        onClick={onStageClick}
        onDblClick={onDblClick}
        onMouseMove={onMouseMove}
        onContextMenu={(e) => {
          e.evt.preventDefault();
          if (wallStart) {
            setWallStart(null);
            setCtxMenu(null);
            return;
          }
          if (useScene.getState().scene.background) {
            setCtxMenu({ x: e.evt.clientX, y: e.evt.clientY });
          } else {
            setCtxMenu(null);
          }
        }}
      >
        <Layer listening={false}>
          {bgImg && background?.visible && (
            <KImage
              image={bgImg}
              x={background.x}
              y={background.y}
              scaleX={background.metersPerPixel}
              scaleY={background.metersPerPixel}
              opacity={background.opacity}
            />
          )}
          <Grid view={view} size={size} step={gridSize} />
        </Layer>

        <Layer listening={false}>
          {rooms && highlight != null && highlight < rooms.rooms.length && <RoomHighlight map={rooms} index={highlight} />}
        </Layer>
        <Layer listening={tool === 'select'}>
          {rooms?.rooms.map((r) => (
            <RoomLabel key={r.index} room={r} px={px} highlighted={highlight === r.index} />
          ))}
        </Layer>

        <StructureLayer
          walls={walls}
          wallOutlines={wallOutlines}
          wallExt={wallExt}
          wallById={wallById}
          openings={openings}
          sceneWallColor={sceneWallColor}
          wallLineColor={pc.wallLine}
          px={px}
          selectedWallId={selection?.kind === 'wall' ? selection.id : null}
          selectedOpeningId={selection?.kind === 'opening' ? selection.id : null}
          interactive={tool === 'select'}
          wallsLocked={wallsLocked}
          grid={snapToGrid ? gridSize : null}
          showDims={showDims}
        />

        <Layer>
          {furnitureByHeight.map((f) => (
            <FurnitureShape
              key={f.id}
              item={f}
              px={px}
              selected={selection?.kind === 'furniture' && selection.id === f.id}
              colliding={!!collisions[f.id]}
              interactive={tool === 'select'}
              locked={lockedFurniture.has(f.id)}
              showDims={showDims}
            />
          ))}
          {selection?.kind === 'wall' && tool === 'select' && (() => {
            const w = wallById.get(selection.id);
            return w ? (
              <>
                <WallAngleMark wall={w} walls={walls} px={px} />
                <WallHandles wall={w} px={px} snap={(p, end, evt) => snapPoint(p, w[end === 'a' ? 'b' : 'a'], evt, w.id, w[end])} />
              </>
            ) : null;
          })()}
        </Layer>

        <Layer listening={false}>
          {dropGhost && (
            <Group opacity={0.75}>
              <OpeningShape opening={{ ...dropGhost.opening, id: 'ghost' }} wall={dropGhost.wall} px={px} selected interactive={false} />
            </Group>
          )}
          {furnitureGhost && (
            <Group x={furnitureGhost.position.x} y={furnitureGhost.position.y} rotation={deg(furnitureGhost.rotation)}>
              <Rect
                x={-furnitureGhost.dims.width / 2}
                y={-furnitureGhost.dims.depth / 2}
                width={furnitureGhost.dims.width}
                height={furnitureGhost.dims.depth}
                fill="rgba(0, 88, 163, 0.18)"
                stroke="#0058a3"
                strokeWidth={1.5 * px}
                dash={[5 * px, 3 * px]}
                perfectDrawEnabled={false}
              />
              <Line points={[-0.06, furnitureGhost.dims.depth / 2 - 0.02, 0, furnitureGhost.dims.depth / 2 + 0.05, 0.06, furnitureGhost.dims.depth / 2 - 0.02]} stroke="#0058a3" strokeWidth={1.5 * px} perfectDrawEnabled={false} />
            </Group>
          )}
          {walkVisible && <WalkEntryMarker px={px} />}
          {wallStart && preview && (
            <>
              <Line points={flat([wallStart, preview])} stroke="#0058a3" strokeWidth={defaultWallThickness} opacity={0.5} perfectDrawEnabled={false} />
              <Text x={(wallStart.x + preview.x) / 2} y={(wallStart.y + preview.y) / 2 - 18 * px} text={fmt(dist(wallStart, preview))} fontSize={12 * px} fill="#0058a3" fontStyle="bold" perfectDrawEnabled={false} />
              <WallAngleMark wall={{ id: '__preview', a: wallStart, b: preview, thickness: defaultWallThickness }} walls={walls} px={px} />
            </>
          )}
          {tool === 'wall' && cursor && !wallStart && <Circle {...snapPoint(cursor, null)} radius={4 * px} fill="#0058a3" perfectDrawEnabled={false} />}
          {calib.map((p, i) => (
            <Circle key={i} x={p.x} y={p.y} radius={5 * px} fill="#e4572e" stroke="#fff" strokeWidth={1.5 * px} perfectDrawEnabled={false} />
          ))}
          {tool === 'calibrate' && calib.length === 1 && cursor && <Line points={flat([calib[0], cursor])} stroke="#e4572e" strokeWidth={2 * px} dash={[6 * px, 4 * px]} perfectDrawEnabled={false} />}
          {calib.length === 2 && <Line points={flat(calib)} stroke="#e4572e" strokeWidth={2 * px} perfectDrawEnabled={false} />}
        </Layer>
        <Layer listening={tool === 'select'}>
          <PickedMarker px={px} />
        </Layer>
        <Layer listening={false}>
          <FlashMarker px={px} />
          {marquee && (
            <Rect
              x={Math.min(marquee.a.x, marquee.b.x)}
              y={Math.min(marquee.a.y, marquee.b.y)}
              width={Math.abs(marquee.b.x - marquee.a.x)}
              height={Math.abs(marquee.b.y - marquee.a.y)}
              fill="rgba(0, 88, 163, 0.08)"
              stroke="#0058a3"
              strokeWidth={1.5 * px}
              dash={[6 * px, 4 * px]}
            />
          )}
        </Layer>
        {tourVisible && (
          <Layer listening={tool === 'select'}>
            <TourRouteMarker px={px} interactive={tool === 'select'} />
            <GuideMarker px={px} />
          </Layer>
        )}
      </Stage>

      <div className="editor2d-hud">
        <span ref={cursorHudRef} />
        <span>{Math.round(view.scale)} px/m</span>
        <button className="link" onClick={() => window.dispatchEvent(new Event('irp:fit'))}><ToolbarIcon name="fit" size={14} />{t('e2d.fit')}</button>
      </div>
      <ToolHint tool={tool} drawing={!!wallStart} calibCount={calib.length} hasBackground={!!background} />
      {ctxMenu && background && <FloorPlanContextMenu pos={ctxMenu} onClose={closeCtxMenu} />}

      {calib.length === 2 && (
        <div className="modal-backdrop">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault();
              applyCalibration();
            }}
          >
            <h3>{t('e2d.calibTitle')}</h3>
            <p className="muted">
              {t('e2d.calibMeasured', { m: dist(calib[0], calib[1]).toFixed(3) })}
            </p>
            <label className="field">
              <span>{t('e2d.calibDistance')}</span>
              <input autoFocus value={calibInput} onChange={(e) => setCalibInput(e.target.value)} placeholder={t('e2d.calibPlaceholder')} inputMode="decimal" />
            </label>
            {!background && <p className="warn">{t('e2d.calibNoPlan')}</p>}
            <div className="row end">
              <button type="button" onClick={() => setCalib([])}>{t('e2d.cancel')}</button>
              <button type="submit" className="primary">{t('e2d.apply')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
});

/** Room name label centred on its room; caches text width at 11px to avoid measureText on zoom. */
/** Walls and openings on their own Konva Layer so dragging furniture never re-rasterizes structure. */
const StructureLayer = memo(function StructureLayer({
  walls,
  wallOutlines,
  wallExt,
  wallById,
  openings,
  sceneWallColor,
  wallLineColor,
  px,
  selectedWallId,
  selectedOpeningId,
  interactive,
  wallsLocked,
  grid,
  showDims,
}: {
  walls: Wall[];
  wallOutlines: { id: string; points: number[] }[];
  wallExt: Map<string, { a: number; b: number }>;
  wallById: Map<string, Wall>;
  openings: Opening[];
  sceneWallColor: string | undefined;
  wallLineColor: string;
  px: number;
  selectedWallId: string | null;
  selectedOpeningId: string | null;
  interactive: boolean;
  wallsLocked: boolean;
  grid: number | null;
  showDims: boolean;
}) {
  return (
    <Layer>
      {/* outlines first, fills on top: joined walls read as one outline with no seams at corners */}
      {wallOutlines.map((o) => (
        <Line key={`o-${o.id}`} points={o.points} closed stroke={wallLineColor} strokeWidth={3 * px} lineJoin="miter" listening={false} perfectDrawEnabled={false} />
      ))}
      {walls.map((w) => (
        <WallShape
          key={w.id}
          wall={w}
          paint={w.color ?? sceneWallColor}
          extA={wallExt.get(w.id)?.a ?? 0}
          extB={wallExt.get(w.id)?.b ?? 0}
          px={px}
          selected={selectedWallId === w.id}
          interactive={interactive}
          movable={interactive && !wallsLocked}
          grid={grid}
          showDims={showDims}
        />
      ))}
      {openings.map((o) => {
        const w = wallById.get(o.wallId);
        return w ? <OpeningShape key={o.id} opening={o} wall={w} px={px} selected={selectedOpeningId === o.id} interactive={interactive && !wallsLocked} /> : null;
      })}
    </Layer>
  );
});

const RoomLabel = memo(function RoomLabel({ room: r, px, highlighted }: { room: RoomMap['rooms'][number]; px: number; highlighted: boolean }) {
  const t = useT();
  const label = r.name;
  const fontSize = 11 * px;
  const offsetX = (measureRoomLabel(label) / 2) * px;
  const pc = usePlanColors();
  return (
    <Group>
    {r.locked && <Path data={iconPaths.lock} x={r.centre.x - offsetX - 14 * px} y={r.centre.y - 7 * px}
      scaleX={px / 2} scaleY={px / 2} stroke={pc.roomLabelLocked} strokeWidth={2} listening={false} />}
    <Text
      offsetX={offsetX}
      onClick={(e) => {
        e.cancelBubble = true;
        const st = useRuntime.getState();
        st.setHighlightRoom(st.highlightRoom === r.index ? null : r.index);
      }}
      onDblClick={(e) => {
        e.cancelBubble = true;
        const name = window.prompt(t('e2d.roomPrompt'), r.name);
        if (name == null) return;
        const v = name.trim();
        if (v !== r.name) useScene.getState().updateRoom(r.index, { name: v || undefined });
      }}
      onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = 'text')}
      onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
      x={r.centre.x}
      y={r.centre.y - 7 * px}
      text={label}
      fontSize={fontSize}
      fill={highlighted ? pc.roomLabelOn : r.locked ? pc.roomLabelLocked : pc.roomLabel}
      fontStyle="bold"
      perfectDrawEnabled={false}
    />
    </Group>
  );
});

const ENTRY_COLOR = '#1a8a52';

/** Shows where first-person walking starts: the entry door and an arrow into the room. */
const WalkEntryMarker = memo(function WalkEntryMarker({ px }: { px: number }) {
  const t = useT();
  const walls = useScene((s) => s.scene.walls);
  const openings = useScene((s) => s.scene.openings);
  const furniture = useScene((s) => s.scene.furniture);
  const wallHeight = useScene((s) => s.scene.settings.wallHeight);
  const entry = useScene((s) => s.scene.settings.walkEntry);
  const start = useMemo(
    () => (walls.length ? walkStart(walls, openings, furniture, wallHeight, WALK_RADIUS, walkEntryOf(entry)) : null),
    [walls, openings, furniture, wallHeight, entry],
  );
  if (!start) return null;
  const { position: p, facing: f, doorId } = start;
  const door = openings.find((o) => o.id === doorId);
  const wall = door && walls.find((w) => w.id === door.wallId);
  const L = 0.55; // arrow length, metres
  const labelText = door ? t('e2d.walkEntrance') : t('e2d.walkStart');
  return (
    <Group>
      {door && wall && (() => {
        // green bar across the doorway, on the room side of the wall
        const d = wallDir(wall);
        const c = add(wall.a, mul(d, door.offset));
        const half = mul(d, door.width / 2);
        const inset = mul(f, wall.thickness / 2);
        const a = add(add(c, inset), mul(half, -1));
        const b = add(add(c, inset), half);
        return <Line points={flat([a, b])} stroke={ENTRY_COLOR} strokeWidth={4 * px} lineCap="round" />;
      })()}
      <Circle x={p.x} y={p.y} radius={WALK_RADIUS} fill={ENTRY_COLOR} opacity={0.12} stroke={ENTRY_COLOR} strokeWidth={1 * px} dash={[4 * px, 3 * px]} />
      <Arrow
        points={flat([add(p, mul(f, -L / 2)), add(p, mul(f, L / 2))])}
        stroke={ENTRY_COLOR}
        fill={ENTRY_COLOR}
        strokeWidth={2.5 * px}
        pointerLength={9 * px}
        pointerWidth={9 * px}
      />
      <Text
        x={p.x + 10 * px}
        y={p.y - 7 * px}
        text={labelText}
        fontSize={11 * px}
        fontStyle="bold"
        fill={ENTRY_COLOR}
        padding={2 * px}
      />
    </Group>
  );
});

const TOUR_COLOR = '#f6a23c';

/** the guided tour's route: a dashed line and numbered stops */
/**
 * 豆豆 in the plan during the tour: a little orange figure with its red hat
 * pointing the way it faces, moved every frame from the 3D tour (no React
 * re-render: the Konva node is updated directly).
 */
const GuideMarker = memo(function GuideMarker({ px }: { px: number }) {
  const t = useT();
  const node = useRef<Konva.Group>(null);
  const turn = useRef<Konva.Group>(null);
  useEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const g = node.current;
      if (g) {
        const key = guidePose.live ? `${guidePose.x.toFixed(3)},${guidePose.y.toFixed(3)},${guidePose.yaw.toFixed(3)}` : 'off';
        if (key !== last) {
          last = key;
          g.visible(guidePose.live);
          g.position({ x: guidePose.x, y: guidePose.y });
          // facing (sin yaw, cos yaw); the hat points along the group's +y
          turn.current?.rotation(-deg(guidePose.yaw));
          g.getLayer()?.batchDraw();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const r = 11 * px;
  return (
    <Group ref={node} listening={false} visible={false}>
      <Circle radius={r * 1.9} fill={TOUR_COLOR} opacity={0.18} />
      <Group ref={turn}>
        {/* the hat: a red wedge pointing where 豆豆 faces */}
        <Line points={[-r * 0.75, r * 0.45, 0, r * 1.75, r * 0.75, r * 0.45]} closed fill="#d9443a" stroke="#fff" strokeWidth={1.5 * px} />
        <Circle radius={r} fill="#f2a33a" stroke="#fff" strokeWidth={2 * px} shadowColor="#000" shadowOpacity={0.25} shadowBlur={4 * px} />
        <Circle x={-r * 0.35} y={r * 0.35} radius={r * 0.14} fill="#3b2a1a" />
        <Circle x={r * 0.35} y={r * 0.35} radius={r * 0.14} fill="#3b2a1a" />
      </Group>
      <Text text={t('tour.guideName')} x={-30 * px} y={r * 2 + 2 * px} width={60 * px} align="center" fontSize={11 * px} fontStyle="bold" fill="#c76a00" />
    </Group>
  );
});

/**
 * The items of a box-selection: a blue outline around each, and how many.
 * Drag any of them to move the whole group; click one to select just it.
 */
const PickedMarker = memo(function PickedMarker({ px }: { px: number }) {
  const t = useT();
  const picked = useScene((s) => s.picked);
  const furniture = useScene((s) => s.scene.furniture);
  const openings = useScene((s) => s.scene.openings);
  const walls = useScene((s) => s.scene.walls);
  const drag = useRef<{ base: Scene; start: Vec2; raf: number; d: Vec2 } | null>(null);
  if (!picked.length) return null;
  const pad = 4 * px;
  const boxes: { ref: PickRef; c: Vec2; w: number; h: number; rot: number }[] = [];
  for (const p of picked) {
    if (p.kind === 'furniture') {
      const f = furniture.find((x) => x.id === p.id);
      if (f) boxes.push({ ref: p, c: f.position, w: f.dims.width, h: f.dims.depth, rot: f.rotation });
    } else if (p.kind === 'wall') {
      const w = walls.find((x) => x.id === p.id);
      if (w) boxes.push({ ref: p, c: mul(add(w.a, w.b), 0.5), w: Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), h: w.thickness, rot: wallAngle(w) });
    } else {
      const o = openings.find((x) => x.id === p.id);
      const w = o && walls.find((x) => x.id === o.wallId);
      if (o && w) boxes.push({ ref: p, c: add(w.a, mul(wallDir(w), o.offset)), w: o.width, h: w.thickness, rot: wallAngle(w) });
    }
  }
  if (!boxes.length) return null;
  const all = boxes.flatMap((b) => boxCorners(b.c, b.w, b.h, b.rot));
  const top = { x: Math.min(...all.map((p) => p.x)), y: Math.min(...all.map((p) => p.y)) };
  const cursor = (e: Konva.KonvaEventObject<MouseEvent>, c: string) => (e.target.getStage()!.container().style.cursor = c);
  return (
    <Group
      draggable
      onMouseEnter={(e) => cursor(e, 'move')}
      onMouseLeave={(e) => cursor(e, '')}
      // the handle itself never moves: the items move, and their outlines are redrawn with them
      dragBoundFunc={function (this: Konva.Node) {
        return this.getAbsolutePosition();
      }}
      onDragStart={(e) => {
        e.cancelBubble = true;
        const st = useScene.getState();
        st.checkpoint();
        drag.current = { base: st.scene, start: e.target.getStage()!.getRelativePointerPosition()!, raf: 0, d: { x: 0, y: 0 } };
      }}
      onDragMove={(e) => {
        e.cancelBubble = true;
        const g = drag.current;
        if (!g) return;
        const p = e.target.getStage()!.getRelativePointerPosition()!;
        g.d = { x: p.x - g.start.x, y: p.y - g.start.y };
        if (!g.raf)
          g.raf = requestAnimationFrame(() => {
            g.raf = 0;
            useScene.getState().movePicked(g.d.x, g.d.y, { base: g.base, history: false });
          });
      }}
      onDragEnd={(e) => {
        e.cancelBubble = true;
        const g = drag.current;
        drag.current = null;
        if (!g) return;
        cancelAnimationFrame(g.raf);
        useScene.getState().movePicked(g.d.x, g.d.y, { base: g.base, history: false });
      }}
    >
      {boxes.map((b) => (
        <Group
          key={b.ref.id}
          x={b.c.x}
          y={b.c.y}
          rotation={deg(b.rot)}
          onClick={(e) => {
            if (e.evt.shiftKey) return;
            e.cancelBubble = true;
            useScene.getState().select(b.ref);
          }}
        >
          <Rect x={-b.w / 2 - pad} y={-b.h / 2 - pad} width={b.w + 2 * pad} height={b.h + 2 * pad} fill="rgba(0, 88, 163, 0.12)" stroke="#0058a3" strokeWidth={2 * px} cornerRadius={3 * px} perfectDrawEnabled={false} />
        </Group>
      ))}
      <Text x={top.x} y={top.y - 18 * px} text={t('e2d.picked', { n: boxes.length })} fontSize={12 * px} fontStyle="bold" fill="#0058a3" listening={false} />
    </Group>
  );
});

const FLASH_COLOR = '#ff8a00';

/** a blinking outline on the item just picked from the list, so it is easy to find */
const FlashMarker = memo(function FlashMarker({ px }: { px: number }) {
  const { kind, id, seq } = useFlash();
  const item = useScene((s) => (kind === 'furniture' ? s.scene.furniture.find((f) => f.id === id) : undefined));
  const opening = useScene((s) => (kind === 'opening' ? s.scene.openings.find((o) => o.id === id) : undefined));
  const wall = useScene((s) => (opening ? s.scene.walls.find((w) => w.id === opening.wallId) : undefined));
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!id) return setLevel(0);
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const t = performance.now() - t0;
      setLevel(flashLevel(t));
      if (t < 2000) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [id, seq]);
  if (!id || level <= 0.01) return null;
  let box: { x: number; y: number; w: number; h: number; rot: number } | null = null;
  if (item) box = { x: item.position.x, y: item.position.y, w: item.dims.width, h: item.dims.depth, rot: deg(item.rotation) };
  else if (opening && wall) {
    const c = add(wall.a, mul(wallDir(wall), opening.offset));
    box = { x: c.x, y: c.y, w: opening.width, h: wall.thickness, rot: deg(wallAngle(wall)) };
  }
  if (!box) return null;
  const pad = 10 * px;
  return (
    <Group x={box.x} y={box.y} rotation={box.rot} listening={false}>
      <Rect
        x={-box.w / 2 - pad}
        y={-box.h / 2 - pad}
        width={box.w + 2 * pad}
        height={box.h + 2 * pad}
        cornerRadius={6 * px}
        fill={FLASH_COLOR}
        opacity={0.28 * level}
        stroke={FLASH_COLOR}
        strokeWidth={4 * px}
        strokeScaleEnabled
        shadowColor={FLASH_COLOR}
        shadowBlur={18 * px * level}
        perfectDrawEnabled={false}
      />
      <Rect
        x={-box.w / 2 - pad}
        y={-box.h / 2 - pad}
        width={box.w + 2 * pad}
        height={box.h + 2 * pad}
        cornerRadius={6 * px}
        stroke={FLASH_COLOR}
        strokeWidth={3.5 * px}
        opacity={level}
        perfectDrawEnabled={false}
      />
    </Group>
  );
});

/**
 * The guided tour's route: a dashed line with numbered stops. With the select
 * tool it can be edited: drag a stop to move it, drag the line to bend the
 * route through a new pass-through point, drag that point, double-click it to
 * remove it. Any edit makes the route the project's own (settings.tourStops).
 */
const TourRouteMarker = memo(function TourRouteMarker({ px, interactive }: { px: number; interactive: boolean }) {
  const t = useT();
  const plan = useTour((s) => s.plan);
  // while dragging: where the pointer is and the two route points it now joins
  const [drag, setDrag] = useState<{ from: Vec2; to: Vec2; at: Vec2 } | null>(null);
  const grab = useRef(0);
  if (!plan) return null;
  const r = 9 * px;
  const save = (tourStops: TourPoint[]) => useScene.getState().updateSettings({ tourStops });
  const pointer = (e: Konva.KonvaEventObject<DragEvent | MouseEvent>) => e.target.getStage()!.getRelativePointerPosition()!;
  const cursor = (e: Konva.KonvaEventObject<MouseEvent>, c: string) => (e.target.getStage()!.container().style.cursor = c);
  const ws = plan.waypoints;
  // neighbours of a spot on the route: the previous route point (or the start) and the next (or the end)
  const around = (sBefore: number, sAfter: number) => ({
    from: [...ws].reverse().find((w) => w.s < sBefore - 1e-6)?.point ?? plan.points[0],
    to: ws.find((w) => w.s > sAfter + 1e-6)?.point ?? plan.points[plan.points.length - 1],
  });
  let n = 0;
  return (
    <Group listening={interactive}>
      <Line
        points={flat(plan.points)}
        stroke={TOUR_COLOR}
        strokeWidth={2.5 * px}
        hitStrokeWidth={14 * px}
        dash={[7 * px, 5 * px]}
        lineCap="round"
        lineJoin="round"
        opacity={drag ? 0.35 : 0.9}
        draggable={interactive}
        onMouseEnter={(e) => cursor(e, 'grab')}
        onMouseLeave={(e) => cursor(e, '')}
        onDragStart={(e) => {
          e.cancelBubble = true;
          const hit = nearestOnRoute(plan, pointer(e));
          grab.current = hit.s;
          setDrag({ ...around(hit.s, hit.s), at: hit.point });
        }}
        onDragMove={(e) => {
          e.cancelBubble = true;
          e.target.position({ x: 0, y: 0 }); // the line stays; a new point follows the pointer
          const at = pointer(e);
          setDrag((d) => d && { ...d, at });
        }}
        onDragEnd={(e) => {
          e.cancelBubble = true;
          e.target.position({ x: 0, y: 0 });
          setDrag(null);
          save(bendRoute(plan, grab.current, pointer(e)));
        }}
      />
      {drag && (
        <Group listening={false}>
          <Line points={flat([drag.from, drag.at, drag.to])} stroke={TOUR_COLOR} strokeWidth={2.5 * px} dash={[7 * px, 5 * px]} lineCap="round" lineJoin="round" />
          <Circle x={drag.at.x} y={drag.at.y} radius={5 * px} fill="#fff" stroke={TOUR_COLOR} strokeWidth={2.5 * px} />
        </Group>
      )}
      {ws.map((w) => {
        const label = w.via ? '' : String(++n);
        return (
          <Group
            key={`${w.via ? 'v' : 's'}${w.index}`}
            x={w.point.x}
            y={w.point.y}
            draggable={interactive}
            onMouseEnter={(e) => cursor(e, 'move')}
            onMouseLeave={(e) => cursor(e, '')}
            onDragStart={(e) => {
              e.cancelBubble = true;
              setDrag({ ...around(w.s, w.s), at: w.point });
            }}
            onDragMove={(e) => {
              e.cancelBubble = true;
              const at = { x: e.target.x(), y: e.target.y() };
              setDrag((d) => d && { ...d, at });
            }}
            onDragEnd={(e) => {
              e.cancelBubble = true;
              const to = { x: e.target.x(), y: e.target.y() };
              setDrag(null);
              save(moveRoutePoint(plan, w.index, to));
            }}
            onDblClick={(e) => {
              if (!w.via) return;
              e.cancelBubble = true;
              save(plan.editable.filter((_, i) => i !== w.index));
            }}
          >
            {w.via ? (
              <>
                <Circle radius={5 * px} fill="#fff" stroke={TOUR_COLOR} strokeWidth={2.5 * px} hitStrokeWidth={10 * px} />
                {interactive && <Text text={t('e2d.tourVia')} x={7 * px} y={-6 * px} fontSize={10 * px} fill={TOUR_COLOR} listening={false} />}
              </>
            ) : (
              <>
                <Circle radius={r} fill={TOUR_COLOR} stroke="#fff" strokeWidth={1.5 * px} />
                <Text text={label} x={-r} y={-r} width={2 * r} height={2 * r} align="center" verticalAlign="middle" fontSize={11 * px} fontStyle="bold" fill="#fff" listening={false} />
              </>
            )}
          </Group>
        );
      })}
    </Group>
  );
});

function ToolHint({ tool, drawing, calibCount, hasBackground }: { tool: string; drawing: boolean; calibCount: number; hasBackground: boolean }) {
  const t = useT();
  const text: Record<string, string> = {
    select: t('hint.select'),
    pan: t('hint.pan'),
    wall: drawing ? t('hint.wallDrawing') : t('hint.wall'),
    door: t('hint.door'),
    window: t('hint.window'),
    calibrate: !hasBackground ? t('hint.calibNoPlan') : calibCount === 0 ? t('hint.calibFirst') : t('hint.calibSecond'),
  };
  return <div className="tool-hint">{text[tool]}</div>;
}

const Grid = memo(function Grid({ view, size, step }: { view: { x: number; y: number; scale: number }; size: { width: number; height: number }; step: number }) {
  // choose a grid spacing that stays >= 12px on screen
  const minor = [step, 0.1, 0.25, 0.5, 1, 2, 5].find((s) => s * view.scale >= 12) ?? 5;
  const major = minor < 1 ? 1 : minor * 5;
  const pc = usePlanColors();
  return (
    <Shape
      perfectDrawEnabled={false}
      sceneFunc={(ctx) => {
        const x0 = -view.x / view.scale;
        const y0 = -view.y / view.scale;
        const x1 = x0 + size.width / view.scale;
        const y1 = y0 + size.height / view.scale;
        const c = ctx._context;
        const lw = 1 / view.scale;
        for (const [s, color] of [
          [minor, pc.gridMinor],
          [major, pc.gridMajor],
        ] as const) {
          c.beginPath();
          for (let x = Math.floor(x0 / s) * s; x <= x1; x += s) {
            c.moveTo(x, y0);
            c.lineTo(x, y1);
          }
          for (let y = Math.floor(y0 / s) * s; y <= y1; y += s) {
            c.moveTo(x0, y);
            c.lineTo(x1, y);
          }
          c.strokeStyle = color;
          c.lineWidth = lw;
          c.stroke();
        }
      }}
    />
  );
});

/**
 * A wall in plan: drawn in the plan's ink, or in its paint colour once one is
 * chosen (for the wall or for all walls) with an ink outline so pale paints
 * stay visible. Selected: blue, or the paint with a blue outline.
 */
const WallShape = memo(function WallShape({ wall, paint, extA, extB, px, selected, interactive, movable, grid, showDims }: { wall: Wall; paint?: string; extA: number; extB: number; px: number; selected: boolean; interactive: boolean; movable: boolean; grid: number | null; showDims: boolean }) {
  const select = useScene((s) => s.select);
  // a selected wall drags as a whole (joined corners follow); `moved` is how far it has been moved so far
  const moved = useRef({ x: 0, y: 0 });
  const pc = usePlanColors();
  const geom = useMemo(() => {
    const L = wallLength(wall);
    const mid = mul(add(wall.a, wall.b), 0.5);
    const n = perp(wallDir(wall));
    let angle = deg(wallAngle(wall));
    if (angle > 90 || angle < -90) angle += 180;
    return { L, mid, n, angle, points: flat(wallPolygon(wall, extA, extB)) };
  }, [wall, extA, extB]);
  const { L, mid, n, angle, points } = geom;
  const labelPos = add(mid, mul(n, wall.thickness / 2 + 10 * px));
  return (
    <Group>
      <Line
        points={points}
        closed
        fill={paint ?? (selected ? '#0058a3' : pc.wall)}
        stroke={selected ? (paint ? '#0058a3' : '#003e73') : paint ? pc.wallLine : pc.wall}
        strokeWidth={(selected && paint ? 3 : 1) * px}
        hitStrokeWidth={8 * px}
        perfectDrawEnabled={false}
        listening={interactive}
        draggable={selected && movable}
        onClick={(e) => {
          e.cancelBubble = true;
          select({ kind: 'wall', id: wall.id });
        }}
        onTap={() => select({ kind: 'wall', id: wall.id })}
        onDragStart={(e) => {
          e.cancelBubble = true;
          moved.current = { x: 0, y: 0 };
          useScene.getState().checkpoint();
        }}
        onDragMove={(e) => {
          e.cancelBubble = true;
          // Konva keeps the node at the whole pointer drag; snap that to the grid (Alt: free) and apply what is new
          const node = e.target;
          const total = { x: node.x(), y: node.y() };
          const step = grid && !e.evt.altKey ? grid : 0;
          const target = step ? { x: snapValue(total.x, step), y: snapValue(total.y, step) } : total;
          const dx = target.x - moved.current.x;
          const dy = target.y - moved.current.y;
          if (dx || dy) useScene.getState().nudgeSelection(dx, dy, false);
          moved.current = target;
          // the wall's points now include `target`: offset the node by only the unsnapped rest, so it sits under the pointer
          node.position({ x: total.x - target.x, y: total.y - target.y });
        }}
        onDragEnd={(e) => {
          e.cancelBubble = true;
          e.target.position({ x: 0, y: 0 });
        }}
        onMouseEnter={(e) => {
          if (selected && movable) e.target.getStage()!.container().style.cursor = 'move';
        }}
        onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
      />
      {showDims && L > 0.2 && (
        <Text
          x={labelPos.x}
          y={labelPos.y}
          rotation={angle}
          offsetX={30 * px}
          offsetY={6 * px}
          width={60 * px}
          align="center"
          text={fmt(L)}
          fontSize={11 * px}
          fill={pc.dimText}
          listening={false}
          perfectDrawEnabled={false}
        />
      )}
    </Group>
  );
});

/** the angle a wall makes with the wall it joins: an arc at the joint and its value in degrees */
function WallAngleMark({ wall, walls, px }: { wall: Wall; walls: Wall[]; px: number }) {
  const joint = useMemo(() => wallJoint(wall, walls), [wall, walls]);
  if (!joint) return null;
  const L = dist(wall.a, wall.b);
  const r = Math.min(0.4, L * 0.35, 40 * px);
  if (r < 8 * px) return null;
  const refDeg = deg(Math.atan2(joint.ref.y, joint.ref.x));
  const sweep = deg(joint.angle);
  const start = sweep >= 0 ? refDeg : refDeg + sweep;
  const mid = ((start + Math.abs(sweep) / 2) * Math.PI) / 180;
  const label = `${Math.round(Math.abs(sweep) * 10) / 10}°`;
  const lr = r + 14 * px;
  const square = Math.abs(Math.abs(sweep) - 90) < 0.05;
  return (
    <Group listening={false}>
      <Arc x={joint.at.x} y={joint.at.y} innerRadius={r} outerRadius={r} angle={Math.abs(sweep)} rotation={start} stroke="#d64b2a" strokeWidth={1.6 * px} perfectDrawEnabled={false} />
      <Text
        x={joint.at.x + Math.cos(mid) * lr}
        y={joint.at.y + Math.sin(mid) * lr}
        width={60 * px}
        offsetX={30 * px}
        offsetY={6 * px}
        align="center"
        text={label}
        fontSize={11 * px}
        fontStyle={square ? 'normal' : 'bold'}
        fill="#d64b2a"
        perfectDrawEnabled={false}
      />
    </Group>
  );
}

function WallHandles({ wall, px, snap }: { wall: Wall; px: number; snap: (p: Vec2, end: 'a' | 'b', evt?: MouseEvent) => Vec2 }) {
  const { moveWallEndpoint, checkpoint } = useScene.getState();
  const pc = usePlanColors();
  return (
    <>
      {(['a', 'b'] as const).map((end) => (
        <Circle
          key={end}
          x={wall[end].x}
          y={wall[end].y}
          radius={6 * px}
          fill={pc.handle}
          stroke="#0058a3"
          strokeWidth={2 * px}
          draggable
          onDragStart={(e) => {
            e.cancelBubble = true;
            checkpoint();
          }}
          onDragMove={(e) => {
            e.cancelBubble = true;
            const p = snap({ x: e.target.x(), y: e.target.y() }, end, e.evt);
            moveWallEndpoint(wall.id, end, p);
            e.target.position(p);
          }}
          onDragEnd={(e) => (e.cancelBubble = true)}
          onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = 'move')}
          onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
        />
      ))}
    </>
  );
}

const OpeningShape = memo(function OpeningShape({ opening: o, wall, px, selected, interactive }: { opening: Opening; wall: Wall; px: number; selected: boolean; interactive: boolean }) {
  const { select, updateOpening, checkpoint } = useScene.getState();
  const d = wallDir(wall);
  const c = add(wall.a, mul(d, o.offset));
  const angle = deg(wallAngle(wall));
  const t = wall.thickness;
  const pc = usePlanColors();
  const color = selected ? '#0058a3' : pc.ink;
  return (
    <Group
      x={c.x}
      y={c.y}
      rotation={angle}
      draggable={interactive}
      listening={interactive}
      onClick={(e) => {
        e.cancelBubble = true;
        select({ kind: 'opening', id: o.id });
      }}
      onDragStart={(e) => {
        e.cancelBubble = true;
        checkpoint();
        select({ kind: 'opening', id: o.id });
      }}
      onDragMove={(e) => {
        e.cancelBubble = true;
        const { t: tt } = projectOnSegment({ x: e.target.x(), y: e.target.y() }, wall.a, wall.b);
        const offset = freeOffset(o.width, tt * wallLength(wall), wall, wallOpenings(useScene.getState().scene, wall.id, o.id)) ?? o.offset;
        updateOpening(o.id, { offset }, { history: false });
        const p = add(wall.a, mul(d, offset));
        e.target.position(p);
      }}
      onDragEnd={(e) => (e.cancelBubble = true)}
    >
      {/* cut the wall */}
      <Rect x={-o.width / 2} y={-t / 2 - 0.5 * px} width={o.width} height={t + px} fill={pc.cut} perfectDrawEnabled={false} listening={false} />
      <Group listening={false}>
        <OpeningSymbol opening={o} t={t} px={px} color={color} />
      </Group>
      {/* generous hit area */}
      <Rect x={-o.width / 2} y={-t / 2 - 4 * px} width={o.width} height={t + 8 * px} fill="transparent" perfectDrawEnabled={false} />
    </Group>
  );
});

/** Plan symbol of a door / window, drawn in the opening's local frame (x along the wall). */
function OpeningSymbol({ opening: o, t, px, color }: { opening: Pick<Opening, 'type' | 'style' | 'width' | 'swing'>; t: number; px: number; color: string }) {
  const w = o.width;
  const style = openingStyle(o);
  const jambs = (
    <>
      <Line points={[-w / 2, -t / 2, -w / 2, t / 2]} stroke={color} strokeWidth={1.5 * px} perfectDrawEnabled={false} />
      <Line points={[w / 2, -t / 2, w / 2, t / 2]} stroke={color} strokeWidth={1.5 * px} perfectDrawEnabled={false} />
    </>
  );
  if (o.type === 'window') {
    return (
      <>
        <Line points={[-w / 2, -t / 2, w / 2, -t / 2]} stroke={color} strokeWidth={1.2 * px} perfectDrawEnabled={false} />
        <Line points={[-w / 2, t / 2, w / 2, t / 2]} stroke={color} strokeWidth={1.2 * px} perfectDrawEnabled={false} />
        <Line points={[-w / 2, 0, w / 2, 0]} stroke="#4aa3df" strokeWidth={2 * px} perfectDrawEnabled={false} />
        {style === 'casement2' && <Line points={[0, -t / 2, 0, t / 2]} stroke={color} strokeWidth={1.2 * px} perfectDrawEnabled={false} />}
        {jambs}
      </>
    );
  }
  if (style === 'sliding') {
    // two glass panels on parallel tracks, overlapping in the middle
    const q = t / 4;
    return (
      <>
        <Line points={[-w / 2, -q, w * 0.06, -q]} stroke="#4aa3df" strokeWidth={2.5 * px} perfectDrawEnabled={false} />
        <Line points={[-w * 0.06, q, w / 2, q]} stroke="#4aa3df" strokeWidth={2.5 * px} perfectDrawEnabled={false} />
        {jambs}
      </>
    );
  }
  const leaf = (hinge: number, len: number, dir: 1 | -1) => (
    <>
      <Line points={[hinge, t / 2, hinge, t / 2 + len]} stroke={color} strokeWidth={2 * px} perfectDrawEnabled={false} />
      <Arc x={hinge} y={t / 2} innerRadius={len} outerRadius={len} angle={90} rotation={dir === 1 ? 0 : 90} stroke={color} strokeWidth={1 * px} dash={[4 * px, 3 * px]} perfectDrawEnabled={false} />
    </>
  );
  if (style === 'bifold') {
    // each half folds into two panels: a zig-zag beside each jamb
    const p = w / 4;
    const d = p * 0.7;
    const zig = (x0: number, s: 1 | -1) => [x0, t / 2, x0 + s * p * 0.7, t / 2 + d, x0 + s * p * 1.4, t / 2];
    return (
      <Group scaleY={o.swing ?? 1}>
        <Line points={zig(-w / 2, 1)} stroke={color} strokeWidth={1.8 * px} lineJoin="round" perfectDrawEnabled={false} />
        <Line points={zig(w / 2, -1)} stroke={color} strokeWidth={1.8 * px} lineJoin="round" perfectDrawEnabled={false} />
        {jambs}
      </Group>
    );
  }
  return (
    <Group scaleY={o.swing ?? 1}>
      {isDoubleLeaf(style) ? (
        <>
          {leaf(-w / 2, w / 2, 1)}
          {leaf(w / 2, w / 2, -1)}
        </>
      ) : (
        leaf(-w / 2, w, 1)
      )}
      {jambs}
    </Group>
  );
}

/** a room's floor tinted blue, drawn as horizontal runs of its mask cells */
const RoomHighlight = memo(function RoomHighlight({ map, index }: { map: RoomMap; index: number }) {
  const runs = useMemo(() => {
    const { mask, labels } = map;
    const out: number[] = []; // x, y, w triples per run
    for (let r = 0; r < mask.rows; r++) {
      let start = -1;
      for (let c = 0; c <= mask.cols; c++) {
        const on = c < mask.cols && labels[r * mask.cols + c] === index;
        if (on && start < 0) start = c;
        if (!on && start >= 0) {
          out.push(mask.x + start * mask.res, mask.y + r * mask.res, (c - start) * mask.res);
          start = -1;
        }
      }
    }
    return out;
  }, [map, index]);
  const res = map.mask.res;
  return (
    <Shape
      sceneFunc={(ctx, shape) => {
        ctx.beginPath();
        // a hair of overlap so neighbouring rows don't show seams
        for (let i = 0; i < runs.length; i += 3) ctx.rect(runs[i], runs[i + 1], runs[i + 2], res * 1.02);
        ctx.closePath();
        ctx.fillShape(shape);
      }}
      fill="rgba(0, 88, 163, 0.16)"
      perfectDrawEnabled={false}
    />
  );
});

const FurnitureShape = memo(function FurnitureShape({ item: f, px, selected, colliding, interactive, locked, showDims }: { item: FurnitureItem; px: number; selected: boolean; colliding: boolean; interactive: boolean; locked: boolean; showDims: boolean }) {
  const { select, dragFurniture, checkpoint, updateFurniture } = useScene.getState();
  const dragRaf = useRef(0);
  const dragPending = useRef<{ pos: Vec2; node: Konva.Node } | null>(null);
  useEffect(() => () => cancelAnimationFrame(dragRaf.current), []);
  useLang(); // re-render the name on a language switch
  const name = itemName(f);
  const { width: w, depth: d } = f.dims;
  const stroke = colliding ? '#e4572e' : selected ? '#0058a3' : '#5b6270';
  const fontSize = Math.min(12 * px, w / 6, d / 2.5);
  const flushDrag = () => {
    const pending = dragPending.current;
    if (!pending) return;
    dragPending.current = null;
    dragFurniture(f.id, pending.pos);
    const now = useScene.getState().scene.furniture.find((x) => x.id === f.id);
    if (now) {
      pending.node.position(now.position);
      pending.node.rotation(deg(now.rotation));
    }
  };
  return (
    <Group
      x={f.position.x}
      y={f.position.y}
      rotation={deg(f.rotation)}
      draggable={interactive && !locked}
      listening={interactive && !locked}
      onMouseDown={(e) => {
        e.cancelBubble = true;
        select({ kind: 'furniture', id: f.id });
      }}
      onClick={(e) => (e.cancelBubble = true)}
      onDragStart={(e) => {
        e.cancelBubble = true;
        checkpoint();
      }}
      onDragMove={(e) => {
        e.cancelBubble = true;
        dragPending.current = { pos: { x: e.target.x(), y: e.target.y() }, node: e.target };
        if (!dragRaf.current) {
          dragRaf.current = requestAnimationFrame(() => {
            dragRaf.current = 0;
            flushDrag();
          });
        }
      }}
      onDragEnd={(e) => {
        e.cancelBubble = true;
        cancelAnimationFrame(dragRaf.current);
        dragRaf.current = 0;
        flushDrag();
      }}
    >
      <Rect
        x={-w / 2}
        y={-d / 2}
        width={w}
        height={d}
        fill={f.color ?? '#c9b79c'}
        opacity={0.85}
        stroke={stroke}
        strokeWidth={(selected || colliding ? 2 : 1) * px}
        cornerRadius={Math.min(w, d) * 0.04}
        shadowColor="#000"
        shadowOpacity={0.25}
        shadowBlur={6 * px}
        shadowEnabled={selected}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
      {/* front edge marker */}
      <Line points={[-w / 2 + w * 0.15, d / 2 - 3 * px, w / 2 - w * 0.15, d / 2 - 3 * px]} stroke={stroke} strokeWidth={2 * px} listening={false} perfectDrawEnabled={false} />
      <Text
        x={-w / 2}
        y={-d / 2}
        width={w}
        height={d}
        align="center"
        verticalAlign="middle"
        text={showDims ? `${name}\n${Math.round(w * 100)}×${Math.round(d * 100)}` : name}
        fontSize={fontSize}
        fill="#1b1e23"
        listening={false}
        perfectDrawEnabled={false}
      />
      {selected && interactive && !locked && (
        <RotateHandle
          distance={d / 2 + 22 * px}
          px={px}
          onStart={checkpoint}
          onAngle={(ang, shift) => {
            const step = shift ? 1 : 15;
            const r = (Math.round(((ang * 180) / Math.PI) / step) * step * Math.PI) / 180;
            updateFurniture(f.id, { rotation: r }, { history: false });
          }}
          centre={f.position}
        />
      )}
    </Group>
  );
});

function RotateHandle({ distance, px, onStart, onAngle, centre }: { distance: number; px: number; onStart: () => void; onAngle: (angle: number, shift: boolean) => void; centre: Vec2 }) {
  return (
    <>
      <Line points={[0, 0, 0, distance]} stroke="#0058a3" strokeWidth={1 * px} dash={[3 * px, 3 * px]} listening={false} perfectDrawEnabled={false} />
      <Group
        x={0}
        y={distance}
        draggable
        onMouseDown={(e) => (e.cancelBubble = true)}
        onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = 'grab')}
        onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
        onDragStart={(e) => {
          e.cancelBubble = true;
          e.target.getStage()!.container().style.cursor = 'grabbing';
          onStart();
        }}
        onDragMove={(e) => {
          e.cancelBubble = true;
          const stage = e.target.getStage()!;
          const p = stage.getRelativePointerPosition()!;
          // front (+local y) should point at the pointer
          const ang = Math.atan2(-(p.x - centre.x), p.y - centre.y);
          onAngle(ang, (e.evt as MouseEvent).shiftKey);
          e.target.position({ x: 0, y: distance });
        }}
        onDragEnd={(e) => {
          e.cancelBubble = true;
          e.target.getStage()!.container().style.cursor = 'grab';
          e.target.position({ x: 0, y: distance });
        }}
      >
        {/* generous hit area + circular white/blue rotate badge */}
        <Circle radius={10 * px} fill="#ffffff" stroke="#0058a3" strokeWidth={1.8 * px} hitStrokeWidth={8 * px} perfectDrawEnabled={false} />
        <Arc innerRadius={4.5 * px} outerRadius={4.5 * px} angle={250} rotation={-45} stroke="#0058a3" strokeWidth={1.6 * px} listening={false} perfectDrawEnabled={false} />
        <Line
          points={[2.2 * px, -5.8 * px, 4.6 * px, -3.2 * px, 1.4 * px, -2.2 * px]}
          stroke="#0058a3"
          strokeWidth={1.5 * px}
          lineCap="round"
          lineJoin="round"
          listening={false}
          perfectDrawEnabled={false}
        />
      </Group>
    </>
  );
}
