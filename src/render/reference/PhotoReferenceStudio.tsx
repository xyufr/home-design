import { useEffect, useMemo, useRef, useState } from 'react';
import { kv } from '../../lib/db';
import { useScene } from '../../store/sceneStore';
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
import { BAR_STOOL_CLASS, looksLikeBarStool, markBarStools, recogniseMaterial, SEG_MODELS, segmentPhoto, type Progress, type Segment } from './segment';
import { addPhoto, analysisSize, blobPixels, loadMask, loadSegmentation, loadSource, photoPixels, saveMask, saveSegmentation, saveSource, type SourceRenderMeta } from './storage';
import { useReference } from './store';
import { MissingFurniture, type AddedPiece } from './MissingFurniture';
import { catalogMatches, missingGroups } from './catalogMatch';
import { photoRoom, placePieces, type PlaceRequest } from './autoPlace';
import { useCatalog } from '../../store/catalogStore';
import { loadLocalIndex, type CatalogItem } from '../../lib/catalog';
import { furnitureFromCatalog } from '../../lib/furnitureFactory';
import { getLiveView } from '../../lib/exportGlb';
import { furnitureKind, labelOfTarget, suggestTargets, targetKey, targetName } from './targets';
import { LABEL_COLOR, LABEL_TEXT, type Binding, type BindingTarget, type LightPatch, type ReferencePhoto, type ReferenceState, type RegionLabel } from './types';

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

/** an AI-recognised region and the scene items it fits */
type Suggestion = { region: RegionLabel; name: string; mask: Mask; targets: BindingTarget[]; on: boolean };

/** the photo's light, to fold into the same undo step as the AI bindings */
type PhotoLight = { apply: (s: ReferenceState) => ReferenceState; note: string };

/** a target down to its part: the same item's body and top are bound separately */
const slotKey = (t: BindingTarget) => `${targetKey(t)}|${t.kind === 'furniture' ? JSON.stringify(t.slots) : ''}`;
const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'rect', label: '矩形', hint: '拖出一个矩形区域' },
  { id: 'polygon', label: '多边形', hint: '逐点单击，双击或回到起点闭合' },
  { id: 'brush', label: '画笔', hint: '按住拖动涂抹（Alt 擦除）' },
  { id: 'wand', label: '魔棒', hint: '单击按颜色选取相连区域（Shift 加选）' },
  { id: 'grabcut', label: '智能抠图', hint: '框住家具，OpenCV GrabCut 自动分离前景（首次需下载约 9 MB）' },
  { id: 'light', label: '光源点', hint: '单击照片中的窗户或光源位置，修正光照方向' },
];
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
  onReloadScene: () => void;
}

const download = (blob: Blob, name: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

export default function PhotoReferenceStudio({ engine, report, samples, getLight, onClose, onCompare, onAiResult, onError, onReloadScene }: PhotoReferenceProps) {
  const ref = useReference((s) => s.state);
  const canUndo = useReference((s) => s.past.length > 0);
  const canRedo = useReference((s) => s.future.length > 0);
  const { change, undo, redo, resetAll } = useReference.getState();
  const scene = useScene((s) => s.scene);
  const [view, setView] = useState<{ kind: 'photo'; id: string } | { kind: 'source' } | null>(null);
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
  const [showSegments, setShowSegments] = useState(true);
  /** the binding singled out on the photo by 查看 */
  const [focusId, setFocusId] = useState<string | null>(null);
  const [showBindings, setShowBindings] = useState(() => localStorage.getItem('ref-show-bindings') !== '0');
  const [suggest, setSuggest] = useState<Suggestion[]>([]);
  const [autoBind, setAutoBind] = useState(() => localStorage.getItem('ref-auto-bind') !== '0');
  const [autoNote, setAutoNote] = useState<string | null>(null);
  const [lightNote, setLightNote] = useState<string | null>(null);
  /** the AI run in progress (shown next to its button), and how the last one ended */
  const [aiRun, setAiRun] = useState<{ started: number; step: string } | null>(null);
  const [aiResult, setAiResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!aiRun) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [aiRun]);
  const [autoLight, setAutoLight] = useState(() => localStorage.getItem('ref-auto-light') !== '0');
  const [panelTab, setPanelTab] = useState<PanelTab>(() => (PANEL_TABS.find((t) => t.id === localStorage.getItem('ref-panel-tab'))?.id ?? 'bind'));
  const choosePanelTab = (t: PanelTab) => {
    setPanelTab(t);
    localStorage.setItem('ref-panel-tab', t);
  };
  const [autoAdd, setAutoAdd] = useState(() => localStorage.getItem('ref-auto-add') !== '0');
  /** pieces added to the scene from this studio (by hand or after recognition), for 移除 */
  const [added, setAddedState] = useState<AddedPiece[]>(() => addedThisSession);
  const setAdded = (fn: (l: AddedPiece[]) => AddedPiece[]) => setAddedState((l) => (addedThisSession = fn(l)));
  const [library, setLibrary] = useState<LibraryMaterial[]>([]);
  const [source, setSource] = useState<{ url: string; meta: SourceRenderMeta; id: Pixels | null } | null>(null);
  const [exportSize, setExportSize] = useState(EXPORT_SIZES[0].id);
  const [comfy, setComfy] = useState<ComfyOptions>(() => defaultComfyOptions([]));
  const [server, setServer] = useState('http://127.0.0.1:8188');
  const [comfyStatus, setComfyStatus] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const brushing = useRef<{ x: number; y: number; erase: boolean } | null>(null);

  const photo = view?.kind === 'photo' ? ref.photos.find((p) => p.id === view.id) ?? null : null;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // first photo shown by default
  useEffect(() => {
    if (!view && ref.photos.length) setView({ kind: 'photo', id: ref.photos[0].id });
    if (view?.kind === 'photo' && !ref.photos.some((p) => p.id === view.id)) setView(ref.photos[0] ? { kind: 'photo', id: ref.photos[0].id } : null);
  }, [ref.photos, view]);

  // load the shown image
  useEffect(() => {
    let alive = true;
    setDraft(null);
    setPoly([]);
    setSegments([]);
    setSuggest([]);
    setAiResult(null);
    setAutoNote(null);
    (async () => {
      if (view?.kind === 'photo' && photo) {
        const px = await photoPixels(photo);
        if (!alive) return;
        setPixels(px);
        setBitmap(await createImageBitmap(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height)));
        const seg = await loadSegmentation(photo.id, segModel);
        if (alive && seg) setSegments(markBarStools(segmentsFromMap(seg.labelMap, seg.segments), seg.width));
      } else if (view?.kind === 'source' && source) {
        const blob = await (await fetch(source.url)).blob();
        const px = await blobPixels(blob);
        if (!alive) return;
        setPixels(px);
        setBitmap(await createImageBitmap(blob));
        setTool('pick');
      } else {
        setPixels(null);
        setBitmap(null);
      }
    })().catch((e) => onError(String((e as Error).message ?? e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.kind, view?.kind === 'photo' ? view.id : '', source?.url, segModel]);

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
    setTarget(suggestTargets(l, scene.furniture)[0] ?? null);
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
    if (focus && focusMask) {
      dimOutside(ctx, focusMask, 0.62);
      paintMask(ctx, focusMask, LABEL_COLOR[focus.label], 0.22);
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
  }, [bitmap, pixels, segments, showSegments, showBindings, ref.bindings, ref.light, masks, draft, drag, poly, view, photo, focusId]);

  const at = (e: React.PointerEvent | React.MouseEvent): [number, number] => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
  };

  // ------------------------------------------------------------------ tools
  const onDown = async (e: React.PointerEvent) => {
    if (!pixels || busy) return;
    const [x, y] = at(e);
    if (view?.kind === 'source') return pickOnSource(x, y);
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
      setBusy('OpenCV GrabCut 分离前景…');
      try {
        const box: [number, number, number, number] = [Math.round(Math.min(d.x0, d.x1)), Math.round(Math.min(d.y0, d.y1)), Math.round(Math.max(d.x0, d.x1)), Math.round(Math.max(d.y0, d.y1))];
        const m = await grabCut(pixels, box, draft ?? undefined);
        if (!maskArea(m)) throw new Error('没有分离出前景，请框得更贴近家具');
        setDraftSource('grabcut');
        setDraft(m);
      } catch (e) {
        onError(`智能抠图失败：${(e as Error).message}`);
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
  const pickOnSource = (x: number, y: number) => {
    if (!source?.id || !pixels) return onError('Source Render 没有对象 ID 图，请重新生成');
    const id = source.id;
    const sx = Math.min(id.width - 1, Math.floor((x / pixels.width) * id.width));
    const sy = Math.min(id.height - 1, Math.floor((y / pixels.height) * id.height));
    const i = 4 * (sy * id.width + sx);
    const c = [id.data[i], id.data[i + 1], id.data[i + 2]];
    const hit = source.meta.legend.find((l) => Math.abs(l.color[0] - c[0]) <= 2 && Math.abs(l.color[1] - c[1]) <= 2 && Math.abs(l.color[2] - c[2]) <= 2);
    if (!hit) return;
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
    setBusy('保存照片到本机 IndexedDB…');
    try {
      const added: ReferencePhoto[] = [];
      for (const f of Array.from(files)) if (f.type.startsWith('image/')) added.push(await addPhoto(f));
      change((s) => ({ ...s, photos: [...s.photos, ...added] }));
      if (added[0]) setView({ kind: 'photo', id: added[0].id });
    } catch (e) {
      onError(`照片读取失败：${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const removePhoto = (id: string) => change((s) => ({ ...s, photos: s.photos.filter((p) => p.id !== id), bindings: s.bindings.filter((b) => b.photoId !== id), light: s.light?.photoId === id ? null : s.light }));

  const takeSource = async () => {
    if (!engine) return;
    setBusy('生成 Source Render…');
    try {
      await engine.waitForImage(60_000);
      const png = await engine.capture();
      const bmp = await createImageBitmap(png);
      const w = bmp.width;
      const h = bmp.height;
      bmp.close();
      const passes = await engine.renderPasses(w, h, ['id']);
      const idPng = new Blob([(await floatToPng(passes.id, w, h, passes.bottomUp, (r, g, b, a) => (a > 0 ? [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b), 1] : [0, 0, 0, 1]))) as BlobPart], { type: 'image/png' });
      const meta: SourceRenderMeta = { width: w, height: h, camera: { matrix: engine.camera.matrixWorld.toArray(), fov: engine.camera.fov, azimuth: engine.cameraAzimuth }, takenAt: Date.now(), legend: passes.legend };
      await saveSource(scene.id, png, idPng, meta);
      if (source) URL.revokeObjectURL(source.url);
      setSource({ url: URL.createObjectURL(png), meta, id: await blobPixels(idPng) });
      setView({ kind: 'source' });
    } catch (e) {
      onError(`Source Render 失败：${(e as Error).message}`);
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
    setBusy('提取颜色、纹理与材质特征…');
    try {
      const b = await makeBinding(photo, pixels, draft, label, target, draftSource);
      if (!b) throw new Error('区域太小或全部是高光 / 阴影');
      setMasks((m) => new Map(m).set(b.maskKey, draft));
      change((s) => ({ ...s, bindings: [...s.bindings, b] }));
      setDraft(null);
      setPicked(null);
    } catch (e) {
      onError(`绑定失败：${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const updateBinding = (id: string, patch: Partial<Binding>, merge?: string) => change((s) => ({ ...s, bindings: s.bindings.map((b) => (b.id === id ? { ...b, ...patch } : b)) }), merge ? { merge } : undefined);

  const aiMaterial = async (b: Binding) => {
    const p = ref.photos.find((x) => x.id === b.photoId);
    if (!p) return;
    setBusy('AI 材质识别（CLIP，首次需下载模型）…');
    try {
      const px = await photoPixels(p);
      const size = analysisSize(p);
      const m = masks.get(b.maskKey) ?? (await loadMask(b.maskKey, size.width, size.height));
      if (!m) throw new Error('区域蒙版丢失');
      const box = maskBox(m.data, m.width, m.height)!;
      const ai = await recogniseMaterial(px, m.data, box, (pr) => setBusy(progressText('AI 材质识别', pr)));
      const guess = guessMaterial(b.features, b.label, ai);
      const candidates = matchLibrary(b.features, guess, library, await libraryStats());
      updateBinding(b.id, { guess, candidates, ...(b.manual ? {} : { materialId: candidates[0]?.id ?? b.materialId }) });
    } catch (e) {
      onError(`AI 材质识别失败：${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  // ------------------------------------------------------------------ AI segmentation (phase 2)
  const runSegmentation = async () => {
    if (!photo || !pixels) return;
    const model = SEG_MODELS.find((m) => m.id === segModel)!;
    const started = performance.now();
    const step = (text: string) => {
      setBusy(text);
      setAiRun({ started, step: text });
    };
    step(`AI 识别中（${model.label}）…`);
    setAiResult(null);
    try {
      const res = await segmentPhoto(pixels, model, (p) => step(progressText('AI 识别', p)));
      const usable = res.segments.filter((x) => x.region);
      const kinds = [...new Set(usable.map((x) => LABEL_TEXT[x.region!]))];
      const how = `${res.device === 'webgpu' ? 'WebGPU' : 'WASM'} · ${Math.round((performance.now() - started) / 1000)} 秒`;
      setAiResult(
        usable.length
          ? { ok: true, text: `识别到 ${usable.length} 个区域：${kinds.join('、')}（${how}）${kinds.includes(LABEL_TEXT.sofa) ? '' : '。没有识别到沙发：可用矩形或智能抠图手动选出'}` }
          : { ok: false, text: `没有识别到沙发、地板、墙壁等可用区域（${how}）。可换「SegFormer」模型重试，或用左侧工具手动选区` },
      );
      const segs = markBarStools(res.segments, pixels.width);
      // a chair with no counter recognised behind it: CLIP looks at it with its surroundings
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (s.region !== 'chair' || s.label === BAR_STOOL_CLASS || s.area < pixels.width * pixels.height * 0.004) continue;
        try {
          if (await looksLikeBarStool(pixels, s.mask, (p) => step(progressText('判断椅子类型', p)))) segs[i] = { ...s, label: BAR_STOOL_CLASS };
        } catch {
          // without CLIP the chair stays a chair
        }
      }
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
      const msg = `AI 识别失败：${(e as Error).message}`;
      setAiResult({ ok: false, text: msg });
      onError(msg);
    } finally {
      setBusy(null);
      setAiRun(null);
    }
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
    const groups = missingGroups(segs, pixels, st.furniture);
    if (!groups.length) return null;
    setBusy('从家具库挑选照片里有、场景里没有的家具…');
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
    const targets = [...ref.bindings.filter((b) => b.photoId === photo.id && (b.source !== 'ai' || b.manual)).map((b) => b.target), ...segs.flatMap((s) => (s.region ? suggestTargets(s.region, st.furniture, s.label) : []))];
    const pieces = placePieces(st, requests, photoRoom(st, targets));
    if (!pieces.length) return '照片里有、场景里没有的家具找不到空位，未自动添加（可在下方手动加入）';
    const ids = useScene.getState().addFurnitureBatch(pieces);
    const label = (f: (typeof pieces)[number]) => `${f.name} ${f.type}`;
    setAdded((l) => [...l, ...ids.map((id, i) => ({ id, label: label(pieces[i]) }))]);
    for (const f of pieces) {
      const n = label(f);
      if (!names.includes(n)) names.push(n);
    }
    void reloadWhenLoaded(ids);
    return `已自动添加 ${pieces.length} 件：${names.join('、')}（编辑器里 Ctrl+Z 一步撤销，或在下方逐个移除）`;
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
      const g = groups.get(key) ?? { region: s.region, name: kind?.name ?? (bar ? '吧台凳' : LABEL_TEXT[s.region]), cls: s.label, mask: emptyMask(pixels.width, pixels.height) };
      for (let i = 0; i < s.mask.length; i++) if (s.mask[i]) g.mask.data[i] = 255;
      groups.set(key, g);
    }
    const out: typeof suggest = [];
    const taken = new Set(ref.bindings.filter((b) => b.photoId === photo?.id).map((b) => slotKey(b.target)));
    for (const { region, name, cls, mask } of groups.values()) {
      // the store, not the render's copy: pieces may have just been added
      const targets = suggestTargets(region, useScene.getState().scene.furniture, cls);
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
    setBusy('按 AI 识别结果绑定…');
    try {
      const made: Binding[] = [];
      // a new recognition run replaces the photo's earlier AI bindings; ones made or edited by hand stay
      const stale = (b: Binding) => auto && b.photoId === photo.id && b.source === 'ai' && !b.manual;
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
        const parts = [made.length ? `已自动绑定 ${made.length} 项${replaced ? `（替换了上次识别的 ${replaced} 项）` : ''}` : replaced ? `已移除上次识别的 ${replaced} 项绑定` : '没有新的绑定（照片中的对象都已绑定）'];
        if (light) parts.push(light.note);
        if (made.length || replaced || light) parts.push('撤销可一次取消');
        if (pre) parts.unshift(pre);
        if (missing.length) parts.push(`场景中没有对应对象：${missing.join('、')}`);
        setAutoNote(parts.join('；'));
      }
    } catch (e) {
      onError(`绑定失败：${(e as Error).message}`);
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
      setLightNote('渲染已经是这张照片的光照，无需再次应用。（改动渲染设置里的光照后，可再点此恢复照片光照）');
      return;
    }
    change((s) => ({ ...s, lightApplied: { patch, before: s.lightApplied?.before ?? current } }));
    setLightNote(`已应用到渲染：太阳方位 ${patch.sunAzimuth}° · 高度 ${patch.sunElevation}° · ${patch.whiteBalance} K（撤销可还原）`);
  };
  /** after AI recognition: estimate the current photo's light, ready to apply (the original light is kept for 恢复原始光照) */
  const photoLight = async (): Promise<PhotoLight | null> => {
    if (!photo || !pixels || !engine) return null;
    const est = estimateLight(pixels, photo.id);
    const { patch, current } = await patchFor(est);
    return {
      apply: (s) => ({ ...s, light: est, lightApplied: { patch, before: s.lightApplied?.before ?? current } }),
      note: `已应用照片光照（太阳方位 ${patch.sunAzimuth}° · 高度 ${patch.sunElevation}° · ${patch.whiteBalance} K）`,
    };
  };

  // ------------------------------------------------------------------ export (phase 3)
  const size = EXPORT_SIZES.find((s) => s.id === exportSize)!;
  const runExport = async (kind: 'maps' | 'comfy' | 'send') => {
    if (!engine) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const name = scene.name.replace(/[^\w一-鿿-]+/g, '_') || 'room';
    try {
      setBusy('渲染控制图…');
      const maps = await controlMaps(engine, size.w, size.h, samples, (f, step) => setBusy(`渲染控制图 · ${step} ${Math.round(f * 100)}%`), ctrl.signal);
      if (kind === 'maps') return download(await controlMapsZip(maps, scene.name), `${name}-control-maps-${size.id}.zip`);
      setBusy('打包 ComfyUI 工作流…');
      const bundle = await comfyBundle(maps, ref.photos, { ...comfy, width: comfy.width, height: comfy.height }, scene.name);
      if (kind === 'comfy') return download(bundle.zip, `${name}-comfyui-${comfy.preset}.zip`);
      await kv.set('comfy-server', server);
      const result = await runOnComfy(server, bundle.files, bundle.workflow, (s) => setComfyStatus(s), ctrl.signal);
      setComfyStatus('完成：已在渲染画面左侧显示（仅预览，不修改场景）');
      download(result, `${name}-ai-photoreal.png`);
      onAiResult(result, 'AI 实拍化（仅预览）');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        const msg = (e as Error).message;
        onError(kind === 'send' && /fetch|network|Failed/i.test(msg) ? `连接 ComfyUI 失败：请确认已用 --enable-cors-header 启动，地址 ${server}` : `导出失败：${msg}`);
        if (kind === 'send') setComfyStatus(null);
      }
    } finally {
      abortRef.current = null;
      setBusy(null);
    }
  };

  // keyboard: undo / redo, Esc closes the polygon or the studio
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
        else if (poly.length) setPoly([]);
        else if (draft) setDraft(null);
        else onClose();
      } else if (e.key === 'Enter' && poly.length >= 3) closePolygon();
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
        <strong>Photo Reference Studio</strong>
        <span className="muted small">真实参考照片 → 材质与自然光增强 · 全部在本机浏览器完成</span>
        <div className="spacer" />
        <button onClick={undo} disabled={!canUndo} title="撤销（Ctrl+Z）">↶ 撤销</button>
        <button onClick={redo} disabled={!canRedo} title="恢复（Ctrl+Shift+Z）">↷ 重做</button>
        <label className="check" title="关闭后渲染使用材质引擎的原始结果（绑定保留）">
          <input type="checkbox" checked={ref.enabled} onChange={(e) => change((s) => ({ ...s, enabled: e.target.checked }))} />参考增强
        </label>
        <button onClick={onCompare} disabled={!ref.bindings.length && !ref.lightApplied} title="先渲染原始材质与光照，再与参考增强后的画面左右对比">原始 vs 增强对比</button>
        <button onClick={onClose} title="Esc">返回渲染</button>
      </header>

      <div className="refstudio-body">
        <aside className="refstudio-photos">
          <h3>参考照片</h3>
          <label className="btn studio-file">
            上传照片…
            <input type="file" accept="image/*" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
          </label>
          <div className="muted small">照片只保存在本机 IndexedDB。</div>
          {ref.photos.map((p) => (
            <div key={p.id} className={`refstudio-thumb${view?.kind === 'photo' && view.id === p.id ? ' active' : ''}`} onClick={() => setView({ kind: 'photo', id: p.id })}>
              {thumbs[p.id] ? <img src={thumbs[p.id]} alt="" /> : <div className="ph" />}
              <span title={p.name}>{p.name}</span>
              <span className="muted">{ref.bindings.filter((b) => b.photoId === p.id).length} 个绑定</span>
              <button className="small-btn" title="移除照片及其绑定（可撤销）" onClick={(e) => { e.stopPropagation(); removePhoto(p.id); }}>×</button>
            </div>
          ))}
          <h3 style={{ marginTop: 12 }}>Source Render</h3>
          <button onClick={takeSource} disabled={!engine || !!busy} title="把渲染工作室当前视角的 3D 场景存为 Source Render，并生成对象 ID 图用于点选家具">用当前 3D 视角生成</button>
          {source && (
            <div className={`refstudio-thumb${view?.kind === 'source' ? ' active' : ''}`} onClick={() => setView({ kind: 'source' })}>
              <img src={source.url} alt="" />
              <span>当前场景</span>
              <span className="muted">{new Date(source.meta.takenAt).toLocaleTimeString()} · 点选家具</span>
            </div>
          )}
        </aside>

        <main className="refstudio-canvas">
          {view?.kind === 'photo' && (
            <div className="refstudio-tools">
              <div className="seg studio-seg">
                {TOOLS.map((t) => (
                  <button key={t.id} className={tool === t.id ? 'active' : ''} title={t.hint} onClick={() => { setTool(t.id); setPoly([]); }}>{t.label}</button>
                ))}
              </div>
              {tool === 'brush' && <label className="small">笔刷 <input type="range" min={3} max={60} value={brush} onChange={(e) => setBrush(+e.target.value)} /></label>}
              {tool === 'wand' && <label className="small">容差 <input type="range" min={4} max={40} value={tolerance} onChange={(e) => setTolerance(+e.target.value)} /></label>}
              {poly.length >= 3 && <button className="small-btn" onClick={closePolygon}>闭合多边形</button>}
              {(draft || poly.length > 0) && <button className="small-btn" onClick={() => { setDraft(null); setPoly([]); }}>清除选区</button>}
              <label className="check small"><input type="checkbox" checked={showSegments} onChange={(e) => setShowSegments(e.target.checked)} />显示 AI 分割</label>
              <label className="check small" title="在照片上显示已绑定的区域；隐藏只影响显示，绑定和渲染效果不变">
                <input type="checkbox" checked={showBindings} onChange={(e) => { setShowBindings(e.target.checked); localStorage.setItem('ref-show-bindings', e.target.checked ? '1' : '0'); }} />
                显示已绑定区域
              </label>
            </div>
          )}
          {view?.kind === 'source' && <div className="refstudio-tools muted small">单击 Source Render 上的家具、地板或墙体，把它设为绑定目标{picked ? `（已选：${picked}）` : ''}</div>}
          <div className="refstudio-stage">
            {pixels ? (
              <canvas
                ref={canvasRef}
                className={`tool-${view?.kind === 'source' ? 'pick' : tool}`}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onDoubleClick={() => tool === 'polygon' && closePolygon()}
              />
            ) : (
              <div className="refstudio-empty">
                <p>上传一张或多张真实室内照片（客厅、开放式厨房…），</p>
                <p>框选沙发、地板、墙面、橱柜、台面，绑定到场景中的家具。</p>
              </div>
            )}
          </div>
          {busy && <div className="refstudio-busy">{busy}{abortRef.current && <button className="small-btn" onClick={() => abortRef.current?.abort()}>取消</button>}</div>}
        </main>

        <aside className="studio-panel refstudio-panel">
          <div className="refstudio-tabbody">
            {panelTab === 'bind' && (
              <>
              {view?.kind === 'photo' && (
                <section>
                  <h3>选区 → 绑定</h3>
                  <div className="muted small">{draft ? `选区 ${draftArea.toLocaleString()} 像素（${Math.round((draftArea / (pixels ? pixels.width * pixels.height : 1)) * 100)}%）` : '用左侧工具在照片上选出一个区域'}</div>
                  <label className="studio-field">
                    <span>区域类型</span>
                    <select value={label} onChange={(e) => chooseLabel(e.target.value as RegionLabel)}>
                      {LABELS.map((l) => <option key={l} value={l}>{LABEL_TEXT[l]}</option>)}
                    </select>
                  </label>
                  <TargetPicker target={target} onChange={chooseTarget} report={report} />
                  {picked && <div className="muted small">已在 Source Render 上点选：{picked}</div>}
                  <button className="primary" disabled={!draft || !target || !!busy || !library.length} onClick={bindDraft}>提取特征并绑定</button>
                </section>
              )}

              <section>
                <h3>绑定（{photoBindings.length}）</h3>
                {!photoBindings.length && <div className="muted small">还没有绑定。选区绑定后，渲染中对应家具的颜色、Normal、Roughness、Metalness、Sheen、Clearcoat 会向照片靠拢；几何、尺寸与位置不变。</div>}
                <div className="refstudio-bindings">
                  {photoBindings.map((b) => (
                    <div key={b.id} className={`refstudio-binding${b.enabled ? '' : ' off'}${focusId === b.id ? ' focused' : ''}`}>
                      <div className="row1">
                        <i className="sw" style={{ background: b.features.observedHex }} title={`照片中观察到的颜色 ${b.features.observedHex}`} />
                        <i className="sw" style={{ background: b.features.albedoHex }} title={`白平衡与曝光校正后的反照率 ${b.features.albedoHex}`} />
                        <b>{LABEL_TEXT[b.label]}</b>
                        <span className="muted" title={targetName(b.target, scene.furniture)}>→ {targetName(b.target, scene.furniture)}</span>
                      </div>
                      <div className="muted small">
                        {CLASS_LABEL[b.guess.cls]} {Math.round(b.guess.confidence * 100)}% · {b.guess.reason}
                        <br />
                        粗糙度 {b.features.roughness.toFixed(2)} · 金属 {b.features.metalness.toFixed(2)} · 纹理方向 {Math.round(b.features.directionality * 100)}% · 对比 {b.features.fineContrast.toFixed(2)}
                        {b.features.palette.length > 1 && (
                          <span className="pal">{b.features.palette.map((p) => <i key={p.hex} style={{ background: p.hex, flex: p.share }} />)}</span>
                        )}
                      </div>
                      <label className="studio-field">
                        <span>CC0 PBR 材质 <b className="muted">{b.manual ? '手动' : `匹配 ${Math.round((b.candidates[0]?.score ?? 0) * 100)}`}</b></span>
                        <select value={b.materialId} onChange={(e) => updateBinding(b.id, { materialId: e.target.value, manual: true })}>
                          {b.candidates.length > 0 && (
                            <optgroup label="最佳匹配">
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
                      <div className="studio-row">
                        <label className="check small"><input type="checkbox" checked={b.enabled} onChange={(e) => updateBinding(b.id, { enabled: e.target.checked })} />启用</label>
                        <label className="check small" title="关闭则保留 IKEA 原有颜色，只增强纹理与光泽"><input type="checkbox" checked={b.transferColor} onChange={(e) => updateBinding(b.id, { transferColor: e.target.checked })} />迁移颜色</label>
                      </div>
                      <div className="studio-row">
                        <button className={`small-btn${focusId === b.id ? ' on' : ''}`} onClick={() => viewBinding(b)} title="在照片上单独高亮这个区域（其余部分变暗）">{focusId === b.id ? '取消查看' : '查看'}</button>
                        <button className="small-btn" disabled={!!busy} onClick={() => aiMaterial(b)} title="用 CLIP 零样本分类复核材质类型（浏览器端）">AI 复核材质</button>
                        <button className="small-btn" onClick={() => change((s) => ({ ...s, bindings: s.bindings.filter((x) => x.id !== b.id) }))} title="删除绑定（可撤销），恢复该家具原始材质">删除</button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3>增强</h3>
                <label className="studio-field">
                  <span>增强强度 <b className="mono">{ref.strength.toFixed(2)}</b></span>
                  <input type="range" min={0} max={1} step={0.05} value={ref.strength} onChange={(e) => change((s) => ({ ...s, strength: +e.target.value }), { merge: 'strength' })} />
                </label>
                <div className="refstudio-channels">
                  {(['color', 'normal', 'roughness', 'metalness', 'sheen', 'clearcoat'] as const).map((k) => (
                    <label key={k} className="check small">
                      <input type="checkbox" checked={ref.channels[k]} onChange={(e) => change((s) => ({ ...s, channels: { ...s.channels, [k]: e.target.checked } }))} />
                      {{ color: '颜色', normal: 'Normal', roughness: 'Roughness', metalness: 'Metalness', sheen: 'Sheen', clearcoat: 'Clearcoat' }[k]}
                    </label>
                  ))}
                </div>
                <button onClick={resetAll} disabled={!ref.bindings.length && !ref.lightApplied} title="删除全部绑定并恢复原始光照（可撤销）">恢复原始材质与光照</button>
              </section>

              <section>
                <h3>自然光估计</h3>
                <div className="studio-row">
                  <button onClick={estimate} disabled={!photo || !pixels} title="从当前照片估计光源方向、色温、曝光与阴影">估计光照</button>
                  <button onClick={() => setTool('light')} disabled={!photo} title="在照片中单击窗户或光源">点选光源</button>
                </div>
                {light && (
                  <dl className="refstudio-light">
                    <dt>来源</dt><dd>{ref.photos.find((p) => p.id === light.photoId)?.name ?? '—'}{light.manual ? '（手动光源点）' : ''}</dd>
                    <dt>方向</dt><dd>{light.imageAzimuth > 0 ? `右 ${light.imageAzimuth}°` : light.imageAzimuth < 0 ? `左 ${-light.imageAzimuth}°` : '正前方'} · 高度 {light.elevation}°</dd>
                    <dt>色温</dt><dd><i className="sw" style={{ background: kelvinCss(light.kelvin) }} /> {light.kelvin} K · 色调 {light.tint > 0 ? '偏绿' : light.tint < 0 ? '偏品红' : '中性'}</dd>
                    <dt>曝光</dt><dd>{light.exposureEV > 0 ? '+' : ''}{light.exposureEV} EV</dd>
                    <dt>阴影</dt><dd>{light.softness > 0.6 ? '柔和（阴天 / 漫射）' : light.softness > 0.3 ? '中等' : '硬朗（直射阳光）'} · 对比 {light.contrast}:1 · 光斑 {(light.sunPatches * 100).toFixed(1)}%</dd>
                    <dt>置信度</dt><dd>{Math.round(light.confidence * 100)}%</dd>
                  </dl>
                )}
                <div className="studio-row">
                  <button className="primary" onClick={applyLight} disabled={!light || !engine}>应用到渲染</button>
                  <button onClick={() => { change((s) => ({ ...s, lightApplied: null })); setLightNote('已恢复原始光照（撤销可再次应用）'); }} disabled={!ref.lightApplied}>恢复原始光照</button>
                </div>
                {lightNote && <div className="refstudio-ai-status ok" role="status">{lightNote}</div>}
                {ref.lightApplied && (
                  <div className="muted small">
                    已应用：太阳方位 {ref.lightApplied.patch.sunAzimuth}° · 高度 {ref.lightApplied.patch.sunElevation}° · 强度 {ref.lightApplied.patch.sunIntensity} · 白平衡 {ref.lightApplied.patch.whiteBalance} K · 曝光补偿 {ref.lightApplied.patch.exposureComp} EV · 阴影柔和度 {ref.lightApplied.patch.sunSoftness}°{engine && engine.windowAzimuths().length ? '（已对准最近的窗户）' : ''}
                  </div>
                )}
              </section>
              </>
            )}
            {panelTab === 'ai' && (
              <>
              {view?.kind === 'photo' && (
                <section>
                  <h3>AI 识别（浏览器端）</h3>
                  <label className="studio-field">
                    <span>分割模型</span>
                    <select value={segModel} onChange={(e) => setSegModel(e.target.value)}>
                      {SEG_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label} · {m.licence}</option>)}
                    </select>
                  </label>
                  <div className="muted small">{SEG_MODELS.find((m) => m.id === segModel)?.data}。Transformers.js + ONNX Runtime Web（WebGPU / WASM），首次运行下载模型并缓存。</div>
                  <button onClick={runSegmentation} disabled={!pixels || !!busy}>{aiRun ? '识别中…' : segments.length ? '重新识别' : '识别沙发、地板、墙壁、橱柜…'}</button>
                  {aiRun && (
                    <div className="refstudio-ai-status">
                      <span className="spinner" />
                      {aiRun.step} · 已用 {Math.round((performance.now() - aiRun.started) / 1000)} 秒
                      {/WASM/.test(aiRun.step) || (performance.now() - aiRun.started > 20000) ? <div className="muted">在 WASM（CPU）上识别较慢，可能需要 1–2 分钟，请稍候</div> : null}
                    </div>
                  )}
                  {!aiRun && aiResult && <div className={`refstudio-ai-status ${aiResult.ok ? 'ok' : 'fail'}`}>{aiResult.text}</div>}
                  {segments.length > 0 && (
                    <div className="refstudio-list">
                      {segments.slice(0, 14).map((s, i) => (
                        <div key={i} className="refstudio-seg" onClick={() => { if (!pixels) return; setDraft({ data: s.mask.map((v) => (v ? 255 : 0)), width: pixels.width, height: pixels.height }); setDraftSource('ai'); if (s.region) chooseLabel(s.region); }} title="设为选区">
                          <i style={{ background: s.region ? LABEL_COLOR[s.region] : '#888' }} />
                          <span>{s.region ? LABEL_TEXT[s.region] : '—'}</span>
                          <span className="muted">{s.label} · {Math.round((s.area / (pixels ? pixels.width * pixels.height : 1)) * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <label className="check small" title="识别完成后，把照片中识别出的沙发、地板、墙壁、橱柜等全部绑定到场景中对应的家具；只调整材质，不移动、删除或替换家具">
                    <input type="checkbox" checked={autoBind} onChange={(e) => { setAutoBind(e.target.checked); localStorage.setItem('ref-auto-bind', e.target.checked ? '1' : '0'); }} />
                    识别后自动绑定整张照片的家具
                  </label>
                  <label className="check small" title="识别完成后，从这张照片估计太阳方向、色温、曝光与阴影，并应用到渲染；「恢复原始光照」可还原">
                    <input type="checkbox" checked={autoLight} onChange={(e) => { setAutoLight(e.target.checked); localStorage.setItem('ref-auto-light', e.target.checked ? '1' : '0'); }} />
                    识别后自动应用照片光照
                  </label>
                  <label className="check small" title="照片里有、场景里没有的家具（如吧台凳、地毯），自动从 IKEA 家具库挑颜色相近的商品放进场景：吧台凳放在吧台前，椅子放在桌边，其余放在照片所在房间的空位。编辑器里一步撤销，或逐个「移除」">
                    <input type="checkbox" checked={autoAdd} onChange={(e) => { setAutoAdd(e.target.checked); localStorage.setItem('ref-auto-add', e.target.checked ? '1' : '0'); }} />
                    识别后自动添加场景里没有的家具
                  </label>
                  {autoNote && <div className="muted small">{autoNote}</div>}
                  {segments.length > 0 && !suggest.length && <button className="small-btn" onClick={() => buildSuggestions(segments)}>{autoBind ? '重新生成绑定建议' : '生成自动绑定建议'}</button>}
                  {suggest.length > 0 && (
                    <div className="refstudio-list">
                      <div className="muted small">勾选后才会绑定（只调整材质，不移动、删除或替换家具）：</div>
                      {suggest.map((s, i) => (
                        <label key={i} className="check small">
                          <input type="checkbox" checked={s.on} disabled={!s.targets.length} onChange={(e) => setSuggest(suggest.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                          {s.name} → {s.targets.length ? s.targets.map((t) => targetName(t, scene.furniture)).join('、') : '场景中没有对应对象'}
                        </label>
                      ))}
                      <button className="primary" disabled={!suggest.some((s) => s.on) || !!busy} onClick={() => bindSuggestions()}>绑定所选</button>
                    </div>
                  )}
                </section>
              )}

              {view?.kind === 'photo' && pixels && segments.length > 0 && <MissingFurniture segments={segments} pixels={pixels} added={added} onAdded={(a) => setAdded((l) => [...l, ...a])} onReloadScene={onReloadScene} />}
                {view?.kind !== 'photo' && <div className="muted small">先在左侧选择一张参考照片，再进行 AI 识别。</div>}
              </>
            )}
            {panelTab === 'export' && (
              <>
              <section>
                <h3>导出控制图</h3>
                <label className="studio-field">
                  <span>尺寸</span>
                  <select value={exportSize} onChange={(e) => { setExportSize(e.target.value); const s = EXPORT_SIZES.find((x) => x.id === e.target.value)!; setComfy((c) => ({ ...c, width: s.w, height: s.h })); }}>
                    {EXPORT_SIZES.map((s) => <option key={s.id} value={s.id}>{s.id}</option>)}
                  </select>
                </label>
                <button onClick={() => runExport('maps')} disabled={!engine || !!busy} title="RGB、Depth Map、Canny Map、Normal Map、Albedo Map、Object ID Mask（同一相机），zip">导出 RGB / Depth / Canny / Normal / Albedo / Object ID</button>
              </section>

              <section>
                <h3>ComfyUI AI 实拍化（可选）</h3>
                <div className="muted small">ControlNet Depth + Canny 锁定结构，IP-Adapter 读取参考照片的材质与光照。在本机或 Colab 免费 GPU 上运行；结果只作对比，不会覆盖 3D 场景，也不会移动、删除或替换家具。</div>
                <label className="studio-field">
                  <span>模型</span>
                  <select value={comfy.preset} onChange={(e) => { const p = e.target.value as ComfyPreset; setComfy((c) => ({ ...c, preset: p })); }}>
                    {(Object.keys(PRESETS) as ComfyPreset[]).map((p) => <option key={p} value={p}>{PRESETS[p].label}</option>)}
                  </select>
                </label>
                <label className="studio-field">
                  <span>重绘强度（越低越忠于渲染）<b className="mono">{comfy.denoise.toFixed(2)}</b></span>
                  <input type="range" min={0.15} max={0.6} step={0.01} value={comfy.denoise} onChange={(e) => setComfy({ ...comfy, denoise: +e.target.value })} />
                </label>
                <label className="studio-field">
                  <span>Depth / Canny 强度 <b className="mono">{comfy.depthStrength.toFixed(2)} / {comfy.cannyStrength.toFixed(2)}</b></span>
                  <input type="range" min={0.6} max={1.2} step={0.05} value={comfy.depthStrength} onChange={(e) => setComfy({ ...comfy, depthStrength: +e.target.value })} />
                  <input type="range" min={0.4} max={1.2} step={0.05} value={comfy.cannyStrength} onChange={(e) => setComfy({ ...comfy, cannyStrength: +e.target.value })} />
                </label>
                <label className="studio-field">
                  <span>IP-Adapter 参考权重 <b className="mono">{comfy.ipAdapterWeight.toFixed(2)}</b></span>
                  <input type="range" min={0} max={1.2} step={0.05} value={comfy.ipAdapterWeight} onChange={(e) => setComfy({ ...comfy, ipAdapterWeight: +e.target.value })} />
                </label>
                <label className="studio-field">
                  <span>提示词</span>
                  <textarea rows={3} value={comfy.prompt} onChange={(e) => setComfy({ ...comfy, prompt: e.target.value })} />
                </label>
                <button className="primary" onClick={() => runExport('comfy')} disabled={!engine || !!busy}>导出 ComfyUI 工作流包（含 Colab 笔记本）</button>
                <label className="studio-field">
                  <span>本地 ComfyUI 地址</span>
                  <input className="refstudio-input" value={server} onChange={(e) => setServer(e.target.value)} />
                </label>
                <button onClick={() => runExport('send')} disabled={!engine || !!busy} title="需用 --enable-cors-header 启动 ComfyUI">发送到本地 ComfyUI 并对比结果</button>
                {comfyStatus && <div className="muted small">{comfyStatus}</div>}
                <label className="btn studio-file">
                  载入 AI 结果对比（仅预览）…
                  <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onAiResult(f, 'AI 实拍化（仅预览）'); }} />
                </label>
              </section>
              </>
            )}
          </div>
          <div className="refstudio-tabs" role="tablist">
            {PANEL_TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={panelTab === t.id} className={panelTab === t.id ? 'active' : ''} onClick={() => choosePanelTab(t.id)} title={t.title}>
                {t.label}
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

function TargetPicker({ target, onChange, report }: { target: BindingTarget | null; onChange: (t: BindingTarget | null) => void; report: EnhanceReport | null }) {
  const furniture = useScene((s) => s.scene.furniture);
  const value = target ? targetKey(target) : '';
  const item = target?.kind === 'furniture' ? report?.items.find((i) => i.id === target.id) : undefined;
  const slots = target?.kind === 'furniture' ? target.slots : 'main';
  const sorted = [...furniture].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <label className="studio-field">
        <span>绑定到</span>
        <select value={value} onChange={(e) => {
          const v = e.target.value;
          if (!v) return onChange(null);
          if (v === 'floor' || v === 'walls') return onChange({ kind: v });
          onChange({ kind: 'furniture', id: v.slice(2), slots: 'main' });
        }}>
          <option value="">选择目标…</option>
          <optgroup label="房间表面">
            <option value="floor">地板</option>
            <option value="walls">墙体（全部）</option>
          </optgroup>
          <optgroup label="家具">
            {sorted.map((f) => <option key={f.id} value={`f:${f.id}`}>{f.name} · {f.type}</option>)}
          </optgroup>
        </select>
      </label>
      {target?.kind === 'furniture' && (
        <label className="studio-field">
          <span>部件</span>
          <select value={Array.isArray(slots) ? `s${slots[0]}` : slots} onChange={(e) => {
            const v = e.target.value;
            onChange({ ...target, slots: v === 'main' || v === 'top' ? v : [Number(v.slice(1))] });
          }}>
            <option value="main">主体（面积较大的部件，不含金属腿与玻璃）</option>
            <option value="top">台面（顶部薄板）</option>
            {item?.slots.map((s) => <option key={s.index} value={`s${s.index}`}>部件 {s.index + 1} · {Math.round(s.areaShare * 100)}%{s.topSlab ? ' · 台面' : ''}</option>)}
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

function progressText(what: string, p: Progress) {
  if (p.status === 'running') return `${what}：推理中…`;
  if (p.status === 'fallback') return `${what}：WebGPU 不可用（显存被渲染占用），改用 WASM 重试…`;
  if (p.progress != null && p.file) return `${what}：下载模型 ${p.file.split('/').pop()} ${Math.round(p.progress)}%`;
  return `${what}：载入模型…`;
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

type PanelTab = 'bind' | 'ai' | 'export';
/** the right panel's tabs, along its bottom edge */
const PANEL_TABS: { id: PanelTab; label: string; title: string }[] = [
  { id: 'bind', label: '材质与光照', title: '选区绑定、绑定列表、增强强度与自然光' },
  { id: 'ai', label: 'AI 识别', title: '浏览器端 AI 分割、自动绑定、自动添加缺少的家具' },
  { id: 'export', label: '导出', title: '导出控制图与 ComfyUI 工作流' },
];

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
