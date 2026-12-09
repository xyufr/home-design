import { useEffect, useMemo, useRef, useState } from 'react';
import { useIkeaAsset } from '../../lib/useIkeaAsset';
import { kv } from '../../lib/db';
import { duplicatePosition, fitInsideWalls, normaliseAngle, snapFurniture, useScene } from '../../store/sceneStore';
import { useRuntime } from '../../store/runtimeStore';
import { PerfMonitor } from '../../components/PerfMonitor';
import { DuplicateIcon, RotateCcwIcon, RotateCwIcon, TrashIcon } from '../../components/ActionIcons';
import { EditableDims, EditableElevation } from '../../components/EditableDims';
import { ApplianceIcon } from '../../components/ApplianceLibrary';
import { sceneBounds } from '../../lib/geometry';
import { roomIndexAt, sceneRooms } from '../../lib/rooms';
import { furnitureByRoom } from '../../lib/roomGroups';
import { isoView, roomView } from '../views';
import type { Dimensions, FurnitureItem } from '../../types/scene';
import type { RenderEngine } from '../RenderEngine';
import { floatToPng, linearToSrgb } from '../blenderBundle';
import type { EnhanceReport } from '../materials/enhancer';
import { loadLibrary } from '../materials/library';
import { CLASS_LABEL, type LibraryMaterial, type MaterialClass } from '../materials/types';
import { defaultComfyOptions, PRESETS, runOnComfy, type ComfyOptions, type ComfyPreset } from './comfy';
import { comfyBundle, controlMaps, controlMapsZip } from './exports';
import { estimateIlluminant, extractFeatures, maskBox, photoKey, type Pixels } from './features';
import { guessMaterial, matchLibrary } from './guess';
import { libraryStats } from './libraryStats';
import { estimateLight, lightPatch, withLightPoint } from './lighting';
import { grabCut } from './opencv';
import { emptyMask, fillPolygon, fillRect, magicWand, maskArea, paintMask, dimOutside, strokeLine, addMask, type Mask } from './regions';
import { BAR_STOOL_CLASS, isAbortError, looksLikeBarStool, markBarStools, recogniseMaterial, SEG_MODELS, segmentPhoto, sortSegments, type Progress, type Segment } from './segment';
import { addPhoto, analysisSize, blobPixels, loadMask, loadSegmentation, loadSource, photoPixels, saveMask, saveSegmentation, saveSource, type SourceRenderMeta } from './storage';
import { useReference } from './store';
import { MissingFurniture, type AddedPiece } from './MissingFurniture';
import { catalogMatches, missingGroups } from './catalogMatch';
import { itemsInRoom, photoRoom, placePieces, roomOfPhoto, type PlaceRequest } from './autoPlace';
import { nudgeFurniture, placeFromSourceClick, type NudgeDir } from './sourcePlace';
import { useCatalog } from '../../store/catalogStore';
import { loadLocalIndex, searchCatalog, thumbnailUrl, type CatalogItem } from '../../lib/catalog';
import { iconKind, ProductIcon } from '../../components/ProductIcon';
import { colorFor, furnitureFromCatalog } from '../../lib/furnitureFactory';
import { getLiveView } from '../../lib/exportGlb';
import { BAR_STOOL, furnitureKind, itemText, labelOfTarget, suggestTargets, targetKey, targetName } from './targets';
import { LABEL_COLOR, LABEL_TEXT, type Binding, type BindingTarget, type LightPatch, type ReferencePhoto, type ReferenceState, type RegionLabel } from './types';
import { formatNumber, HTML_LANG, t as tr, useLang } from '../../i18n';
import { APPLIANCES, applianceDef, applianceName, furnitureFromAppliance, itemName, type ApplianceDef, type ApplianceGroup } from '../../lib/appliances';
import { guessReasonText } from './guess';

/**
 * Photo Reference Studio: real interior photos guide Render Studio's
 * materials and light.
 *  1. upload photos (kept in IndexedDB), take the current view as Source Render
 *  2. select a region (box, polygon, brush, magic wand, GrabCut, or AI
 *     segmentation) and bind it to furniture, the floor or the walls
 *  3. colour, texture and gloss are measured; a CC0 PBR material is matched
 *  4. the photo's light (direction, colour temperature, exposure, shadows) is estimated
 *  5. export control maps and a ComfyUI workflow for optional AI photo-realism
 * Every change is one undo step; nothing moves, nothing is deleted, the IKEA
 * models keep their geometry, size and position.
 */
type Tool = 'rect' | 'polygon' | 'brush' | 'wand' | 'grabcut' | 'light' | 'pick';

/** a photo region and the scene items it fits */
type PendingPlaceInput =
  | {
      kind: 'add';
      piece: Omit<FurnitureItem, 'id' | 'position' | 'rotation'>;
      wallMount: boolean;
      displayName: string;
    }
  | {
      kind: 'move';
      id: string;
      dims: FurnitureItem['dims'];
      wallMount: boolean;
      defaultElevation: number;
      displayName: string;
    };

type PendingPlace = PendingPlaceInput & {
  returnView: { kind: 'photo'; id: string } | { kind: 'source' } | null;
};

/** an AI-recognised region and the scene items it fits */
type Suggestion = { region: RegionLabel; name: string; mask: Mask; targets: BindingTarget[]; on: boolean };

/** the photo's light, to fold into the same undo step as the AI bindings */
type PhotoLight = { apply: (s: ReferenceState) => ReferenceState; note: string };

/** a target down to its part: the same item's body and top are bound separately */
const slotKey = (t: BindingTarget) => `${targetKey(t)}|${t.kind === 'furniture' ? JSON.stringify(t.slots) : ''}`;
const TOOLS = ['rect', 'polygon', 'brush', 'wand', 'grabcut', 'light'] as const satisfies readonly Tool[];
const LABELS = Object.keys(LABEL_TEXT) as RegionLabel[];
const EXPORT_SIZES = [
  { id: '1024×576', w: 1024, h: 576 },
  { id: '1344×768', w: 1344, h: 768 },
  { id: '1920×1080', w: 1920, h: 1080 },
];

export interface PhotoReferenceProps {
  engine: RenderEngine | null;
  report: EnhanceReport | null;
  samples: number;
  /** studio light values now (for 应用 / 恢复) */
  getLight: () => LightPatch;
  onClose: () => void;
  /** original vs reference-enhanced comparison in the studio view */
  onCompare: () => void;
  /** an AI result, shown beside the render (never applied to the scene) */
  onAiResult: (blob: Blob, label: string) => void;
  onError: (msg: string) => void;
  /** reads the 3D view into the studio again (刷新场景) */
  onReloadScene: () => void | Promise<void>;
}

const download = (blob: Blob, name: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

export default function PhotoReferenceStudio({ engine, report, samples, getLight, onClose, onCompare, onAiResult, onError, onReloadScene }: PhotoReferenceProps) {
  const lang = useLang(); // re-render on a language switch: `tr` below reads the current language
  const ref = useReference((s) => s.state);
  const canUndo = useReference((s) => s.past.length > 0);
  const canRedo = useReference((s) => s.future.length > 0);
  const { change, undo, redo, resetAll } = useReference.getState();
  const scene = useScene((s) => s.scene);
  const perfOpen = useRuntime((s) => s.perfOpen);
  const [view, setView] = useState<{ kind: 'photo'; id: string } | { kind: 'source' } | null>(null);
  /** a binding whose scene target is being picked anew in the 3D view, and the view to go back to */
  const [retarget, setRetarget] = useState<{ id: string; returnView: { kind: 'photo'; id: string } | { kind: 'source' } | null } | null>(null);
  /** a binding's scene item pointed out in the 3D view (box only) */
  const [located, setLocated] = useState<string | null>(null);
  const [pixels, setPixels] = useState<Pixels | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [tool, setTool] = useState<Tool>('rect');
  const [draft, setDraft] = useState<Mask | null>(null);
  const [draftSource, setDraftSource] = useState<Binding['source']>('rect');
  const [poly, setPoly] = useState<[number, number][]>([]);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [label, setLabel] = useState<RegionLabel>('sofa');
  const [target, setTarget] = useState<BindingTarget | null>(() => suggestTargets('sofa', useScene.getState().scene.furniture)[0] ?? null);
  const [brush, setBrush] = useState(14);
  const [tolerance, setTolerance] = useState(14);
  const [busy, setBusy] = useState<string | null>(null);
  const [masks, setMasks] = useState<Map<string, Mask>>(new Map());
  const [segModel, setSegModel] = useState(SEG_MODELS[0].id);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [hoverSeg, setHoverSeg] = useState<number | null>(null);
  const [showSegments, setShowSegments] = useState(true);
  /** the binding singled out on the photo by 查看 */
  const [focusId, setFocusId] = useState<string | null>(null);
  const [showBindings, setShowBindings] = useState(() => localStorage.getItem('ref-show-bindings') !== '0');
  const [suggest, setSuggest] = useState<Suggestion[]>([]);
  const [autoBind, setAutoBind] = useState(() => localStorage.getItem('ref-auto-bind') !== '0');
  const [autoNote, setAutoNote] = useState<string | null>(null);
  const [lightNote, setLightNote] = useState<string | null>(null);
  /** the AI run in progress (shown next to its button), and how the last one ended */
  const [aiRun, setAiRun] = useState<{ started: number; step: string; progress: number | null; device?: string } | null>(null);
  const [aiResult, setAiResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!aiRun) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [aiRun]);
  const [autoLight, setAutoLight] = useState(() => localStorage.getItem('ref-auto-light') !== '0');
  const [panelTab, setPanelTab] = useState<PanelTab>(() => (PANEL_TABS.find((id) => id === localStorage.getItem('ref-panel-tab')) ?? 'bind'));
  const choosePanelTab = (t: PanelTab) => {
    setPanelTab(t);
    if (t !== 'ai') setHoverSeg(null);
    localStorage.setItem('ref-panel-tab', t);
  };
  const [autoAdd, setAutoAdd] = useState(() => localStorage.getItem('ref-auto-add') !== '0');
  /** pieces added to the scene from this studio (by hand or after recognition), for 移除 & 位置调整 */
  const [added, setAddedState] = useState<AddedPiece[]>(() => addedThisSession);
  const setAdded = (fn: (l: AddedPiece[]) => AddedPiece[]) => setAddedState((l) => (addedThisSession = fn(l)));
  const recordAdded = (items: AddedPiece[]) => {
    if (!items.length) return;
    setAdded((l) => [...l, ...items]);
    useReference.getState().addFurnitureIds(items.map((x) => x.id));
  };
  const studioAddedIds = useMemo(
    () => new Set([...ref.addedFurnitureIds, ...added.map((a) => a.id)]),
    [ref.addedFurnitureIds, added],
  );
  const studioAddedFurniture = useMemo(
    () => scene.furniture.filter((f) => studioAddedIds.has(f.id)).sort((a, b) => itemName(a).localeCompare(itemName(b))),
    [scene.furniture, studioAddedIds],
  );
  const meshSizes = useRuntime((s) => s.meshSizes);
  const selectedSceneItem = target?.kind === 'furniture' ? scene.furniture.find((f) => f.id === target.id) ?? null : null;
  const selectedEditableItem = selectedSceneItem && studioAddedIds.has(selectedSceneItem.id) ? selectedSceneItem : null;
  const locatedItem = located ? scene.furniture.find((f) => f.id === located) ?? null : null;
  const liveItemRef = useRef<FurnitureItem | null>(null);
  liveItemRef.current = selectedEditableItem;
  const [gizmoHover, setGizmoHover] = useState<'rotate' | 'height' | 'body' | null>(null);
  const [collapsedBindings, setCollapsedBindings] = useState<Record<string, boolean>>({});
  const toggleBindingCollapsed = (id: string) => setCollapsedBindings((prev) => ({ ...prev, [id]: !prev[id] }));
  const [pillPos, setPillPos] = useState<{ left: number; top: number } | null>(null);
  const [rotateHud, setRotateHud] = useState<{ deg: number; left: number; top: number } | null>(null);
  const [library, setLibrary] = useState<LibraryMaterial[]>([]);
  const [source, setSource] = useState<{ url: string; meta: SourceRenderMeta; id: Pixels | null } | null>(null);
  const [placing, setPlacing] = useState<PendingPlace | null>(null);
  const [placeStatus, setPlaceStatus] = useState<string | null>(null);
  /** arrow-key nudge in the 3D view */
  const nudgeStep = 0.05;
  const [exportSize, setExportSize] = useState(EXPORT_SIZES[0].id);
  const [comfy, setComfy] = useState<ComfyOptions>(() => defaultComfyOptions([]));
  const [server, setServer] = useState('http://127.0.0.1:8188');
  const [comfyStatus, setComfyStatus] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live3dRef = useRef<HTMLCanvasElement>(null);
  const lastPhotoIdRef = useRef<string | null>(null);
  const liveNavRef = useRef<
    | { mode: 'orbit' | 'pan'; startX: number; startY: number; lastX: number; lastY: number; moved: boolean }
    | { mode: 'rotate'; itemId: string; cx: number; cz: number; elev: number; a0: number; r0: number }
    | { mode: 'height'; itemId: string; normal: [number, number, number]; anchor: [number, number, number]; y0: number; e0: number; maxElev: number }
    | { mode: 'move'; itemId: string; elev: number; dx: number; dz: number; startX: number; startY: number; moved: boolean }
    | null
  >(null);
  const paintRafRef = useRef(0);
  const wheelSettleRef = useRef(0);
  const resizeReloadRef = useRef(0);
  useEffect(() => () => window.clearTimeout(resizeReloadRef.current), []);
  const brushing = useRef<{ x: number; y: number; erase: boolean } | null>(null);

  const photo = view?.kind === 'photo' ? ref.photos.find((p) => p.id === view.id) ?? null : null;
  /**
   * The scene items in the room the photo shows: recognised regions bind to
   * these, and only these count as "the scene has one" (a chair in another
   * room does not stand for the bar stool in the photo).
   */
  const roomItemsFor = (segs: Segment[]) => {
    const st = useScene.getState().scene;
    const pinned = useReference.getState().state.bindings.filter((b) => b.photoId === photo?.id && handMade(b)).map((b) => b.target);
    const room = roomOfPhoto(st, segs, pinned);
    return { room, items: itemsInRoom(st, room) };
  };
  /** the scene's pieces by room, as the 已添加 list groups them */
  const roomGroups = useMemo(
    () => furnitureByRoom(scene),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scene.walls, scene.rooms, scene.furniture, lang],
  );
  /** what a binding can be pointed at: pieces that fit its region type in the photo's room, the floor and walls, then every piece by room */
  const targetOptions = (b: Binding): { key: string; label: string; options: { t: BindingTarget; label: string }[] }[] => {
    const suggest = new Set(suggestTargets(b.label, roomItems).map(targetKey));
    const opt = (f: FurnitureItem) => ({ t: { kind: 'furniture', id: f.id, slots: 'main' } as BindingTarget, label: `${itemName(f)} · ${f.type}` });
    return [
      { key: 'suggest', label: tr('ref.targetGroup.suggest'), options: scene.furniture.filter((f) => suggest.has(`f:${f.id}`)).map(opt) },
      { key: 'surface', label: tr('ref.targetGroup.surface'), options: [{ t: { kind: 'floor' } as BindingTarget, label: tr('ref.floor') }, { t: { kind: 'walls' } as BindingTarget, label: tr('ref.allWalls') }] },
      ...roomGroups.map((g) => ({ key: g.id, label: g.label, options: g.items.filter((f) => !suggest.has(`f:${f.id}`)).map(opt) })),
    ].filter((g) => g.options.length);
  };
  const roomItems = useMemo(
    () => itemsInRoom(scene, roomOfPhoto(scene, segments, ref.bindings.filter((b) => b.photoId === photo?.id && handMade(b)).map((b) => b.target))),
    [scene, segments, ref.bindings, photo?.id],
  );
  const byId = useMemo(() => new Map(library.map((m) => [m.id, m])), [library]);
  const groups = useMemo(() => {
    const g = new Map<MaterialClass, LibraryMaterial[]>();
    for (const m of library) {
      if (!g.has(m.class)) g.set(m.class, []);
      g.get(m.class)!.push(m);
    }
    return g;
  }, [library]);

  useEffect(() => {
    loadLibrary().then((l) => setLibrary(l.materials), (e) => onError(String((e as Error).message)));
    kv.get<string>('comfy-server').then((s) => s && setServer(s));
    loadSource(scene.id).then(async (s) => {
      if (!s) return;
      setSource({ url: URL.createObjectURL(s.png), meta: s.meta, id: s.id ? await blobPixels(s.id) : null });
    });
    // warm the library statistics while the user selects a region
    void libraryStats().catch(() => undefined);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // first photo shown by default
  useEffect(() => {
    if (!view && ref.photos.length) setView({ kind: 'photo', id: ref.photos[0].id });
    if (view?.kind === 'photo' && !ref.photos.some((p) => p.id === view.id)) setView(ref.photos[0] ? { kind: 'photo', id: ref.photos[0].id } : null);
  }, [ref.photos, view]);

  // load the shown image (preserve photo selection draft when hopping to 3D and back to the same photo)
  useEffect(() => {
    let alive = true;
    if (view?.kind === 'photo' && photo) {
      if (lastPhotoIdRef.current !== photo.id) {
        lastPhotoIdRef.current = photo.id;
        setDraft(null);
        setPoly([]);
        setSegments([]);
        setHoverSeg(null);
        setSuggest([]);
        setAiResult(null);
        setAutoNote(null);
      }
    }
    (async () => {
      if (view?.kind === 'photo' && photo) {
        const px = await photoPixels(photo);
        if (!alive) return;
        setPixels(px);
        setBitmap(await createImageBitmap(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height)));
        const seg = await loadSegmentation(photo.id, segModel);
        if (alive && seg) setSegments(sortSegments(markBarStools(segmentsFromMap(seg.labelMap, seg.segments), seg.width)));
      } else if (view?.kind === 'source' && !engine && source) {
        const blob = await (await fetch(source.url)).blob();
        const px = await blobPixels(blob);
        if (!alive) return;
        setPixels(px);
        setBitmap(await createImageBitmap(blob));
        setTool('pick');
      } else if (view?.kind !== 'source') {
        setPixels(null);
        setBitmap(null);
      }
    })().catch((e) => onError(String((e as Error).message ?? e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.kind, view?.kind === 'photo' ? view.id : '', source?.url, segModel, engine]);

  const gizmoDimsOf = (item: FurnitureItem) => {
    if (item.scaleModel) return { ...item.dims };
    const m = useRuntime.getState().meshSizes[item.id];
    return {
      width: Math.max(item.dims.width, m?.width ?? 0),
      depth: Math.max(item.dims.depth, m?.depth ?? 0),
      height: Math.max(item.dims.height, m?.height ?? 0),
    };
  };

  const updatePillPos = (item: FurnitureItem | null = liveItemRef.current) => {
    const canvas = live3dRef.current;
    if (!engine || !canvas || !item || placing) {
      setPillPos(null);
      return;
    }
    const { height } = gizmoDimsOf(item);
    const proj = engine.projectWorld(item.position.x, item.elevation + height + 0.3, item.position.y);
    if (!proj.visible || proj.u < -0.1 || proj.u > 1.1 || proj.v < -0.1 || proj.v > 1.1) {
      setPillPos(null);
      return;
    }
    const left = canvas.offsetLeft + proj.u * canvas.clientWidth;
    const top = Math.max(26, canvas.offsetTop + proj.v * canvas.clientHeight);
    setPillPos({ left, top });
  };

  const scheduleLivePaint = () => {
    if (paintRafRef.current) return;
    paintRafRef.current = requestAnimationFrame(() => {
      paintRafRef.current = 0;
      if (engine && live3dRef.current) {
        engine.paintPreview(live3dRef.current);
        updatePillPos();
      }
    });
  };

  // Live interactive 3D viewport when viewing Current Scene (orbit / zoom / pan)
  useEffect(() => {
    if (view?.kind !== 'source' || !engine) return;
    const canvas = live3dRef.current;
    if (!canvas) return;
    engine.paintPreview(canvas);
    updatePillPos();
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      engine.zoomBy(Math.exp(e.deltaY * 0.0012));
      scheduleLivePaint();
      window.clearTimeout(wheelSettleRef.current);
      wheelSettleRef.current = window.setTimeout(() => {
        engine.settleCamera();
        scheduleLivePaint();
      }, 160);
    };
    const onResize = () => updatePillPos();
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(paintRafRef.current);
      paintRafRef.current = 0;
      window.clearTimeout(wheelSettleRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.kind, engine]);

  // Keep preview-only 3D selection gizmo & floating action pill synced to the selected editable item
  useEffect(() => {
    if (!engine) return;
    const nav = liveNavRef.current;
    const activeHandle: 'rotate' | 'height' | null =
      nav?.mode === 'rotate'
        ? 'rotate'
        : nav?.mode === 'height'
          ? 'height'
          : gizmoHover === 'rotate' || gizmoHover === 'height'
            ? gizmoHover
            : null;
    if (view?.kind === 'source' && !placing && selectedEditableItem) {
      engine.setSelectionGizmo({
        id: selectedEditableItem.id,
        position: selectedEditableItem.position,
        rotation: selectedEditableItem.rotation,
        elevation: selectedEditableItem.elevation,
        dims: gizmoDimsOf(selectedEditableItem),
        active: activeHandle,
      });
      scheduleLivePaint();
    } else if (view?.kind === 'source' && !placing && (locatedItem ?? selectedSceneItem)) {
      // a piece of the original scene: only pointed out, it cannot be moved here
      const f = (locatedItem ?? selectedSceneItem)!;
      engine.setSelectionGizmo({ id: f.id, position: f.position, rotation: f.rotation, elevation: f.elevation, dims: gizmoDimsOf(f), handles: false });
      setPillPos(null);
      scheduleLivePaint();
    } else {
      engine.setSelectionGizmo(null);
      setPillPos(null);
      setRotateHud(null);
      if (view?.kind === 'source') scheduleLivePaint();
    }
    return () => {
      engine.setSelectionGizmo(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.kind, engine, placing, selectedEditableItem, selectedSceneItem, locatedItem, gizmoHover, meshSizes]);

  useEffect(() => {
    if (view?.kind === 'photo' && tool === 'pick') setTool('rect');
  }, [view?.kind, tool]);

  // masks of this photo's bindings
  useEffect(() => {
    if (!photo) return;
    const size = analysisSize(photo);
    let alive = true;
    (async () => {
      const next = new Map(masks);
      let added = false;
      for (const b of ref.bindings) {
        if (b.photoId !== photo.id || next.has(b.maskKey)) continue;
        const m = await loadMask(b.maskKey, size.width, size.height);
        if (m) {
          next.set(b.maskKey, m);
          added = true;
        }
      }
      if (alive && added) setMasks(next);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo?.id, ref.bindings]);

  /** a region type suggests a target; a target sets the region type it stands for (bar counter → 台面) */
  const chooseLabel = (l: RegionLabel) => {
    setLabel(l);
    setTarget(suggestTargets(l, roomItems)[0] ?? suggestTargets(l, scene.furniture)[0] ?? null);
  };
  const viewBinding = (b: Binding) => {
    if (focusId === b.id) return setFocusId(null);
    if (ref.photos.some((p) => p.id === b.photoId)) setView({ kind: 'photo', id: b.photoId });
    setFocusId(b.id);
    canvasRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const chooseTarget = (t: BindingTarget | null) => {
    setTarget(t);
    if (t) setLabel(labelOfTarget(t, scene.furniture));
  };

  // ------------------------------------------------------------------ drawing
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !bitmap || !pixels) return;
    c.width = pixels.width;
    c.height = pixels.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0, pixels.width, pixels.height);
    const focus = view?.kind === 'photo' && photo ? ref.bindings.find((b) => b.id === focusId && b.photoId === photo.id) : undefined;
    const focusMask = focus && masks.get(focus.maskKey);
    const hover = hoverSeg !== null && view?.kind === 'photo' && photo ? segments[hoverSeg] : undefined;
    if (focus && focusMask) {
      dimOutside(ctx, focusMask, 0.62);
      paintMask(ctx, focusMask, LABEL_COLOR[focus.label], 0.22);
    } else if (hover) {
      const hm: Mask = { data: hover.mask, width: pixels.width, height: pixels.height };
      dimOutside(ctx, hm, 0.52);
      paintMask(ctx, hm, hover.region ? LABEL_COLOR[hover.region] : '#ffffff', 0.34, true);
    } else if (view?.kind === 'photo' && photo) {
      if (showSegments)
        for (const s of segments) paintMask(ctx, { data: s.mask, width: pixels.width, height: pixels.height }, s.region ? LABEL_COLOR[s.region] : '#888888', 0.28, false);
      for (const b of showBindings ? ref.bindings : []) {
        if (b.photoId !== photo.id) continue;
        const m = masks.get(b.maskKey);
        if (m) paintMask(ctx, m, LABEL_COLOR[b.label], b.enabled ? 0.38 : 0.12);
      }
      if (ref.light?.photoId === photo.id) {
        const [lx, ly] = ref.light.lightPoint;
        ctx.save();
        ctx.strokeStyle = '#ffe066';
        ctx.fillStyle = 'rgba(255,224,102,.35)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(lx * pixels.width, ly * pixels.height, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        for (let a = 0; a < 8; a++) {
          const t = (a * Math.PI) / 4;
          ctx.beginPath();
          ctx.moveTo(lx * pixels.width + Math.cos(t) * 20, ly * pixels.height + Math.sin(t) * 20);
          ctx.lineTo(lx * pixels.width + Math.cos(t) * 30, ly * pixels.height + Math.sin(t) * 30);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    if (draft) paintMask(ctx, draft, '#ffd400', 0.45);
    ctx.save();
    ctx.strokeStyle = '#ffd400';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    if (drag) ctx.strokeRect(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
    if (poly.length) {
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [x, y] of poly) ctx.fillRect(x - 3, y - 3, 6, 6);
    }
    ctx.restore();
  }, [bitmap, pixels, segments, hoverSeg, showSegments, showBindings, ref.bindings, ref.light, masks, draft, drag, poly, view, photo, focusId]);

  const at = (e: React.PointerEvent | React.MouseEvent): [number, number] => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
  };

  // ------------------------------------------------------------------ tools
  const onDown = async (e: React.PointerEvent) => {
    if (!pixels || busy) return;
    const [x, y] = at(e);
    if (view?.kind === 'source') {
      if (placing) return placeAtSource(x, y);
      return pickOnSource(x, y);
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    if (tool === 'rect' || tool === 'grabcut') setDrag({ x0: x, y0: y, x1: x, y1: y });
    else if (tool === 'brush') {
      const m = draft && draftSource === 'brush' ? draft : emptyMask(pixels.width, pixels.height);
      strokeLine(m, x, y, x, y, brush, e.altKey ? 0 : 255);
      brushing.current = { x, y, erase: e.altKey };
      setDraftSource('brush');
      setDraft({ ...m });
    } else if (tool === 'polygon') {
      if (poly.length >= 3 && Math.hypot(poly[0][0] - x, poly[0][1] - y) < 12) closePolygon();
      else setPoly([...poly, [x, y]]);
    } else if (tool === 'wand') {
      const m = magicWand(pixels, x, y, tolerance);
      if (e.shiftKey && draft) addMask(m, draft);
      setDraftSource('wand');
      setDraft(m);
    } else if (tool === 'light' && photo) {
      const base = ref.light?.photoId === photo.id ? ref.light : estimateLight(pixels, photo.id);
      change((s) => ({ ...s, light: withLightPoint(base, [x / pixels.width, y / pixels.height]) }));
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pixels) return;
    const [x, y] = at(e);
    if (drag) setDrag({ ...drag, x1: x, y1: y });
    else if (brushing.current && draft) {
      const b = brushing.current;
      strokeLine(draft, b.x, b.y, x, y, brush, b.erase ? 0 : 255);
      brushing.current = { ...b, x, y };
      setDraft({ ...draft });
    }
  };
  const onUp = async () => {
    brushing.current = null;
    if (!drag || !pixels) return;
    const d = drag;
    setDrag(null);
    if (Math.abs(d.x1 - d.x0) < 4 || Math.abs(d.y1 - d.y0) < 4) return;
    if (tool === 'rect') {
      const m = emptyMask(pixels.width, pixels.height);
      fillRect(m, d.x0, d.y0, d.x1, d.y1);
      setDraftSource('rect');
      setDraft(m);
    } else if (tool === 'grabcut') {
      setBusy(tr('ref.busy.grabcut'));
      try {
        const box: [number, number, number, number] = [Math.round(Math.min(d.x0, d.x1)), Math.round(Math.min(d.y0, d.y1)), Math.round(Math.max(d.x0, d.x1)), Math.round(Math.max(d.y0, d.y1))];
        const m = await grabCut(pixels, box, draft ?? undefined);
        if (!maskArea(m)) throw new Error(tr('ref.err.noForeground'));
        setDraftSource('grabcut');
        setDraft(m);
      } catch (e) {
        onError(tr('ref.err.grabcut', { msg: (e as Error).message }));
      } finally {
        setBusy(null);
      }
    }
  };
  const closePolygon = () => {
    if (!pixels || poly.length < 3) return;
    const m = emptyMask(pixels.width, pixels.height);
    fillPolygon(m, poly);
    setPoly([]);
    setDraftSource('polygon');
    setDraft(m);
  };

  const [picked, setPicked] = useState<string | null>(null);
  const applyPlacementClick = (camInfo: Parameters<typeof placeFromSourceClick>[1], clickPx: { x: number; y: number }, stayIn3d: boolean) => {
    if (!placing) return;
    const dims = placing.kind === 'add' ? placing.piece.dims : placing.dims;
    const defaultElevation = placing.kind === 'add' ? placing.piece.elevation : placing.defaultElevation;
    const st = useScene.getState();
    const res = placeFromSourceClick(st.scene, camInfo, clickPx, dims, { wallMount: placing.wallMount, defaultElevation });
    if (!res) {
      setPlaceStatus(tr('ref.placingMiss'));
      return;
    }
    if (placing.kind === 'add') {
      const id = st.addFurniture({ ...placing.piece, position: res.position, rotation: res.rotation, elevation: res.elevation });
      recordAdded([{ id, label: placing.displayName }]);
      chooseTarget({ kind: 'furniture', id, slots: 'main' });
      setPicked(placing.displayName);
    } else {
      if (!studioAddedIds.has(placing.id)) {
        setPlacing(null);
        return;
      }
      st.updateFurniture(placing.id, { position: res.position, rotation: res.rotation, elevation: res.elevation }, { ignoreLock: true });
      setPicked(placing.displayName);
    }
    const msg =
      res.surface === 'wall'
        ? tr('ref.placedWall', { name: placing.displayName, cm: String(Math.round(res.elevation * 100)) })
        : tr('ref.placedFloor', { name: placing.displayName });
    const ret = placing.returnView;
    const movedLive =
      placing.kind === 'move' && engine
        ? engine.moveFurniture(placing.id, res.position.x, res.elevation, res.position.y, res.rotation)
        : false;
    setPlacing(null);
    setPlaceStatus(msg);
    if (!stayIn3d && ret) setView(ret);
    if (movedLive) {
      scheduleLivePaint();
    } else {
      requestAnimationFrame(() =>
        requestAnimationFrame(async () => {
          await onReloadScene();
          if (engine && live3dRef.current) engine.paintPreview(live3dRef.current);
        }),
      );
    }
  };

  const syncItemTransform = (
    item: FurnitureItem,
    patch: { position?: { x: number; y: number }; elevation?: number; rotation?: number },
    recordHistory = true,
  ) => {
    if (!studioAddedIds.has(item.id)) return;
    const nextPos = patch.position ?? item.position;
    const nextElev = patch.elevation ?? item.elevation;
    const nextRot = patch.rotation ?? item.rotation;
    useScene.getState().updateFurniture(item.id, patch, { history: recordHistory, ignoreLock: true });
    if (engine) {
      const moved = engine.moveFurniture(item.id, nextPos.x, nextElev, nextPos.y, nextRot);
      if (moved) {
        scheduleLivePaint();
        return;
      }
    }
    void onReloadScene();
  };

  const nudgeSelected = (dir: NudgeDir) => {
    if (!selectedEditableItem) return;
    const next = nudgeFurniture(selectedEditableItem, dir, nudgeStep, {
      wallMount: isWallHanging(selectedEditableItem),
      wallHeight: scene.settings.wallHeight,
      cameraMatrix: engine?.liveCameraInfo.matrix,
    });
    syncItemTransform(selectedEditableItem, next, true);
  };

  const elevateSelected = (elevation: number) => {
    if (!selectedEditableItem) return;
    syncItemTransform(selectedEditableItem, { elevation }, true);
  };

  const rotateSelected = (deltaDeg: number) => {
    if (!selectedEditableItem) return;
    const nextRot = normaliseAngle(selectedEditableItem.rotation + (deltaDeg * Math.PI) / 180);
    syncItemTransform(selectedEditableItem, { rotation: nextRot }, true);
  };

  const resizeSelected = (nextDims: Dimensions) => {
    if (!selectedEditableItem) return;
    const id = selectedEditableItem.id;
    useScene.getState().updateFurniture(id, { dims: nextDims, scaleModel: true, fittedToModel: true }, { history: true, ignoreLock: true });
    if (engine) {
      const cur = useScene.getState().scene.furniture.find((x) => x.id === id);
      if (cur) {
        engine.setSelectionGizmo({ id: cur.id, position: cur.position, rotation: cur.rotation, elevation: cur.elevation, dims: { ...cur.dims }, active: null });
        scheduleLivePaint();
      }
    }
    window.clearTimeout(resizeReloadRef.current);
    resizeReloadRef.current = window.setTimeout(() => {
      resizeReloadRef.current = 0;
      requestAnimationFrame(() =>
        requestAnimationFrame(async () => {
          await onReloadScene();
          if (engine && live3dRef.current) {
            engine.paintPreview(live3dRef.current);
            updatePillPos();
          }
        }),
      );
    }, 60);
  };

  const duplicateSelected = () => {
    if (!selectedEditableItem) return;
    const { id: _id, ...rest } = selectedEditableItem;
    void _id;
    const st = useScene.getState();
    const copyPos = duplicatePosition(selectedEditableItem, st.scene, { respectLock: false });
    const newId = st.addFurniture({
      ...rest,
      dims: { ...rest.dims },
      materials: rest.materials ? { ...rest.materials } : undefined,
      position: copyPos,
    });
    const display = itemName(selectedEditableItem);
    recordAdded([{ id: newId, label: display }]);
    chooseTarget({ kind: 'furniture', id: newId, slots: 'main' });
    setPicked(display);
    window.clearTimeout(resizeReloadRef.current);
    requestAnimationFrame(() =>
      requestAnimationFrame(async () => {
        await onReloadScene();
        if (engine && live3dRef.current) {
          engine.paintPreview(live3dRef.current);
          updatePillPos();
        }
      }),
    );
  };

  const deleteSelected = () => {
    if (!selectedEditableItem) return;
    const id = selectedEditableItem.id;
    const st = useScene.getState();
    st.select({ kind: 'furniture', id });
    st.deleteSelection();
    setAdded((l) => l.filter((x) => x.id !== id));
    useReference.getState().removeFurnitureId(id);
    setTarget(null);
    setPicked(null);
    requestAnimationFrame(() =>
      requestAnimationFrame(async () => {
        await onReloadScene();
        if (engine && live3dRef.current) engine.paintPreview(live3dRef.current);
      }),
    );
  };

  const openAdjustIn3d = (id?: string) => {
    if (id && studioAddedIds.has(id)) {
      const f = useScene.getState().scene.furniture.find((x) => x.id === id);
      chooseTarget({ kind: 'furniture', id, slots: 'main' });
      if (f) setPicked(itemName(f));
    }
    setView({ kind: 'source' });
  };

  const placeAtSource = (x: number, y: number) => {
    if (!placing || !source || !pixels) return;
    const sx = (x / pixels.width) * source.meta.width;
    const sy = (y / pixels.height) * source.meta.height;
    applyPlacementClick(
      { ...source.meta.camera, width: source.meta.width, height: source.meta.height, cutaway: source.meta.cutaway },
      { x: sx, y: sy },
      false,
    );
  };

  const liveNdc = (canvas: HTMLCanvasElement, clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const v = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { rect, u, v, ndcX: u * 2 - 1, ndcY: -(v * 2 - 1) };
  };

  const onLive3dDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!engine || busy || (e.button !== 0 && e.button !== 1 && e.button !== 2)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { ndcX, ndcY } = liveNdc(e.currentTarget, e.clientX, e.clientY);

    if (e.button === 0 && !placing && !e.shiftKey && selectedEditableItem) {
      const gHit = engine.pickGizmoAt(ndcX, ndcY);
      if (gHit?.handle === 'rotate') {
        const p = engine.raycastPlane(ndcX, ndcY, [0, 1, 0], [0, selectedEditableItem.elevation, 0]);
        if (p) {
          useScene.getState().checkpoint();
          const a0 = Math.atan2(p.z - selectedEditableItem.position.y, p.x - selectedEditableItem.position.x);
          liveNavRef.current = {
            mode: 'rotate',
            itemId: selectedEditableItem.id,
            cx: selectedEditableItem.position.x,
            cz: selectedEditableItem.position.y,
            elev: selectedEditableItem.elevation,
            a0,
            r0: selectedEditableItem.rotation,
          };
          setGizmoHover('rotate');
          return;
        }
      }
      if (gHit?.handle === 'height') {
        const cam = engine.liveCameraInfo.matrix;
        const nx = cam[12] - gHit.point.x;
        const nz = cam[14] - gHit.point.z;
        const len = Math.hypot(nx, nz);
        const normal: [number, number, number] = len > 1e-4 ? [nx / len, 0, nz / len] : [0, 0, 1];
        const anchor: [number, number, number] = [gHit.point.x, gHit.point.y, gHit.point.z];
        const p = engine.raycastPlane(ndcX, ndcY, normal, anchor);
        if (p) {
          useScene.getState().checkpoint();
          const maxElev = Math.max(0, scene.settings.wallHeight - selectedEditableItem.dims.height);
          liveNavRef.current = {
            mode: 'height',
            itemId: selectedEditableItem.id,
            normal,
            anchor,
            y0: p.y,
            e0: selectedEditableItem.elevation,
            maxElev,
          };
          setGizmoHover('height');
          return;
        }
      }
      const bodyGrab = gHit?.handle === 'body';
      const hit = bodyGrab ? null : engine.pickAt(ndcX, ndcY);
      if (bodyGrab || (hit?.kind === 'furniture' && hit.id === selectedEditableItem.id)) {
        const dragY = gHit?.handle === 'body' ? gHit.point.y : selectedEditableItem.elevation;
        const p =
          engine.raycastPlane(ndcX, ndcY, [0, 1, 0], [0, dragY, 0]) ??
          engine.raycastPlane(ndcX, ndcY, [0, 1, 0], [0, selectedEditableItem.elevation, 0]);
        if (p) {
          liveNavRef.current = {
            mode: 'move',
            itemId: selectedEditableItem.id,
            elev: p.y,
            dx: selectedEditableItem.position.x - p.x,
            dz: selectedEditableItem.position.y - p.z,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
          };
          setGizmoHover('body');
          return;
        }
      }
    }

    const mode = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'orbit';
    liveNavRef.current = { mode, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
  };

  const onLive3dMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!engine) return;
    const nav = liveNavRef.current;
    const { rect, ndcX, ndcY } = liveNdc(e.currentTarget, e.clientX, e.clientY);

    if (!nav) {
      if (!placing && selectedEditableItem) {
        const gHit = engine.pickGizmoAt(ndcX, ndcY);
        if (gHit) {
          if (gizmoHover !== gHit.handle) setGizmoHover(gHit.handle);
        } else {
          const hit = engine.pickAt(ndcX, ndcY);
          const nextHover = hit?.kind === 'furniture' && hit.id === selectedEditableItem.id ? 'body' : null;
          if (gizmoHover !== nextHover) setGizmoHover(nextHover);
        }
      } else if (gizmoHover !== null) {
        setGizmoHover(null);
      }
      return;
    }

    if (nav.mode === 'rotate') {
      const p = engine.raycastPlane(ndcX, ndcY, [0, 1, 0], [0, nav.elev, 0]);
      if (!p) return;
      const a = Math.atan2(p.z - nav.cz, p.x - nav.cx);
      let r = nav.r0 + (a - nav.a0);
      if (!e.shiftKey) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
      const normR = normaliseAngle(r);
      const cur = useScene.getState().scene.furniture.find((x) => x.id === nav.itemId);
      if (!cur) return;
      useScene.getState().updateFurniture(nav.itemId, { rotation: normR }, { history: false, ignoreLock: true });
      engine.moveFurniture(nav.itemId, cur.position.x, cur.elevation, cur.position.y, normR);
      const dims = gizmoDimsOf(cur);
      engine.setSelectionGizmo({ id: cur.id, position: cur.position, rotation: normR, elevation: cur.elevation, dims, active: 'rotate' });
      const radius = Math.hypot(dims.width, dims.depth) / 2 + 0.18;
      const bx = cur.position.x - Math.sin(normR) * radius;
      const bz = cur.position.y + Math.cos(normR) * radius;
      const proj = engine.projectWorld(bx, cur.elevation + 0.28, bz);
      const canvas = live3dRef.current;
      const deg = Math.round((normR * 180) / Math.PI) % 360;
      if (canvas && proj.visible) {
        setRotateHud({ deg, left: canvas.offsetLeft + proj.u * canvas.clientWidth, top: canvas.offsetTop + proj.v * canvas.clientHeight });
      }
      scheduleLivePaint();
      return;
    }

    if (nav.mode === 'height') {
      const p = engine.raycastPlane(ndcX, ndcY, nav.normal, nav.anchor);
      if (!p) return;
      let el = nav.e0 + (p.y - nav.y0);
      if (!e.shiftKey) el = Math.round(el / 0.01) * 0.01;
      el = Math.min(Math.max(0, el), Math.max(nav.maxElev, nav.e0));
      const rounded = Number(el.toFixed(3));
      const cur = useScene.getState().scene.furniture.find((x) => x.id === nav.itemId);
      if (!cur || rounded === cur.elevation) return;
      useScene.getState().updateFurniture(nav.itemId, { elevation: rounded }, { history: false });
      engine.moveFurniture(nav.itemId, cur.position.x, rounded, cur.position.y, cur.rotation);
      engine.setSelectionGizmo({ id: cur.id, position: cur.position, rotation: cur.rotation, elevation: rounded, dims: gizmoDimsOf(cur), active: 'height' });
      scheduleLivePaint();
      return;
    }

    if (nav.mode === 'move') {
      if (!nav.moved && Math.hypot(e.clientX - nav.startX, e.clientY - nav.startY) >= 4) {
        nav.moved = true;
        useScene.getState().checkpoint();
      }
      if (!nav.moved) return;
      const p = engine.raycastPlane(ndcX, ndcY, [0, 1, 0], [0, nav.elev, 0]);
      if (!p) return;
      const st = useScene.getState();
      const prev = st.scene.furniture.find((x) => x.id === nav.itemId);
      if (!prev) return;
      const snapped = snapFurniture({ ...prev, position: { x: p.x + nav.dx, y: p.z + nav.dz } }, st.scene);
      const fitted = fitInsideWalls(snapped, st.scene, prev.position) ?? snapped;
      st.updateFurniture(nav.itemId, { position: fitted.position, rotation: fitted.rotation }, { history: false, ignoreLock: true });
      const cur = useScene.getState().scene.furniture.find((x) => x.id === nav.itemId);
      if (!cur) return;
      engine.moveFurniture(nav.itemId, cur.position.x, cur.elevation, cur.position.y, cur.rotation);
      engine.setSelectionGizmo({ id: cur.id, position: cur.position, rotation: cur.rotation, elevation: cur.elevation, dims: gizmoDimsOf(cur), active: null });
      scheduleLivePaint();
      return;
    }

    const dx = e.clientX - nav.lastX;
    const dy = e.clientY - nav.lastY;
    if (!nav.moved && Math.hypot(e.clientX - nav.startX, e.clientY - nav.startY) >= 5) {
      nav.moved = true;
    }
    if (!nav.moved) return;
    nav.lastX = e.clientX;
    nav.lastY = e.clientY;
    if (nav.mode === 'orbit') {
      const h = Math.max(200, rect.height);
      engine.orbitBy((dx / h) * Math.PI * 1.4, (dy / h) * Math.PI * 1.1);
    } else {
      engine.panBy(dx, dy, rect.height);
    }
    scheduleLivePaint();
  };

  const onLive3dUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const nav = liveNavRef.current;
    liveNavRef.current = null;
    if (!nav || !engine) return;
    if (nav.mode === 'rotate' || nav.mode === 'height') {
      setRotateHud(null);
      setGizmoHover(null);
      scheduleLivePaint();
      return;
    }
    if (nav.mode === 'move') {
      if (nav.moved) scheduleLivePaint();
      return;
    }
    if (nav.moved) {
      engine.settleCamera();
      scheduleLivePaint();
      return;
    }
    if (e.button !== 0) return;
    const { u, v, ndcX, ndcY } = liveNdc(e.currentTarget, e.clientX, e.clientY);
    if (placing) {
      const cam = engine.liveCameraInfo;
      applyPlacementClick(cam, { x: u * cam.width, y: v * cam.height }, true);
      return;
    }
    const hit = engine.pickAt(ndcX, ndcY);
    setLocated(null);
    if (!hit) return;
    const t: BindingTarget = hit.kind === 'floor' ? { kind: 'floor' } : hit.kind === 'wall' ? { kind: 'walls' } : { kind: 'furniture', id: hit.id.replace(/#mattress$/, ''), slots: 'main' };
    if (retarget) return finishRetarget(t, hit.name);
    chooseTarget(t);
    setPicked(hit.name);
  };

  // ------------------------------------------------------------------ a binding's scene target
  /** points one binding at another part of the scene: same photo region, same material; one undo step */
  const retargetBinding = (b: Binding, t: BindingTarget) => {
    const next: BindingTarget = t.kind === 'furniture' ? { kind: 'furniture', id: t.id, slots: b.label === 'countertop' ? 'top' : 'main' } : t;
    if (targetKey(next) === targetKey(b.target)) return;
    // made by hand now: a new recognition run keeps it
    updateBinding(b.id, { target: next, targetManual: true });
  };
  /** shows the binding's scene item in the live 3D view, framed in its room */
  const locateTarget = (b: Binding) => {
    setRetarget(null);
    setPlacing(null);
    setView({ kind: 'source' });
    if (b.target.kind !== 'furniture') return setLocated(null);
    const f = useScene.getState().scene.furniture.find((x) => x.id === (b.target as { id: string }).id);
    setLocated(f?.id ?? null);
    if (f) setPicked(itemName(f));
    if (!engine || !f) return;
    const st = useScene.getState().scene;
    const map = sceneRooms(st);
    const ri = map ? roomIndexAt(map, f.position) : -1;
    const v = map && ri >= 0 ? roomView(map, ri, st.settings.wallHeight) : isoView(st.walls, st.settings.wallHeight);
    if (v) engine.setView(v);
    engine.settleCamera();
    scheduleLivePaint();
  };
  /** the next click in the 3D view (or Source Render) picks the binding's new target */
  const startRetarget = (b: Binding) => {
    setPlacing(null);
    setLocated(null);
    setRetarget({ id: b.id, returnView: view });
    setView({ kind: 'source' });
  };
  const finishRetarget = (t: BindingTarget, name: string) => {
    const b = retarget ? ref.bindings.find((x) => x.id === retarget.id) : null;
    const back = retarget?.returnView ?? null;
    setRetarget(null);
    if (!b) return;
    retargetBinding(b, t);
    setPicked(null);
    setPlaceStatus(tr('ref.retargeted', { region: b.name || LABEL_TEXT[b.label], name }));
    if (back) setView(back);
  };

  const applyLiveViewPreset = (kind: 'iso' | 'room') => {
    if (!engine) return;
    const st = useScene.getState().scene;
    if (kind === 'iso') {
      engine.setView(isoView(st.walls, st.settings.wallHeight));
    } else {
      const map = sceneRooms(st);
      const ri = photoRoom(st, ref.bindings.map((b) => b.target));
      if (map && ri !== null) {
        const v = roomView(map, ri, st.settings.wallHeight);
        if (v) engine.setView(v);
      }
    }
    engine.settleCamera();
    scheduleLivePaint();
  };

  const beginPlaceOnSource = async (req: PendingPlaceInput) => {
    if (req.kind === 'move' && !studioAddedIds.has(req.id)) return;
    const returnView = view;
    if (engine) {
      setView({ kind: 'source' });
      setPlaceStatus(null);
      setPlacing({ ...req, returnView });
      return;
    }
    if (!source) {
      const ok = await takeSource();
      if (!ok) return;
    } else {
      setView({ kind: 'source' });
    }
    setPlaceStatus(null);
    setPlacing({ ...req, returnView });
  };

  const pickOnSource = (x: number, y: number) => {
    if (!source?.id || !pixels) return onError(tr('ref.err.noObjectId'));
    const id = source.id;
    const sx = Math.min(id.width - 1, Math.floor((x / pixels.width) * id.width));
    const sy = Math.min(id.height - 1, Math.floor((y / pixels.height) * id.height));
    const i = 4 * (sy * id.width + sx);
    const c = [id.data[i], id.data[i + 1], id.data[i + 2]];
    const hit = source.meta.legend.find((l) => Math.abs(l.color[0] - c[0]) <= 2 && Math.abs(l.color[1] - c[1]) <= 2 && Math.abs(l.color[2] - c[2]) <= 2);
    if (!hit) return;
    if (retarget) {
      return finishRetarget(hit.kind === 'floor' ? { kind: 'floor' } : hit.kind === 'wall' ? { kind: 'walls' } : { kind: 'furniture', id: hit.id.replace(/#mattress$/, ''), slots: 'main' }, hit.name);
    }
    if (hit.kind === 'floor') {
      chooseTarget({ kind: 'floor' });
    } else if (hit.kind === 'wall') {
      chooseTarget({ kind: 'walls' });
    } else if (hit.kind === 'furniture') {
      const fid = hit.id.replace(/#mattress$/, '');
      chooseTarget({ kind: 'furniture', id: fid, slots: 'main' });
    }
    setPicked(hit.name);
    // back to the last photo to select the matching region
    const last = ref.photos[0];
    if (last) setView({ kind: 'photo', id: last.id });
  };

  // ------------------------------------------------------------------ photos & source
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(tr('ref.busy.savePhoto'));
    try {
      const added: ReferencePhoto[] = [];
      for (const f of Array.from(files)) if (f.type.startsWith('image/')) added.push(await addPhoto(f));
      change((s) => ({ ...s, photos: [...s.photos, ...added] }));
      if (added[0]) setView({ kind: 'photo', id: added[0].id });
    } catch (e) {
      onError(tr('ref.err.photoRead', { msg: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const removePhoto = (id: string) => change((s) => ({ ...s, photos: s.photos.filter((p) => p.id !== id), bindings: s.bindings.filter((b) => b.photoId !== id), light: s.light?.photoId === id ? null : s.light }));

  const takeSource = async (): Promise<boolean> => {
    if (!engine) return false;
    setBusy(tr('ref.busy.source'));
    try {
      await engine.waitForImage(60_000);
      const png = await engine.capture();
      const bmp = await createImageBitmap(png);
      const w = bmp.width;
      const h = bmp.height;
      bmp.close();
      const passes = await engine.renderPasses(w, h, ['id']);
      const idPng = new Blob([(await floatToPng(passes.id, w, h, passes.bottomUp, (r, g, b, a) => (a > 0 ? [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b), 1] : [0, 0, 0, 1]))) as BlobPart], { type: 'image/png' });
      const meta: SourceRenderMeta = {
        width: w,
        height: h,
        camera: { matrix: engine.camera.matrixWorld.toArray(), fov: engine.camera.fov, azimuth: engine.cameraAzimuth },
        cutaway: engine.cutawayState,
        takenAt: Date.now(),
        legend: passes.legend,
      };
      await saveSource(scene.id, png, idPng, meta);
      if (source) URL.revokeObjectURL(source.url);
      setSource({ url: URL.createObjectURL(png), meta, id: await blobPixels(idPng) });
      setView({ kind: 'source' });
      return true;
    } catch (e) {
      onError(tr('ref.err.source', { msg: (e as Error).message }));
      return false;
    } finally {
      setBusy(null);
    }
  };

  // ------------------------------------------------------------------ binding
  const contextOf = (px: Pixels) => ({ illuminant: estimateIlluminant(px), key: photoKey(px) });

  const makeBinding = async (p: ReferencePhoto, px: Pixels, mask: Mask, lbl: RegionLabel, tgt: BindingTarget, src: Binding['source'], maskKey?: string): Promise<Binding | null> => {
    const features = extractFeatures(px, mask.data, contextOf(px));
    if (!features) return null;
    const guess = guessMaterial(features, lbl);
    const stats = await libraryStats().catch(() => new Map());
    const candidates = matchLibrary(features, guess, library, stats);
    const fallback = library.find((m) => m.class === guess.cls)?.id ?? library[0]?.id ?? 'painted_matte';
    const box = maskBox(mask.data, mask.width, mask.height)!;
    const k = 1 / analysisSize(p).scale;
    return {
      id: crypto.randomUUID().slice(0, 10),
      photoId: p.id,
      label: lbl,
      box: box.map((v) => Math.round(v * k)) as Binding['box'],
      maskKey: maskKey ?? (await saveMask(mask)),
      source: src,
      target: tgt,
      features,
      guess,
      candidates,
      materialId: candidates[0]?.id ?? fallback,
      enabled: true,
      transferColor: true,
    };
  };

  const bindDraft = async () => {
    if (!draft || !photo || !pixels || !target) return;
    setBusy(tr('ref.busy.features'));
    try {
      const b = await makeBinding(photo, pixels, draft, label, target, draftSource);
      if (!b) throw new Error(tr('ref.err.regionTooSmall'));
      setMasks((m) => new Map(m).set(b.maskKey, draft));
      change((s) => ({ ...s, bindings: [...s.bindings, b] }));
      setDraft(null);
      setPicked(null);
    } catch (e) {
      onError(tr('ref.err.bind', { msg: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const updateBinding = (id: string, patch: Partial<Binding>, merge?: string) => change((s) => ({ ...s, bindings: s.bindings.map((b) => (b.id === id ? { ...b, ...patch } : b)) }), merge ? { merge } : undefined);

  const aiMaterial = async (b: Binding) => {
    const p = ref.photos.find((x) => x.id === b.photoId);
    if (!p) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(tr('ref.busy.aiMaterial'));
    try {
      const px = await photoPixels(p);
      const size = analysisSize(p);
      const m = masks.get(b.maskKey) ?? (await loadMask(b.maskKey, size.width, size.height));
      if (!m) throw new Error(tr('ref.err.maskLost'));
      const box = maskBox(m.data, m.width, m.height)!;
      const ai = await recogniseMaterial(px, m.data, box, (pr) => setBusy(progressText(tr('ref.what.aiMaterial'), pr)), ctrl.signal);
      if (ctrl.signal.aborted) return;
      const guess = guessMaterial(b.features, b.label, ai);
      const candidates = matchLibrary(b.features, guess, library, await libraryStats());
      updateBinding(b.id, { guess, candidates, ...(b.manual ? {} : { materialId: candidates[0]?.id ?? b.materialId }) });
    } catch (e) {
      if (!isAbortError(e)) onError(tr('ref.err.aiMaterial', { msg: (e as Error).message }));
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setBusy(null);
    }
  };

  // ------------------------------------------------------------------ AI segmentation (phase 2)
  const runSegmentation = async () => {
    if (!photo || !pixels) return;
    const model = SEG_MODELS.find((m) => m.id === segModel)!;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const started = performance.now();
    const step = (text: string, p?: Progress) => {
      setBusy(text);
      setAiRun((prev) => ({
        started,
        step: text,
        progress: p?.progress != null ? Math.max(0, Math.min(100, Math.round(p.progress))) : p?.status === 'running' ? null : prev?.progress ?? null,
        device: p?.device ?? prev?.device,
      }));
    };
    step(tr('ref.step.recognising', { model: model.label }));
    setAiResult(null);
    setHoverSeg(null);
    try {
      const res = await segmentPhoto(pixels, model, (p) => step(progressText(tr('ref.what.ai'), p), p), ctrl.signal);
      if (ctrl.signal.aborted) return;
      const usable = res.segments.filter((x) => x.region);
      const kinds = [...new Set(usable.map((x) => LABEL_TEXT[x.region!]))];
      const how = `${res.device === 'webgpu' ? 'WebGPU' : 'WASM'} · ${tr('ref.seconds', { n: Math.round((performance.now() - started) / 1000) })}`;
      setAiResult(
        usable.length
          ? { ok: true, text: tr('ref.ai.found', { n: usable.length, kinds: joinList(kinds), how }) + (kinds.includes(LABEL_TEXT.sofa) ? '' : tr('ref.ai.noSofa')) }
          : { ok: false, text: tr('ref.ai.none', { how }) },
      );
      const segs = sortSegments(markBarStools(res.segments, pixels.width));
      // Only invoke CLIP chair classification when bar-stool vs chair actually affects binding or auto-add
      const sceneHasBarStool = useScene.getState().scene.furniture.some((f) => {
        const { text, kind } = itemText(f);
        return BAR_STOOL.test(`${text} ${kind}`);
      });
      if (autoAdd || sceneHasBarStool) {
        let checked = 0;
        for (let i = 0; i < segs.length && checked < 4; i++) {
          if (ctrl.signal.aborted) break;
          const s = segs[i];
          if (s.region !== 'chair' || s.label === BAR_STOOL_CLASS || s.area < pixels.width * pixels.height * 0.004) continue;
          checked++;
          try {
            if (await looksLikeBarStool(pixels, s.mask, (p) => step(progressText(tr('ref.what.chairType'), p), p), ctrl.signal)) {
              segs[i] = { ...s, label: BAR_STOOL_CLASS };
            }
          } catch (err) {
            if (isAbortError(err)) throw err;
            // without CLIP the chair stays a chair
          }
        }
      }
      if (ctrl.signal.aborted) return;
      setSegments(segs);
      setShowSegments(true);
      // cached as a label map: the biggest segments win where they overlap
      const map = new Uint8Array(pixels.width * pixels.height);
      segs.slice(0, 254).forEach((s, i) => {
        for (let j = 0; j < map.length; j++) if (s.mask[j] && !map[j]) map[j] = i + 1;
      });
      // with the bar stools named, so reopening the photo needs no second look
      await saveSegmentation(photo.id, model.id, map, pixels.width, pixels.height, segs.slice(0, 254).map((s, i) => ({ label: s.label, region: s.region, score: s.score, index: i + 1, area: s.area })));
      setAutoNote(null);
      const addNote = autoAdd ? await addMissing(segs) : null;
      // after adding, so the new pieces are bound to the photo too
      const list = buildSuggestions(segs);
      const light = autoLight ? await photoLight() : null;
      if (autoBind) await bindSuggestions(list.map((x) => ({ ...x, on: true })), true, light, addNote);
      else {
        if (light) change(light.apply);
        setAutoNote([addNote, light?.note].filter(Boolean).join('；') || null);
      }
    } catch (e) {
      if (isAbortError(e)) {
        setAiResult({ ok: false, text: tr('ref.ai.cancelled') });
      } else {
        const msg = tr('ref.err.ai', { msg: (e as Error).message });
        setAiResult({ ok: false, text: msg });
        onError(msg);
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setBusy(null);
      setAiRun(null);
    }
  };

  const boundSlots = useMemo(
    () => new Set(ref.bindings.filter((b) => b.photoId === photo?.id).map((b) => slotKey(b.target))),
    [ref.bindings, photo?.id],
  );
  const segDisplayName = (s: Segment) => {
    if (!s.region) return '—';
    if (s.region === 'chair' && s.label === BAR_STOOL_CLASS) return tr('ref.kind.barStool');
    if (s.region === 'furniture') return furnitureKind(s.label)?.name ?? LABEL_TEXT[s.region];
    return LABEL_TEXT[s.region];
  };
  const isSegBound = (s: Segment) => {
    if (!s.region) return false;
    const ts = suggestTargets(s.region, roomItems, s.label);
    return ts.length > 0 && ts.some((t) => boundSlots.has(slotKey(t)));
  };
  const selectSegment = (s: Segment, goBind: boolean) => {
    if (!pixels) return;
    setDraft({ data: s.mask.map((v) => (v ? 255 : 0)), width: pixels.width, height: pixels.height });
    setDraftSource('ai');
    setHoverSeg(null);
    if (s.region) {
      setLabel(s.region);
      setTarget(suggestTargets(s.region, roomItems, s.label)[0] ?? null);
    }
    if (goBind) choosePanelTab('bind');
  };

  /**
   * 识别后自动添加: one IKEA piece per kind the photo shows and the scene
   * lacks (as many bar stools / chairs as the photo has, up to 4), placed at
   * the counter / table or in a free spot of the photo's room, in one editor
   * undo step. The studio reloads the room once their models are in.
   */
  const addMissing = async (segs: Segment[]): Promise<string | null> => {
    if (!pixels || !photo) return null;
    const st = useScene.getState().scene;
    const { room, items: inRoom } = roomItemsFor(segs);
    const groups = missingGroups(segs, pixels, inRoom);
    if (!groups.length) return null;
    setBusy(tr('ref.busy.pickMissing'));
    const items = await catalogItems();
    const local = (await loadLocalIndex())?.models ?? null;
    const requests: PlaceRequest[] = [];
    const names: string[] = [];
    for (const g of groups) {
      const it = catalogMatches(items, g.kind, g.colour, local, 1)[0];
      if (!it) continue;
      const seat = g.kind.key === 'barStool' || g.kind.key === 'chair';
      const { position: _p, rotation: _r, ...piece } = furnitureFromCatalog(it, { x: 0, y: 0 });
      void _p;
      void _r;
      // the catalogue often has no height for a rug, and guesses half a metre
      if (g.kind.key === 'rug') piece.dims = { ...piece.dims, height: Math.min(piece.dims.height, 0.01) };
      requests.push({ kind: g.kind.key === 'barStool' ? 'barStool' : g.kind.key === 'chair' ? 'chair' : g.kind.key === 'rug' ? 'rug' : ['shelf', 'cabinet', 'sofa', 'bed'].includes(g.kind.key) ? 'wall' : 'other', piece, count: seat ? Math.min(4, g.count) : 1 });
    }
    // the room the photo shows: where the items it is already bound to stand
    const targets = [...ref.bindings.filter((b) => b.photoId === photo.id && handMade(b)).map((b) => b.target), ...segs.flatMap((s) => (s.region ? suggestTargets(s.region, st.furniture, s.label) : []))];
    const pieces = placePieces(st, requests, room ?? photoRoom(st, targets));
    if (!pieces.length) return tr('ref.added.noRoom');
    const ids = useScene.getState().addFurnitureBatch(pieces);
    const label = (f: (typeof pieces)[number]) => `${f.name} ${f.type}`;
    recordAdded(ids.map((id, i) => ({ id, label: label(pieces[i]) })));
    for (const f of pieces) {
      const n = label(f);
      if (!names.includes(n)) names.push(n);
    }
    void reloadWhenLoaded(ids);
    return tr('ref.added.done', { n: pieces.length, names: joinList(names) });
  };
  /** re-reads the 3D view once the added pieces show their models (or after 20 s) */
  const reloadWhenLoaded = async (ids: string[]) => {
    const started = performance.now();
    while (performance.now() - started < 20000) {
      await new Promise((r) => setTimeout(r, 500));
      const live = getLiveView();
      if (!live) continue;
      let ready = 0;
      live.scene.traverse((o) => {
        if (!ids.includes(o.userData.furnitureId)) return;
        const first = o.children[0] as { geometry?: { type?: string } } | undefined;
        if (first && first.geometry?.type !== 'BoxGeometry') ready++;
      });
      if (ready >= ids.length) break;
    }
    onReloadScene();
  };

  const buildSuggestions = (segs: Segment[]): Suggestion[] => {
    if (!pixels) return [];
    // one group per region type; "other furniture" per kind (shelves…)
    const groups = new Map<string, { region: RegionLabel; name: string; cls: string; mask: Mask }>();
    for (const s of segs) {
      if (!s.region) continue;
      // the photo's windows and mirrors: the scene's own window glass stays as it is
      if (/window|mirror/.test(s.label)) continue;
      const kind = s.region === 'furniture' ? furnitureKind(s.label) : undefined;
      // bar stools apart from other chairs: they bind to different scene items
      const bar = s.region === 'chair' && s.label === BAR_STOOL_CLASS;
      const key = s.region === 'furniture' ? `furniture:${kind?.name ?? s.label}` : bar ? 'chair:bar' : s.region;
      const g = groups.get(key) ?? { region: s.region, name: kind?.name ?? (bar ? tr('ref.kind.barStool') : LABEL_TEXT[s.region]), cls: s.label, mask: emptyMask(pixels.width, pixels.height) };
      for (let i = 0; i < s.mask.length; i++) if (s.mask[i]) g.mask.data[i] = 255;
      groups.set(key, g);
    }
    const out: typeof suggest = [];
    const taken = new Set(ref.bindings.filter((b) => b.photoId === photo?.id).map((b) => slotKey(b.target)));
    // the store, not the render's copy: pieces may have just been added
    const { items: inRoom } = roomItemsFor(segs);
    for (const { region, name, cls, mask } of groups.values()) {
      const targets = suggestTargets(region, inRoom, cls);
      out.push({ region, name, mask, targets, on: targets.some((t) => !taken.has(slotKey(t))) });
    }
    setSuggest(out);
    return out;
  };

  /**
   * Binds the ticked suggestions: every scene item that fits each recognised
   * region. A target this photo already has a binding for (made by hand or by
   * an earlier run) is left as it is. Only materials change; one undo step.
   */
  const bindSuggestions = async (list: Suggestion[] = suggest, auto = false, light: PhotoLight | null = null, pre: string | null = null) => {
    if (!photo || !pixels) return;
    setBusy(tr('ref.busy.bindAi'));
    try {
      const made: Binding[] = [];
      // a new recognition run replaces the photo's earlier AI bindings; ones made or edited by hand stay
      const stale = (b: Binding) => auto && b.photoId === photo.id && !handMade(b);
      const replaced = ref.bindings.filter(stale).length;
      const taken = new Set(ref.bindings.filter((b) => b.photoId === photo.id && !stale(b)).map((b) => slotKey(b.target)));
      const missing: string[] = [];
      for (const s of list) {
        if (!s.on) continue;
        if (!s.targets.length) {
          if (!missing.includes(s.name)) missing.push(s.name);
          continue;
        }
        const todo = s.targets.filter((t) => !taken.has(slotKey(t)));
        if (!todo.length) continue;
        const key = await saveMask(s.mask);
        for (const t of todo) {
          const b = await makeBinding(photo, pixels, s.mask, s.region, t, 'ai', key);
          if (b) {
            made.push(b);
            taken.add(slotKey(t));
          }
        }
        setMasks((m) => new Map(m).set(key, s.mask));
      }
      // one undo step for all of them, with the photo's light when it comes along
      if (made.length || replaced || light) change((st) => {
        const next = made.length || replaced ? { ...st, bindings: [...st.bindings.filter((x) => !stale(x)), ...made] } : st;
        return light ? light.apply(next) : next;
      });
      setSuggest([]);
      if (auto) {
        const parts = [made.length ? tr('ref.bound', { n: made.length, replaced: replaced ? tr('ref.boundReplaced', { n: replaced }) : '' }) : replaced ? tr('ref.removedLast', { n: replaced }) : tr('ref.noNewBindings')];
        if (light) parts.push(light.note);
        if (made.length || replaced || light) parts.push(tr('ref.undoAll'));
        if (pre) parts.unshift(pre);
        if (missing.length) parts.push(tr('ref.missingTargets', { names: joinList(missing) }));
        setAutoNote(parts.join(tr('ref.partsJoin')));
      }
    } catch (e) {
      onError(tr('ref.err.bind', { msg: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  // ------------------------------------------------------------------ light
  const estimate = () => {
    if (!photo || !pixels) return;
    change((s) => ({ ...s, light: estimateLight(pixels, photo.id) }));
    setLightNote(null);
  };
  /** the render light for an estimate: sun toward the nearest window, neutral sky */
  const patchFor = async (est: NonNullable<ReferenceState['light']>) => {
    const current = getLight();
    // relative values (exposure) start from the light the render had before any photo light, so applying twice changes nothing
    const base = useReference.getState().state.lightApplied?.before ?? current;
    const neutral = (await loadLibrary()).hdri.find((h) => h.id === 'overcast' && !h.sunInImage)?.id ?? null;
    const patch = lightPatch(est, engine!.cameraAzimuth, engine!.windowAzimuths().map((azimuth) => ({ azimuth })), base, neutral);
    return { patch, current };
  };
  const applyLight = async () => {
    if (!ref.light || !engine) return;
    const { patch, current } = await patchFor(ref.light);
    const same = (Object.keys(patch) as (keyof LightPatch)[]).every((k) => patch[k] === current[k]);
    if (same) {
      setLightNote(tr('ref.light.alreadyApplied'));
      return;
    }
    change((s) => ({ ...s, lightApplied: { patch, before: s.lightApplied?.before ?? current } }));
    setLightNote(tr('ref.light.appliedNote', { az: patch.sunAzimuth, el: patch.sunElevation, k: patch.whiteBalance }));
  };
  /** after AI recognition: estimate the current photo's light, ready to apply (the original light is kept for 恢复原始光照) */
  const photoLight = async (): Promise<PhotoLight | null> => {
    if (!photo || !pixels || !engine) return null;
    const est = estimateLight(pixels, photo.id);
    const { patch, current } = await patchFor(est);
    return {
      apply: (s) => ({ ...s, light: est, lightApplied: { patch, before: s.lightApplied?.before ?? current } }),
      note: tr('ref.light.appliedShort', { az: patch.sunAzimuth, el: patch.sunElevation, k: patch.whiteBalance }),
    };
  };

  // ------------------------------------------------------------------ export (phase 3)
  const size = EXPORT_SIZES.find((s) => s.id === exportSize)!;
  const runExport = async (kind: 'maps' | 'comfy' | 'send') => {
    if (!engine) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const name = scene.name.replace(/[^\w\u00c0-\u024f一-鿿-]+/g, '_') || 'room';
    try {
      setBusy(tr('ref.busy.controlMaps'));
      const maps = await controlMaps(engine, size.w, size.h, samples, (f, step) => setBusy(tr('ref.busy.controlMapsStep', { step, pct: Math.round(f * 100) })), ctrl.signal);
      if (kind === 'maps') return download(await controlMapsZip(maps, scene.name), `${name}-control-maps-${size.id}.zip`);
      setBusy(tr('ref.busy.packComfy'));
      const bundle = await comfyBundle(maps, ref.photos, { ...comfy, width: comfy.width, height: comfy.height }, scene.name);
      if (kind === 'comfy') return download(bundle.zip, `${name}-comfyui-${comfy.preset}.zip`);
      await kv.set('comfy-server', server);
      const result = await runOnComfy(server, bundle.files, bundle.workflow, (s) => setComfyStatus(s), ctrl.signal);
      setComfyStatus(tr('ref.comfy.done'));
      download(result, `${name}-ai-photoreal.png`);
      onAiResult(result, tr('ref.aiResultLabel'));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        const msg = (e as Error).message;
        onError(kind === 'send' && /fetch|network|Failed/i.test(msg) ? tr('ref.err.comfyConnect', { server }) : tr('ref.err.export', { msg }));
        if (kind === 'send') setComfyStatus(null);
      }
    } finally {
      abortRef.current = null;
      setBusy(null);
    }
  };

  // keyboard: undo / redo, Esc cancels the current step or goes from the scene view back to the photo (never leaves the studio: 返回 does)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.shiftKey) redo();
        else undo();
      } else if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        if (abortRef.current) abortRef.current.abort();
        else if (retarget) {
          const ret = retarget.returnView;
          setRetarget(null);
          if (ret) setView(ret);
        }
        else if (placing) {
          const ret = placing.returnView;
          setPlacing(null);
          if (ret) setView(ret);
        }
        // in the scene view (a piece located or picked): back to the photo
        else if (view?.kind === 'source' && ref.photos.length) {
          setLocated(null);
          setView({ kind: 'photo', id: lastPhotoIdRef.current ?? ref.photos[0].id });
        }
        else if (poly.length) setPoly([]);
        else if (draft) setDraft(null);
      } else if (e.key === 'Enter' && poly.length >= 3) closePolygon();
      else if (view?.kind === 'source' && !placing && selectedEditableItem && !mod && !e.altKey) {
        const dirMap: Record<string, NudgeDir> = {
          ArrowLeft: 'left',
          ArrowRight: 'right',
          ArrowUp: 'up',
          ArrowDown: 'down',
        };
        const dir = dirMap[e.key];
        if (dir) {
          e.preventDefault();
          e.stopImmediatePropagation();
          nudgeSelected(dir);
        } else if (e.key.toLowerCase() === 'r') {
          e.preventDefault();
          e.stopImmediatePropagation();
          rotateSelected(e.shiftKey ? 15 : 90);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const libLabel = (id: string) => byId.get(id)?.label ?? id;
  const photoBindings = ref.bindings;
  const thumbs = useThumbs(ref.photos);
  const light = ref.light;
  const draftArea = draft ? maskArea(draft) : 0;

  return (
    <div className="refstudio">
      <header className="refstudio-bar">
        <strong>{tr('ref.title')}</strong>
        <span className="muted small">{tr('ref.subtitle')}</span>
        <div className="spacer" />
        <button onClick={undo} disabled={!canUndo} title={tr('ref.undoTitle')}>{tr('ref.undo')}</button>
        <button onClick={redo} disabled={!canRedo} title={tr('ref.redoTitle')}>{tr('ref.redo')}</button>
        <label className="check" title={tr('ref.enhanceTitle')}>
          <input type="checkbox" checked={ref.enabled} onChange={(e) => change((s) => ({ ...s, enabled: e.target.checked }))} />{tr('ref.enhance')}
        </label>
        <button onClick={onCompare} disabled={!ref.bindings.length && !ref.lightApplied} title={tr('ref.compareTitle')}>{tr('ref.compare')}</button>
        <button onClick={onClose}>{tr('ref.back')}</button>
      </header>

      <div className="refstudio-body">
        <aside className="refstudio-photos">
          <h3>{tr('ref.photos')}</h3>
          <label className="btn studio-file">
            {tr('ref.upload')}
            <input type="file" accept="image/*" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
          </label>
          <div className="muted small">{tr('ref.photosLocal')}</div>
          {ref.photos.map((p) => (
            <div key={p.id} className={`refstudio-thumb${view?.kind === 'photo' && view.id === p.id ? ' active' : ''}`} onClick={() => setView({ kind: 'photo', id: p.id })}>
              {thumbs[p.id] ? <img src={thumbs[p.id]} alt="" /> : <div className="ph" />}
              <span title={p.name}>{p.name}</span>
              <span className="muted">{tr('ref.bindingsCount', { n: ref.bindings.filter((b) => b.photoId === p.id).length })}</span>
              <button className="small-btn" title={tr('ref.removePhoto')} onClick={(e) => { e.stopPropagation(); removePhoto(p.id); }}>×</button>
            </div>
          ))}
          <h3 style={{ marginTop: 12 }}>{tr('ref.sourceHeading')}</h3>
          <button onClick={takeSource} disabled={!engine || !!busy} title={tr('ref.sourceTitle')}>{tr('ref.sourceGenerate')}</button>
          {(source || engine) && (
            <div className={`refstudio-thumb${view?.kind === 'source' ? ' active' : ''}`} onClick={() => setView({ kind: 'source' })}>
              {source ? <img src={source.url} alt="" /> : <div className="ph refstudio-live-ph">3D</div>}
              <span>{tr('ref.currentScene')}</span>
              <span className="muted">
                {engine
                  ? tr('ref.live3dOpen')
                  : `${new Date(source!.meta.takenAt).toLocaleTimeString(HTML_LANG[lang])} · ${tr('ref.pickFurniture')}`}
              </span>
            </div>
          )}
        </aside>

        <main className="refstudio-canvas">
          {view?.kind === 'photo' && (
            <div className="refstudio-tools">
              <div className="seg studio-seg">
                {TOOLS.map((id) => (
                  <button key={id} className={tool === id ? 'active' : ''} title={tr(`ref.toolHint.${id}`)} onClick={() => { setTool(id); setPoly([]); if (id === 'light') choosePanelTab('light'); }}>{tr(`ref.tool.${id}`)}</button>
                ))}
              </div>
              {tool === 'brush' && <label className="small">{tr('ref.brushSize')} <input type="range" min={3} max={60} value={brush} onChange={(e) => setBrush(+e.target.value)} /></label>}
              {tool === 'wand' && <label className="small">{tr('ref.tolerance')} <input type="range" min={4} max={40} value={tolerance} onChange={(e) => setTolerance(+e.target.value)} /></label>}
              {poly.length >= 3 && <button className="small-btn" onClick={closePolygon}>{tr('ref.closePolygon')}</button>}
              {(draft || poly.length > 0) && <button className="small-btn" onClick={() => { setDraft(null); setPoly([]); }}>{tr('ref.clearSelection')}</button>}
              <label className="check small"><input type="checkbox" checked={showSegments} onChange={(e) => setShowSegments(e.target.checked)} />{tr('ref.showSegments')}</label>
              <label className="check small" title={tr('ref.showBoundTitle')}>
                <input type="checkbox" checked={showBindings} onChange={(e) => { setShowBindings(e.target.checked); localStorage.setItem('ref-show-bindings', e.target.checked ? '1' : '0'); }} />
                {tr('ref.showBound')}
              </label>
            </div>
          )}
          {view?.kind === 'source' && (
            <div className={`refstudio-tools${placing || retarget ? ' refstudio-placing-bar' : ' muted small'}`}>
              {engine && (
                <div className="seg studio-seg">
                  <button
                    type="button"
                    title={tr('ref.zoomOut')}
                    onClick={() => {
                      engine.zoomBy(1.22);
                      engine.settleCamera();
                      scheduleLivePaint();
                    }}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    title={tr('ref.zoomIn')}
                    onClick={() => {
                      engine.zoomBy(0.82);
                      engine.settleCamera();
                      scheduleLivePaint();
                    }}
                  >
                    +
                  </button>
                  <button type="button" onClick={() => applyLiveViewPreset('iso')}>{tr('ref.viewIso')}</button>
                  <button type="button" onClick={() => applyLiveViewPreset('room')}>{tr('ref.viewRoom')}</button>
                </div>
              )}
              {retarget ? (
                <>
                  <span>{tr('ref.retargetHint', { region: (() => { const b = ref.bindings.find((x) => x.id === retarget.id); return b ? b.name || LABEL_TEXT[b.label] : ''; })() })}</span>
                  <button
                    type="button"
                    className="small-btn"
                    onClick={() => {
                      const ret = retarget.returnView;
                      setRetarget(null);
                      if (ret) setView(ret);
                    }}
                  >
                    {tr('ref.cancel')}
                  </button>
                </>
              ) : placing ? (
                <>
                  <span>{tr('ref.placingHint', { name: placing.displayName })}</span>
                  {placeStatus && <span className="muted">{placeStatus}</span>}
                  <button
                    type="button"
                    className="small-btn"
                    onClick={() => {
                      const ret = placing.returnView;
                      setPlacing(null);
                      if (ret) setView(ret);
                    }}
                  >
                    {tr('ref.cancel')}
                  </button>
                </>
              ) : (
                <>
                  <span>
                    {engine ? tr('ref.live3dHint') : tr('ref.sourceHint')}
                    {picked ? tr('ref.sourcePicked', { name: picked }) : ''}
                  </span>
                  {ref.photos.length > 0 && (
                    <button
                      type="button"
                      className="small-btn"
                      title="Esc"
                      onClick={() => setView({ kind: 'photo', id: lastPhotoIdRef.current ?? ref.photos[0].id })}
                    >
                      {tr('ref.backToPhoto')}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          <div className="refstudio-stage">
            {view?.kind === 'source' && engine ? (
              <>
                <canvas
                  ref={live3dRef}
                  className={`live3d-canvas${placing ? ' tool-rect' : gizmoHover ? ` gizmo-${gizmoHover}` : ''}`}
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={onLive3dDown}
                  onPointerMove={onLive3dMove}
                  onPointerUp={onLive3dUp}
                  onPointerLeave={() => {
                    if (!liveNavRef.current) setGizmoHover(null);
                  }}
                  onPointerCancel={() => {
                    liveNavRef.current = null;
                    setRotateHud(null);
                    setGizmoHover(null);
                  }}
                />
                {!placing && selectedEditableItem && pillPos && (
                  <div
                    className="item-actions refstudio-item-actions"
                    style={{ left: pillPos.left, top: pillPos.top }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <EditableDims dims={selectedEditableItem.dims} onCommit={resizeSelected} />
                    <EditableElevation
                      elevation={selectedEditableItem.elevation}
                      maxElevation={Math.max(0, scene.settings.wallHeight - selectedEditableItem.dims.height)}
                      onCommit={elevateSelected}
                    />
                    <button type="button" title={tr('item.rotateCcw')} aria-label={tr('item.rotateCcw')} onClick={() => rotateSelected(-90)}>
                      <RotateCcwIcon />
                    </button>
                    <button type="button" title={tr('item.rotateCwKey')} aria-label={tr('item.rotateCw')} onClick={() => rotateSelected(90)}>
                      <RotateCwIcon />
                    </button>
                    <button type="button" title={tr('item.duplicateKey')} aria-label={tr('item.duplicate')} onClick={duplicateSelected}>
                      <DuplicateIcon />
                    </button>
                    <button type="button" title={tr('item.deleteKey')} aria-label={tr('item.delete')} className="danger" onClick={deleteSelected}>
                      <TrashIcon />
                    </button>
                  </div>
                )}
                {rotateHud && (
                  <div className="rotate-angle-badge refstudio-rotate-badge" style={{ left: rotateHud.left, top: rotateHud.top }}>
                    {rotateHud.deg}°
                  </div>
                )}
              </>
            ) : pixels ? (
              <canvas
                ref={canvasRef}
                className={`tool-${view?.kind === 'source' ? (placing ? 'rect' : 'pick') : tool}`}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onDoubleClick={() => tool === 'polygon' && closePolygon()}
              />
            ) : (
              <div className="refstudio-empty">
                <p>{tr('ref.empty1')}</p>
                <p>{tr('ref.empty2')}</p>
              </div>
            )}
            {perfOpen && <PerfMonitor />}
          </div>
          {busy && <div className="refstudio-busy">{busy}{abortRef.current && <button className="small-btn" onClick={() => abortRef.current?.abort()}>{tr('ref.cancel')}</button>}</div>}
        </main>

        <aside className="studio-panel refstudio-panel">
          <div className="refstudio-tabbody">
            {view?.kind === 'source' && (
              <section className="refstudio-section refstudio-adjust-card">
                <div className="refstudio-sec-head">
                  <h3>{tr('ref.adjust.title')}</h3>
                  {selectedEditableItem && (
                    <span className="muted small mono">
                      {Math.round(selectedEditableItem.elevation * 100)} cm · {Math.round(((((selectedEditableItem.rotation * 180) / Math.PI) % 360) + 360) % 360)}°
                    </span>
                  )}
                </div>
                <div className="muted small">{tr('ref.adjust.onlyAdded')}</div>
                {studioAddedFurniture.length > 0 ? (
                  <label className="studio-field">
                    <span>{tr('ref.adjust.item')}</span>
                    <select
                      value={selectedEditableItem?.id ?? ''}
                      onChange={(e) => {
                        const id = e.target.value;
                        if (!id) {
                          setTarget(null);
                          setPicked(null);
                          return;
                        }
                        const f = studioAddedFurniture.find((x) => x.id === id);
                        chooseTarget({ kind: 'furniture', id, slots: 'main' });
                        if (f) setPicked(itemName(f));
                      }}
                    >
                      <option value="">{tr('ref.chooseTarget')}</option>
                      {studioAddedFurniture.map((f) => (
                        <option key={f.id} value={f.id}>
                          {itemName(f)} · {f.type}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <div className="muted small">{tr('ref.adjust.noneAdded')}</div>
                )}
                {selectedEditableItem ? (
                  <>
                    <div className="refstudio-dims-row">
                      <span className="muted small">{tr('props.size')}</span>
                      <EditableDims dims={selectedEditableItem.dims} onCommit={resizeSelected} />
                    </div>
                    <div className="refstudio-dims-row">
                      <span className="muted small">{tr('props.elevation')}</span>
                      <EditableElevation
                        elevation={selectedEditableItem.elevation}
                        maxElevation={Math.max(0, scene.settings.wallHeight - selectedEditableItem.dims.height)}
                        showLabel={false}
                        onCommit={elevateSelected}
                      />
                    </div>
                  </>
                ) : selectedSceneItem ? (
                  <div className="refstudio-ai-status">{tr('ref.adjust.lockedItem', { name: itemName(selectedSceneItem) })}</div>
                ) : studioAddedFurniture.length > 0 ? (
                  <div className="muted small">{tr('ref.adjust.pickItem')}</div>
                ) : null}
                {placeStatus && !placing && <div className="refstudio-ai-status ok" role="status">{placeStatus}</div>}
              </section>
            )}
            {panelTab === 'bind' && (
              <>
              {view?.kind === 'photo' && (
                <section className="refstudio-section">
                  <h3>{tr('ref.selectionBind')}</h3>
                  <div className="refstudio-pill muted small">{draft ? tr('ref.selectionArea', { px: formatNumber(draftArea), pct: Math.round((draftArea / (pixels ? pixels.width * pixels.height : 1)) * 100) }) : tr('ref.selectionNone')}</div>
                  <label className="studio-field">
                    <span>{tr('ref.regionType')}</span>
                    <select value={label} onChange={(e) => chooseLabel(e.target.value as RegionLabel)}>
                      {LABELS.map((l) => <option key={l} value={l}>{LABEL_TEXT[l]}</option>)}
                    </select>
                  </label>
                  <TargetPicker
                    target={target}
                    onChange={chooseTarget}
                    report={report}
                    bindings={photoBindings}
                    onReloadScene={onReloadScene}
                    onAdded={recordAdded}
                    onPickSpot={engine ? beginPlaceOnSource : undefined}
                    onAdjustIn3d={engine ? openAdjustIn3d : undefined}
                    editableIds={studioAddedIds}
                    placeStatus={placing ? null : placeStatus}
                    label={label}
                  />
                  {picked && <div className="muted small">{tr('ref.pickedOnSource', { name: picked })}</div>}
                  <button className="primary" disabled={!draft || !target || !!busy || !library.length} onClick={bindDraft}>{tr('ref.bindDraft')}</button>
                </section>
              )}

              <section className="refstudio-section">
                <div className="refstudio-sec-head">
                  <h3>{tr('ref.bindings', { n: photoBindings.length })}</h3>
                  {photoBindings.length > 0 && (() => {
                    // one switch for the whole list: collapse all, or expand all once every one is collapsed
                    const allCollapsed = photoBindings.every((b) => collapsedBindings[b.id]);
                    const label = allCollapsed ? tr('ref.expandAll') : tr('ref.collapseAll');
                    return (
                      <button
                        type="button"
                        className="refstudio-binding-toggle refstudio-toggle-all"
                        aria-expanded={!allCollapsed}
                        aria-label={label}
                        title={label}
                        onClick={() => setCollapsedBindings((prev) => ({ ...prev, ...Object.fromEntries(photoBindings.map((b) => [b.id, !allCollapsed])) }))}
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                          <path d={allCollapsed ? 'M3 4.5L6 7.5L9 4.5' : 'M3 7.5L6 4.5L9 7.5'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    );
                  })()}
                </div>
                {!photoBindings.length && <div className="refstudio-pill muted small">{tr('ref.noBindings')}</div>}
                {photoBindings.length > 0 && (
                  <div className="refstudio-bindings">
                    {photoBindings.map((b, idx) => {
                      const collapsed = !!collapsedBindings[b.id];
                      return (
                      <div key={b.id} className="refstudio-binding-wrap">
                        {idx > 0 && <hr className="refstudio-divider" />}
                        <div className={`refstudio-binding${b.enabled ? '' : ' off'}${focusId === b.id ? ' focused' : ''}${collapsed ? ' collapsed' : ''}`}>
                          <div className="row1 refstudio-binding-head">
                            <span className="sw-pair">
                              <i className="sw" style={{ background: b.features.observedHex }} title={tr('ref.observedColour', { hex: b.features.observedHex })} />
                              <i className="sw" style={{ background: b.features.albedoHex }} title={tr('ref.albedoColour', { hex: b.features.albedoHex })} />
                            </span>
                            <BindingName
                              binding={b}
                              onRename={(name) => updateBinding(b.id, { name })}
                            />
                            <span className="refstudio-arrow" aria-hidden="true">→</span>
                            <button type="button" className="refstudio-target link" title={tr('ref.locateTitle')} onClick={() => locateTarget(b)}>
                              {targetName(b.target, scene.furniture)}
                            </button>
                            <button
                              type="button"
                              className="refstudio-binding-toggle"
                              aria-expanded={!collapsed}
                              aria-label={collapsed ? tr('placed.expand') : tr('placed.collapse')}
                              title={collapsed ? tr('placed.expand') : tr('placed.collapse')}
                              onClick={() => toggleBindingCollapsed(b.id)}
                            >
                              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                                <path d="M2.5 6H9.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                                {collapsed && <path d="M6 2.5V9.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
                              </svg>
                            </button>
                          </div>
                          {!collapsed && (
                            <>
                              <div className="refstudio-retarget">
                                <select value={targetKey(b.target)} title={tr('ref.retargetSelectTitle')} onChange={(e) => {
                                  const t = targetOptions(b).flatMap((g) => g.options).find((o) => targetKey(o.t) === e.target.value)?.t;
                                  if (t) retargetBinding(b, t);
                                }}>
                                  {(() => {
                                    const groups = targetOptions(b);
                                    const missing = !groups.some((g) => g.options.some((o) => targetKey(o.t) === targetKey(b.target)));
                                    return (
                                      <>
                                        {missing && <option value={targetKey(b.target)}>{targetName(b.target, scene.furniture)}</option>}
                                        {groups.map((g) => (
                                          <optgroup key={g.key} label={g.label}>
                                            {g.options.map((o) => <option key={targetKey(o.t)} value={targetKey(o.t)}>{o.label}</option>)}
                                          </optgroup>
                                        ))}
                                      </>
                                    );
                                  })()}
                                </select>
                                {engine || source ? (
                                  <button type="button" className={`small-btn${retarget?.id === b.id ? ' on' : ''}`} title={tr('ref.retargetPickTitle')} onClick={() => startRetarget(b)}>
                                    {tr('ref.retargetPick')}
                                  </button>
                                ) : null}
                              </div>
                              <div className="refstudio-binding-meta muted small">
                                <div className="refstudio-meta-line">
                                  <span className="refstudio-chip">{CLASS_LABEL[b.guess.cls]} {Math.round(b.guess.confidence * 100)}%</span>
                                  <span className="refstudio-reason">{guessReasonText(b.guess.reason)}</span>
                                </div>
                                <div className="refstudio-feat-line">
                                  {tr('ref.features', { r: b.features.roughness.toFixed(2), m: b.features.metalness.toFixed(2), d: Math.round(b.features.directionality * 100), c: b.features.fineContrast.toFixed(2) })}
                                </div>
                                {b.features.palette.length > 1 && (
                                  <span className="pal">{b.features.palette.map((p) => <i key={p.hex} style={{ background: p.hex, flex: p.share }} />)}</span>
                                )}
                              </div>
                              <label className="studio-field">
                                <span>
                                  {tr('ref.pbr')}
                                  <b className="refstudio-badge">{b.manual ? tr('ref.manual') : tr('ref.match', { n: Math.round((b.candidates[0]?.score ?? 0) * 100) })}</b>
                                </span>
                                <select value={b.materialId} onChange={(e) => updateBinding(b.id, { materialId: e.target.value, manual: true })}>
                                  {b.candidates.length > 0 && (
                                    <optgroup label={tr('ref.bestMatches')}>
                                      {b.candidates.map((c) => <option key={c.id} value={c.id}>{libLabel(c.id)}（{byId.get(c.id)?.source === 'ambientcg' ? 'ambientCG' : 'Poly Haven'} · {Math.round(c.score * 100)}）</option>)}
                                    </optgroup>
                                  )}
                                  {[...groups].map(([cls, list]) => (
                                    <optgroup key={cls} label={CLASS_LABEL[cls]}>
                                      {list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                                    </optgroup>
                                  ))}
                                </select>
                              </label>
                              <div className="studio-row refstudio-binding-toggles">
                                <label className="check small"><input type="checkbox" checked={b.enabled} onChange={(e) => updateBinding(b.id, { enabled: e.target.checked })} />{tr('ref.enabled')}</label>
                                <label className="check small" title={tr('ref.transferColourTitle')}><input type="checkbox" checked={b.transferColor} onChange={(e) => updateBinding(b.id, { transferColor: e.target.checked })} />{tr('ref.transferColour')}</label>
                              </div>
                              <div className="studio-row refstudio-binding-actions">
                                <button className={`small-btn${focusId === b.id ? ' on' : ''}`} onClick={() => viewBinding(b)} title={tr('ref.viewTitle')}>{focusId === b.id ? tr('ref.unview') : tr('ref.view')}</button>
                                <button className="small-btn" disabled={!!busy} onClick={() => aiMaterial(b)} title={tr('ref.aiCheckTitle')}>{tr('ref.aiCheck')}</button>
                                <button className="small-btn danger" onClick={() => change((s) => ({ ...s, bindings: s.bindings.filter((x) => x.id !== b.id) }))} title={tr('ref.deleteBindingTitle')}>{tr('ref.delete')}</button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="refstudio-section">
                <h3>{tr('ref.enhancement')}</h3>
                <label className="studio-field">
                  <span>{tr('ref.strength')} <b className="mono">{ref.strength.toFixed(2)}</b></span>
                  <input type="range" min={0} max={1} step={0.05} value={ref.strength} onChange={(e) => change((s) => ({ ...s, strength: +e.target.value }), { merge: 'strength' })} />
                </label>
                <div className="refstudio-channels">
                  {(['color', 'normal', 'roughness', 'metalness', 'sheen', 'clearcoat'] as const).map((k) => (
                    <label key={k} className={`check small refstudio-channel${ref.channels[k] ? ' on' : ''}`}>
                      <input type="checkbox" checked={ref.channels[k]} onChange={(e) => change((s) => ({ ...s, channels: { ...s.channels, [k]: e.target.checked } }))} />
                      {{ color: tr('ref.channel.color'), normal: 'Normal', roughness: 'Roughness', metalness: 'Metalness', sheen: 'Sheen', clearcoat: 'Clearcoat' }[k]}
                    </label>
                  ))}
                </div>
                <button onClick={resetAll} disabled={!ref.bindings.length && !ref.lightApplied} title={tr('ref.resetAllTitle')}>{tr('ref.resetAll')}</button>
              </section>
              </>
            )}
            {panelTab === 'light' && (
              <section>
                <h3>{tr('ref.naturalLight')}</h3>
                <div className="studio-row">
                  <button onClick={estimate} disabled={!photo || !pixels} title={tr('ref.estimateTitle')}>{tr('ref.estimate')}</button>
                  <button onClick={() => setTool('light')} disabled={!photo} title={tr('ref.pickLightTitle')}>{tr('ref.pickLight')}</button>
                </div>
                {light && (
                  <dl className="refstudio-light">
                    <dt>{tr('ref.lightSource')}</dt><dd>{ref.photos.find((p) => p.id === light.photoId)?.name ?? '—'}{light.manual ? tr('ref.manualLight') : ''}</dd>
                    <dt>{tr('ref.direction')}</dt><dd>{light.imageAzimuth > 0 ? tr('ref.right', { n: light.imageAzimuth }) : light.imageAzimuth < 0 ? tr('ref.left', { n: -light.imageAzimuth }) : tr('ref.ahead')}{tr('ref.elevationValue', { n: light.elevation })}</dd>
                    <dt>{tr('ref.colourTemp')}</dt><dd><i className="sw" style={{ background: kelvinCss(light.kelvin) }} /> {light.kelvin} K{tr('ref.tintValue', { v: light.tint > 0 ? tr('ref.tint.green') : light.tint < 0 ? tr('ref.tint.magenta') : tr('ref.tint.neutral') })}</dd>
                    <dt>{tr('ref.exposure')}</dt><dd>{light.exposureEV > 0 ? '+' : ''}{light.exposureEV} EV</dd>
                    <dt>{tr('ref.shadows')}</dt><dd>{light.softness > 0.6 ? tr('ref.shadow.soft') : light.softness > 0.3 ? tr('ref.shadow.medium') : tr('ref.shadow.hard')}{tr('ref.shadowValue', { c: light.contrast, p: (light.sunPatches * 100).toFixed(1) })}</dd>
                    <dt>{tr('ref.confidence')}</dt><dd>{Math.round(light.confidence * 100)}%</dd>
                  </dl>
                )}
                <div className="studio-row">
                  <button className="primary" onClick={applyLight} disabled={!light || !engine}>{tr('ref.applyLight')}</button>
                  <button onClick={() => { change((s) => ({ ...s, lightApplied: null })); setLightNote(tr('ref.restoredLight')); }} disabled={!ref.lightApplied}>{tr('ref.restoreLight')}</button>
                </div>
                {lightNote && <div className="refstudio-ai-status ok" role="status">{lightNote}</div>}
                {ref.lightApplied && (
                  <div className="muted small">
                    {tr('ref.appliedLight', { az: String(ref.lightApplied.patch.sunAzimuth), el: String(ref.lightApplied.patch.sunElevation), i: String(ref.lightApplied.patch.sunIntensity), k: String(ref.lightApplied.patch.whiteBalance), ev: String(ref.lightApplied.patch.exposureComp), soft: String(ref.lightApplied.patch.sunSoftness) })}{engine && engine.windowAzimuths().length ? tr('ref.alignedWindow') : ''}
                  </div>
                )}
              </section>
            )}
            {panelTab === 'ai' && (() => {
              const totalPx = pixels ? pixels.width * pixels.height : 1;
              const indexed = segments.map((s, idx) => ({ s, idx }));
              const usableSegs = indexed.filter((x) => x.s.region !== null);
              const otherSegs = indexed.filter((x) => x.s.region === null);
              return (
              <>
              {view?.kind === 'photo' && (
                <section className="refstudio-section">
                  <h3>{tr('ref.aiTitle')}</h3>
                  <label className="studio-field">
                    <span>{tr('ref.segModel')}</span>
                    <select value={segModel} disabled={!!aiRun} onChange={(e) => setSegModel(e.target.value)}>
                      {SEG_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label} · {m.licence}</option>)}
                    </select>
                  </label>
                  <div className="muted small">{tr('ref.segNote', { data: SEG_MODELS.find((m) => m.id === segModel)?.data ?? '' })}</div>
                  <div className="studio-row">
                    <button
                      className={segments.length ? '' : 'primary'}
                      onClick={runSegmentation}
                      disabled={!pixels || !!busy}
                    >
                      {aiRun ? tr('ref.recognising') : segments.length ? tr('ref.recogniseAgain') : tr('ref.recognise')}
                    </button>
                    {aiRun && (
                      <button className="danger" onClick={() => abortRef.current?.abort()}>
                        {tr('ref.cancel')}
                      </button>
                    )}
                  </div>
                  {aiRun && (
                    <div className="refstudio-ai-status">
                      <div>
                        <span className="spinner" />
                        {tr('ref.elapsed', { step: aiRun.step, n: Math.round((performance.now() - aiRun.started) / 1000) })}
                      </div>
                      {aiRun.progress != null && (
                        <div className="studio-progress refstudio-ai-bar">
                          <div style={{ width: `${aiRun.progress}%` }} />
                        </div>
                      )}
                      {aiRun.device === 'wasm' || /WASM/.test(aiRun.step) || (performance.now() - aiRun.started > 20000) ? <div className="muted">{tr('ref.wasmSlow')}</div> : null}
                    </div>
                  )}
                  {!aiRun && aiResult && <div className={`refstudio-ai-status ${aiResult.ok ? 'ok' : 'fail'}`}>{aiResult.text}</div>}
                  {usableSegs.length > 0 && (
                    <div className="refstudio-seg-block">
                      <div className="refstudio-seg-head">
                        <span>{tr('ref.ai.usableTitle', { n: usableSegs.length })}</span>
                        <span className="muted">{tr('ref.ai.hoverHint')}</span>
                      </div>
                      <div className="refstudio-list">
                        {usableSegs.slice(0, 16).map(({ s, idx }) => {
                          const pct = Math.max(1, Math.round((s.area / totalPx) * 100));
                          const bound = isSegBound(s);
                          return (
                            <div
                              key={idx}
                              className={`refstudio-seg${hoverSeg === idx ? ' hover' : ''}`}
                              onMouseEnter={() => setHoverSeg(idx)}
                              onMouseLeave={() => setHoverSeg((h) => (h === idx ? null : h))}
                              onClick={() => selectSegment(s, true)}
                              title={tr('ref.useAsSelection')}
                            >
                              <i style={{ background: LABEL_COLOR[s.region!] }} />
                              <div className="refstudio-seg-main">
                                <div className="refstudio-seg-title">
                                  <b>{segDisplayName(s)}</b>
                                  {bound && <span className="refstudio-seg-bound">{tr('ref.ai.boundTag')}</span>}
                                </div>
                                <div className="refstudio-seg-sub muted">
                                  {s.label} · {pct}%{s.score < 0.99 ? ` · ${Math.round(s.score * 100)}%` : ''}
                                </div>
                              </div>
                              <span className="refstudio-seg-go">{tr('ref.ai.bindNow')}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {otherSegs.length > 0 && (
                    <details className="refstudio-seg-other">
                      <summary>{tr('ref.ai.otherTitle', { n: otherSegs.length })}</summary>
                      <div className="refstudio-list">
                        {otherSegs.slice(0, 12).map(({ s, idx }) => {
                          const pct = Math.max(1, Math.round((s.area / totalPx) * 100));
                          return (
                            <div
                              key={idx}
                              className={`refstudio-seg subtle${hoverSeg === idx ? ' hover' : ''}`}
                              onMouseEnter={() => setHoverSeg(idx)}
                              onMouseLeave={() => setHoverSeg((h) => (h === idx ? null : h))}
                              onClick={() => selectSegment(s, true)}
                              title={tr('ref.useAsSelection')}
                            >
                              <i style={{ background: '#888' }} />
                              <div className="refstudio-seg-main">
                                <div className="refstudio-seg-sub muted">
                                  {s.label} · {pct}%{s.score < 0.99 ? ` · ${Math.round(s.score * 100)}%` : ''}
                                </div>
                              </div>
                              <span className="refstudio-seg-go">{tr('ref.ai.bindNow')}</span>
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  )}
                  <div className="refstudio-ai-opts">
                    <div className="refstudio-ai-opts-title">{tr('ref.ai.autoOptions')}</div>
                    <label className="check small" title={tr('ref.autoBindTitle')}>
                      <input type="checkbox" checked={autoBind} onChange={(e) => { setAutoBind(e.target.checked); localStorage.setItem('ref-auto-bind', e.target.checked ? '1' : '0'); }} />
                      {tr('ref.autoBind')}
                    </label>
                    <label className="check small" title={tr('ref.autoLightTitle')}>
                      <input type="checkbox" checked={autoLight} onChange={(e) => { setAutoLight(e.target.checked); localStorage.setItem('ref-auto-light', e.target.checked ? '1' : '0'); }} />
                      {tr('ref.autoLight')}
                    </label>
                    <label className="check small" title={tr('ref.autoAddTitle')}>
                      <input type="checkbox" checked={autoAdd} onChange={(e) => { setAutoAdd(e.target.checked); localStorage.setItem('ref-auto-add', e.target.checked ? '1' : '0'); }} />
                      {tr('ref.autoAdd')}
                    </label>
                  </div>
                  {autoNote && <div className="refstudio-ai-status ok">{autoNote}</div>}
                  {segments.length > 0 && !suggest.length && <button className="small-btn" onClick={() => buildSuggestions(segments)}>{autoBind ? tr('ref.regenSuggest') : tr('ref.genSuggest')}</button>}
                  {suggest.length > 0 && (
                    <div className="refstudio-list refstudio-suggest-card">
                      <div className="muted small">{tr('ref.suggestNote')}</div>
                      {suggest.map((s, i) => (
                        <label key={i} className="check small refstudio-suggest-row">
                          <input type="checkbox" checked={s.on} disabled={!s.targets.length} onChange={(e) => setSuggest(suggest.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                          <i className="refstudio-dot" style={{ background: LABEL_COLOR[s.region] }} />
                          <span>{s.name} → {s.targets.length ? joinList(s.targets.map((target) => targetName(target, scene.furniture))) : tr('ref.noTarget')}</span>
                        </label>
                      ))}
                      <button className="primary" disabled={!suggest.some((s) => s.on) || !!busy} onClick={() => bindSuggestions()}>{tr('ref.bindSelected')}</button>
                    </div>
                  )}
                </section>
              )}

              {view?.kind === 'photo' && pixels && segments.length > 0 && <MissingFurniture segments={segments} pixels={pixels} roomFurniture={roomItems} added={added} onAdded={recordAdded} onReloadScene={onReloadScene} onAdjust={engine ? openAdjustIn3d : undefined} />}
                {view?.kind !== 'photo' && <div className="muted small">{tr('ref.pickPhotoFirst')}</div>}
              </>
              );
            })()}
            {panelTab === 'export' && (
              <>
              <section>
                <h3>{tr('ref.exportMaps')}</h3>
                <label className="studio-field">
                  <span>{tr('ref.size')}</span>
                  <select value={exportSize} onChange={(e) => { setExportSize(e.target.value); const s = EXPORT_SIZES.find((x) => x.id === e.target.value)!; setComfy((c) => ({ ...c, width: s.w, height: s.h })); }}>
                    {EXPORT_SIZES.map((s) => <option key={s.id} value={s.id}>{s.id}</option>)}
                  </select>
                </label>
                <button onClick={() => runExport('maps')} disabled={!engine || !!busy} title={tr('ref.exportMapsTitle')}>{tr('ref.exportMapsButton')}</button>
              </section>

              <section>
                <h3>{tr('ref.comfyTitle')}</h3>
                <div className="muted small">{tr('ref.comfyNote')}</div>
                <label className="studio-field">
                  <span>{tr('ref.model')}</span>
                  <select value={comfy.preset} onChange={(e) => { const p = e.target.value as ComfyPreset; setComfy((c) => ({ ...c, preset: p })); }}>
                    {(Object.keys(PRESETS) as ComfyPreset[]).map((p) => <option key={p} value={p}>{PRESETS[p].label}</option>)}
                  </select>
                </label>
                <label className="studio-field">
                  <span>{tr('ref.denoise')}<b className="mono">{comfy.denoise.toFixed(2)}</b></span>
                  <input type="range" min={0.15} max={0.6} step={0.01} value={comfy.denoise} onChange={(e) => setComfy({ ...comfy, denoise: +e.target.value })} />
                </label>
                <label className="studio-field">
                  <span>{tr('ref.depthCanny')} <b className="mono">{comfy.depthStrength.toFixed(2)} / {comfy.cannyStrength.toFixed(2)}</b></span>
                  <input type="range" min={0.6} max={1.2} step={0.05} value={comfy.depthStrength} onChange={(e) => setComfy({ ...comfy, depthStrength: +e.target.value })} />
                  <input type="range" min={0.4} max={1.2} step={0.05} value={comfy.cannyStrength} onChange={(e) => setComfy({ ...comfy, cannyStrength: +e.target.value })} />
                </label>
                <label className="studio-field">
                  <span>{tr('ref.ipWeight')} <b className="mono">{comfy.ipAdapterWeight.toFixed(2)}</b></span>
                  <input type="range" min={0} max={1.2} step={0.05} value={comfy.ipAdapterWeight} onChange={(e) => setComfy({ ...comfy, ipAdapterWeight: +e.target.value })} />
                </label>
                <label className="studio-field">
                  <span>{tr('ref.prompt')}</span>
                  <textarea rows={3} value={comfy.prompt} onChange={(e) => setComfy({ ...comfy, prompt: e.target.value })} />
                </label>
                <button className="primary" onClick={() => runExport('comfy')} disabled={!engine || !!busy}>{tr('ref.exportComfy')}</button>
                <label className="studio-field">
                  <span>{tr('ref.comfyServer')}</span>
                  <input className="refstudio-input" value={server} onChange={(e) => setServer(e.target.value)} />
                </label>
                <button onClick={() => runExport('send')} disabled={!engine || !!busy} title={tr('ref.sendTitle')}>{tr('ref.send')}</button>
                {comfyStatus && <div className="muted small">{comfyStatus}</div>}
                <label className="btn studio-file">
                  {tr('ref.loadAiResult')}
                  <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onAiResult(f, tr('ref.aiResultLabel')); }} />
                </label>
              </section>
              </>
            )}
          </div>
          <div className="refstudio-tabs" role="tablist">
            {PANEL_TABS.map((id) => (
              <button key={id} role="tab" aria-selected={panelTab === id} className={panelTab === id ? 'active' : ''} onClick={() => choosePanelTab(id)} title={tr(`ref.tabTitle.${id}`)}>
                {tr(`ref.tab.${id}`)}
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

function BindingName({ binding, onRename }: { binding: Binding; onRename: (name: string | undefined) => void }) {
  const fallback = LABEL_TEXT[binding.label];
  const display = binding.name?.trim() || fallback;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(display);
  const cancelledRef = useRef(false);

  const start = () => {
    cancelledRef.current = false;
    setText(display);
    setEditing(true);
  };

  const commit = () => {
    if (cancelledRef.current) return;
    const trimmed = text.trim();
    const next = !trimmed || trimmed === fallback ? undefined : trimmed;
    setEditing(false);
    if (next !== binding.name) onRename(next);
  };

  if (editing) {
    return (
      <input
        className="refstudio-kind-input"
        value={text}
        autoFocus
        placeholder={fallback}
        aria-label={tr('ref.renameBinding')}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelledRef.current = true;
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className="refstudio-kind-btn"
      title={`${display} — ${tr('ref.renameBinding')}`}
      onClick={start}
    >
      <span className="refstudio-kind-text">{display}</span>
      <span className="refstudio-edit-ico" aria-hidden="true">✎</span>
    </button>
  );
}

/** a search hit's product photo (when the library may load IKEA images), else its type icon */
function IkeaThumb({ item }: { item: CatalogItem }) {
  const mayLoad = useIkeaAsset();
  const [failed, setFailed] = useState(false);
  const url = thumbnailUrl(item.imagePath);
  const thumb = mayLoad(url);
  return (
    <span className="refstudio-quickadd-ico refstudio-quickadd-thumb" style={{ color: colorFor(item.categoryPath[0] ?? item.type) }}>
      {thumb && !failed ? <img src={thumb} loading="lazy" alt="" draggable={false} onError={() => setFailed(true)} /> : <ProductIcon kind={iconKind(item.type, item.name)} />}
    </span>
  );
}

/** made or changed by hand (region, material or target): a new recognition run keeps it, and it tells the photo's room */
const handMade = (b: Binding) => b.source !== 'ai' || !!b.manual || !!b.targetManual;

/** the search word for a region type's pieces (understood by the catalogue's Chinese search) */
const LABEL_SEARCH: Partial<Record<RegionLabel, string>> = {
  sofa: '沙发',
  chair: '椅',
  table: '桌',
  cabinet: '柜',
  bed: '床',
  rug: '地毯',
};

const QUICK_GROUP_ORDER: ApplianceGroup[] = ['wallDecor', 'furniture', 'plants', 'other', 'living', 'kitchen', 'laundry', 'climate'];
const ORDERED_BUILTIN = [...APPLIANCES].sort((a, b) => QUICK_GROUP_ORDER.indexOf(a.group) - QUICK_GROUP_ORDER.indexOf(b.group));

const isWallMountedBuiltIn = (a: ApplianceDef) =>
  a.group === 'wallDecor' || a.elevation > 0 || /wall|cabinet|shelf|wardrobe|radiator|ac|hood/i.test(a.kind);

const isWallMountedFurniture = (f: FurnitureItem) => {
  if (f.source === 'appliance') {
    const def = applianceDef(f.catalogId);
    if (def) return isWallMountedBuiltIn(def);
  }
  return f.elevation > 0.2;
};

/** Items that hang on a wall (vs stand on the floor) use up/down nudges for elevation. */
const isWallHanging = (f: FurnitureItem) => {
  if (f.source === 'appliance') {
    const def = applianceDef(f.catalogId);
    if (def) return def.group === 'wallDecor' || def.elevation > 0.05;
  }
  return f.elevation > 0.15;
};

function TargetPicker({
  target,
  onChange,
  report,
  bindings,
  onReloadScene,
  onAdded,
  onPickSpot,
  onAdjustIn3d,
  editableIds,
  placeStatus,
  label,
}: {
  target: BindingTarget | null;
  onChange: (t: BindingTarget | null) => void;
  report: EnhanceReport | null;
  bindings: Binding[];
  onReloadScene: () => void;
  onAdded: (list: AddedPiece[]) => void;
  onPickSpot?: (req: PendingPlaceInput) => void;
  onAdjustIn3d?: (id?: string) => void;
  editableIds: Set<string>;
  placeStatus?: string | null;
  /** the region type chosen above: with nothing typed, the list shows pieces of that kind */
  label?: RegionLabel;
}) {
  const furniture = useScene((s) => s.scene.furniture);
  const catalogItemsList = useCatalog((s) => s.items);
  const catalogStatus = useCatalog((s) => s.status);
  const [quickOpen, setQuickOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [addedNote, setAddedNote] = useState<string | null>(null);

  useEffect(() => {
    if (quickOpen && catalogStatus === 'idle') void useCatalog.getState().load();
  }, [quickOpen, catalogStatus]);

  // nothing typed: search for the kind of region chosen above (椅子 → chairs)
  const auto = !query.trim() && label ? LABEL_SEARCH[label] ?? null : null;
  const effective = query.trim() || auto || '';

  const builtinHits = useMemo(() => {
    const terms = effective.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return ORDERED_BUILTIN;
    return ORDERED_BUILTIN.filter((a) => {
      const hay = `${a.name} ${a.nameEn} ${a.nameFr} ${a.type} ${tr(`appGroup.${a.group}`)}`.toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [effective]);

  const ikeaHits = useMemo(() => {
    const q = effective;
    if (!q || !catalogItemsList.length) return [];
    return searchCatalog(
      catalogItemsList,
      { text: q, category: '', maxWidth: null, maxDepth: null, maxHeight: null, minWidth: null, onlyKnownSize: false },
      12,
    ).results;
  }, [effective, catalogItemsList]);

  const placeInRoom = (piece: Omit<FurnitureItem, 'id' | 'position' | 'rotation'>, wallMount: boolean): Omit<FurnitureItem, 'id'> => {
    const st = useScene.getState().scene;
    const room = photoRoom(st, bindings.map((b) => b.target));
    const placed = placePieces(st, [{ kind: wallMount ? 'wall' : 'other', piece, count: 1 }], room)[0];
    if (placed) return placed;
    const b = sceneBounds(st.walls, st.furniture);
    const fallback = { ...piece, position: { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 }, rotation: 0 };
    return snapFurniture(fallback, st, { orient: true });
  };

  const commitAdded = (item: Omit<FurnitureItem, 'id'>, displayName: string) => {
    const id = useScene.getState().addFurniture(item);
    onAdded([{ id, label: displayName }]);
    onChange({ kind: 'furniture', id, slots: 'main' });
    setQuickOpen(false);
    setQuery('');
    setAddedNote(tr('ref.quickAddDone', { name: displayName }));
    requestAnimationFrame(() =>
      requestAnimationFrame(async () => {
        await onReloadScene();
      }),
    );
  };

  const addBuiltin = (a: ApplianceDef) => {
    const { position: _p, rotation: _r, ...piece } = furnitureFromAppliance(a, { x: 0, y: 0 });
    void _p;
    void _r;
    commitAdded(placeInRoom(piece, isWallMountedBuiltIn(a)), applianceName(a));
  };

  const pickBuiltin = (a: ApplianceDef) => {
    if (!onPickSpot) return addBuiltin(a);
    const { position: _p, rotation: _r, ...piece } = furnitureFromAppliance(a, { x: 0, y: 0 });
    void _p;
    void _r;
    setQuickOpen(false);
    setQuery('');
    onPickSpot({ kind: 'add', piece, wallMount: isWallMountedBuiltIn(a), displayName: applianceName(a) });
  };

  const addIkea = (it: CatalogItem) => {
    const { position: _p, rotation: _r, ...piece } = furnitureFromCatalog(it, { x: 0, y: 0 });
    void _p;
    void _r;
    const wallMount = /sofa|bed|wardrobe|bookcase|shelf|cabinet|desk|tv|drawer/i.test(it.type);
    commitAdded(placeInRoom(piece, wallMount), `${it.name} · ${it.type}`);
  };

  const pickIkea = (it: CatalogItem) => {
    if (!onPickSpot) return addIkea(it);
    const { position: _p, rotation: _r, ...piece } = furnitureFromCatalog(it, { x: 0, y: 0 });
    void _p;
    void _r;
    setQuickOpen(false);
    setQuery('');
    onPickSpot({ kind: 'add', piece, wallMount: false, displayName: `${it.name} · ${it.type}` });
  };

  const selectedFurniture = target?.kind === 'furniture' ? furniture.find((f) => f.id === target.id) ?? null : null;
  const selectedEditable = selectedFurniture && editableIds.has(selectedFurniture.id) ? selectedFurniture : null;
  const value = target ? targetKey(target) : '';
  const item = target?.kind === 'furniture' ? report?.items.find((i) => i.id === target.id) : undefined;
  const slots = target?.kind === 'furniture' ? target.slots : 'main';
  const walls = useScene((s) => s.scene.walls);
  const rooms = useScene((s) => s.scene.rooms);
  const byRoom = useMemo(() => furnitureByRoom({ walls, rooms, furniture }), [walls, rooms, furniture]);
  const statusMsg = placeStatus ?? addedNote;
  return (
    <>
      <div className="studio-field">
        <span className="refstudio-target-head">
          <span>{tr('ref.bindTo')}</span>
          <span className="refstudio-target-btns">
            {selectedEditable && onAdjustIn3d && (
              <button
                type="button"
                className="small-btn"
                title={tr('ref.adjust.open3dTitle')}
                onClick={() => onAdjustIn3d(selectedEditable.id)}
              >
                {tr('ref.adjust.open3d')}
              </button>
            )}
            {selectedEditable && onPickSpot && (
              <button
                type="button"
                className="small-btn"
                title={tr('ref.moveTargetTitle')}
                onClick={() =>
                  onPickSpot({
                    kind: 'move',
                    id: selectedEditable.id,
                    dims: selectedEditable.dims,
                    wallMount: isWallMountedFurniture(selectedEditable),
                    defaultElevation: selectedEditable.elevation,
                    displayName: itemName(selectedEditable),
                  })
                }
              >
                {tr('ref.moveTarget')}
              </button>
            )}
            <button
              type="button"
              className={`small-btn${quickOpen ? ' on' : ''}`}
              title={tr('ref.quickAddTitle')}
              onClick={() => setQuickOpen((v) => !v)}
            >
              {quickOpen ? tr('ref.quickAddClose') : tr('ref.quickAdd')}
            </button>
          </span>
        </span>
        <select aria-label={tr('ref.bindTo')} value={value} onChange={(e) => {
          const v = e.target.value;
          if (!v) return onChange(null);
          if (v === 'floor' || v === 'walls') return onChange({ kind: v });
          onChange({ kind: 'furniture', id: v.slice(2), slots: 'main' });
        }}>
          <option value="">{tr('ref.chooseTarget')}</option>
          <optgroup label={tr('ref.roomSurfaces')}>
            <option value="floor">{tr('ref.floor')}</option>
            <option value="walls">{tr('ref.allWalls')}</option>
          </optgroup>
          {byRoom.map((g) => g.items.length > 0 && (
            <optgroup key={g.id} label={g.label}>
              {g.items.map((f) => <option key={f.id} value={`f:${f.id}`}>{itemName(f)} · {f.type}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      {quickOpen && (
        <div className="refstudio-quickadd">
          <input
            type="search"
            className="refstudio-input"
            autoFocus
            value={query}
            placeholder={tr('ref.quickAddSearch')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setQuickOpen(false);
              }
            }}
          />
          <div className="refstudio-quickadd-list">
            {auto && label && <div className="muted small refstudio-quickadd-for">{tr('ref.quickAddFor', { label: LABEL_TEXT[label] })}</div>}
            {builtinHits.length > 0 && (
              <>
                <div className="refstudio-quickadd-group">{tr('ref.quickAddBuiltin')}</div>
                {builtinHits.map((a) => (
                  <div key={a.id} className="refstudio-quickadd-row" onClick={() => (onPickSpot ? pickBuiltin(a) : addBuiltin(a))}>
                    <span className="refstudio-quickadd-ico"><ApplianceIcon kind={a.kind} /></span>
                    <span className="refstudio-quickadd-info">
                      <b>{applianceName(a)}</b>
                      <small>{tr(`appGroup.${a.group}`)} · {Math.round(a.dims.width * 100)}×{Math.round(a.dims.depth * 100)}×{Math.round(a.dims.height * 100)} cm</small>
                    </span>
                    <span className="refstudio-quickadd-btns">
                      {onPickSpot && (
                        <button type="button" className="small-btn" title={tr('ref.quickAddPickTitle')} onClick={(e) => { e.stopPropagation(); pickBuiltin(a); }}>
                          {tr('ref.quickAddPick')}
                        </button>
                      )}
                      <button type="button" className="small-btn" onClick={(e) => { e.stopPropagation(); addBuiltin(a); }}>{tr('ref.quickAddBtn')}</button>
                    </span>
                  </div>
                ))}
              </>
            )}
            {ikeaHits.length > 0 && (
              <>
                <div className="refstudio-quickadd-group">{tr('ref.quickAddIkea')}</div>
                {ikeaHits.map((it) => (
                  <div key={it.id} className="refstudio-quickadd-row" onClick={() => (onPickSpot ? pickIkea(it) : addIkea(it))}>
                    <IkeaThumb item={it} />
                    <span className="refstudio-quickadd-info">
                      <b>{it.name}</b>
                      <small>{it.variant || it.type} · {Math.round(it.dims.width * 100)}×{Math.round(it.dims.depth * 100)}×{Math.round(it.dims.height * 100)} cm</small>
                    </span>
                    <span className="refstudio-quickadd-btns">
                      {onPickSpot && (
                        <button type="button" className="small-btn" title={tr('ref.quickAddPickTitle')} onClick={(e) => { e.stopPropagation(); pickIkea(it); }}>
                          {tr('ref.quickAddPick')}
                        </button>
                      )}
                      <button type="button" className="small-btn" onClick={(e) => { e.stopPropagation(); addIkea(it); }}>{tr('ref.quickAddBtn')}</button>
                    </span>
                  </div>
                ))}
              </>
            )}
            {builtinHits.length === 0 && ikeaHits.length === 0 && (
              <div className="muted small refstudio-quickadd-empty">{tr('ref.quickAddEmpty')}</div>
            )}
          </div>
        </div>
      )}
      {statusMsg && (
        <div className="refstudio-ai-status ok refstudio-status-row" role="status">
          <span>{statusMsg}</span>
          {selectedEditable && onAdjustIn3d && (
            <button type="button" className="small-btn" onClick={() => onAdjustIn3d(selectedEditable.id)}>
              {tr('ref.adjust.open3d')}
            </button>
          )}
        </div>
      )}
      {target?.kind === 'furniture' && (
        <label className="studio-field">
          <span>{tr('ref.part')}</span>
          <select value={Array.isArray(slots) ? `s${slots[0]}` : slots} onChange={(e) => {
            const v = e.target.value;
            onChange({ ...target, slots: v === 'main' || v === 'top' ? v : [Number(v.slice(1))] });
          }}>
            <option value="main">{tr('ref.part.main')}</option>
            <option value="top">{tr('ref.part.top')}</option>
            {item?.slots.map((s) => <option key={s.index} value={`s${s.index}`}>{tr('ref.partN', { n: s.index + 1, pct: Math.round(s.areaShare * 100) })}{s.topSlab ? tr('ref.topSuffix') : ''}</option>)}
          </select>
        </label>
      )}
    </>
  );
}

function segmentsFromMap(map: Uint8Array, segs: { label: string; region: string | null; score: number; index: number; area: number }[]): Segment[] {
  return segs.map((s) => {
    const mask = new Uint8Array(map.length);
    for (let i = 0; i < map.length; i++) if (map[i] === s.index) mask[i] = 1;
    return { label: s.label, region: s.region as RegionLabel | null, score: s.score, mask, area: s.area };
  });
}

/** a list in the UI language: 甲、乙 or a, b */
const joinList = (items: string[]) => (items.length ? items.reduce((a, b) => tr('ref.list', { a, b })) : '');

function progressText(what: string, p: Progress) {
  if (p.status === 'running') {
    if (p.device) return tr('ref.progress.runningDevice', { what, device: p.device === 'webgpu' ? 'WebGPU' : 'WASM' });
    return tr('ref.progress.running', { what });
  }
  if (p.status === 'fallback') return tr('ref.progress.fallback', { what });
  if (p.progress != null && p.file) return tr('ref.progress.download', { what, file: p.file.split('/').pop() ?? '', pct: Math.round(p.progress) });
  return tr('ref.progress.loading', { what });
}

function kelvinCss(k: number) {
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

/** object URLs of small thumbnails, per photo */
function useThumbs(photos: ReferencePhoto[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    (async () => {
      const next: Record<string, string> = { ...urls };
      let changed = false;
      for (const p of photos) {
        if (next[p.id]) continue;
        try {
          const px = await photoPixels(p);
          const c = new OffscreenCanvas(px.width, px.height);
          c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
          next[p.id] = URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 }));
          changed = true;
        } catch {
          /* missing on this machine */
        }
      }
      if (alive && changed) setUrls(next);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos]);
  return urls;
}

type PanelTab = 'bind' | 'light' | 'ai' | 'export';
/** the right panel's tabs, along its bottom edge */
const PANEL_TABS: PanelTab[] = ['bind', 'light', 'ai', 'export'];

/** pieces added from the studio, kept while the page is open so 移除 still works after reopening it */
let addedThisSession: AddedPiece[] = [];

/** the IKEA catalogue, loaded if it is not yet */
async function catalogItems(): Promise<CatalogItem[]> {
  const st = useCatalog.getState();
  if (st.status === 'ready') return st.items;
  if (st.status !== 'loading') await st.load();
  await new Promise<void>((resolve) => {
    if (useCatalog.getState().status !== 'loading') return resolve();
    const off = useCatalog.subscribe((s) => {
      if (s.status !== 'loading') {
        off();
        resolve();
      }
    });
  });
  return useCatalog.getState().items;
}
