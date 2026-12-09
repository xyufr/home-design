/**
 * Line-art pictograms for furniture: the cards of the house furniture range
 * (家具 tab) and any piece picked by its product type (custom models, old saves).
 * Original drawings.
 */

export type IconKind =
  | 'sofa' | 'armchair' | 'bed' | 'wardrobe' | 'drawers' | 'desk' | 'table' | 'chair'
  | 'shelf' | 'tvbench' | 'lamp' | 'mirror' | 'rug' | 'plant' | 'door' | 'cabinet' | 'box' | 'generic'
  | 'cornerSofa' | 'ottoman' | 'bedside' | 'roundTable' | 'officeChair' | 'stool' | 'barChair' | 'daybed' | 'bedHigh' | 'standingDesk' | 'trestleDesk' | 'bench';

const RULES: [RegExp, IconKind][] = [
  [/sofa|loveseat|couch|chaise/i, 'sofa'],
  [/armchair|recliner/i, 'armchair'],
  [/\bbed\b|bed frame|bunk|daybed|crib|cot\b/i, 'bed'],
  [/wardrobe|pax|clothes/i, 'wardrobe'],
  [/drawer|chest of|commode|dresser/i, 'drawers'],
  [/desk/i, 'desk'],
  [/table|worktop|countertop/i, 'table'],
  [/chair|stool|bench(?!.*tv)|footstool/i, 'chair'],
  [/bookcase|shelving|shelf|shelves/i, 'shelf'],
  [/tv/i, 'tvbench'],
  [/lamp|light|pendant|spotlight/i, 'lamp'],
  [/mirror/i, 'mirror'],
  [/rug|mat\b|carpet/i, 'rug'],
  [/plant|pot\b|planter|vase/i, 'plant'],
  [/door|front|panel/i, 'door'],
  [/cabinet|storage|sideboard|cupboard/i, 'cabinet'],
  [/box|basket|bowl|bin\b|container/i, 'box'],
];

export function iconKind(type: string, name = ''): IconKind {
  for (const [re, kind] of RULES) if (re.test(type)) return kind;
  for (const [re, kind] of RULES) if (re.test(name)) return kind;
  return 'generic';
}

export function ProductIcon({ kind }: { kind: IconKind }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const shapes: Record<IconKind, React.ReactNode> = {
    sofa: (
      <>
        <path d="M14 44V30a5 5 0 0 1 5-5h42a5 5 0 0 1 5 5v14" {...p} />
        <path d="M8 40a5 5 0 0 1 10 0v6h44v-6a5 5 0 0 1 10 0v12H8z" {...p} />
        <path d="M12 52v5M68 52v5" {...p} />
      </>
    ),
    armchair: (
      <>
        <path d="M24 42V24a5 5 0 0 1 5-5h22a5 5 0 0 1 5 5v18" {...p} />
        <path d="M18 38a5 5 0 0 1 10 0v6h24v-6a5 5 0 0 1 10 0v14H18z" {...p} />
        <path d="M22 52v6M58 52v6" {...p} />
      </>
    ),
    bed: (
      <>
        <path d="M10 22v36M10 40h60v18M70 40v-4" {...p} />
        <path d="M10 32h14a4 4 0 0 1 4 4v4" {...p} />
        <path d="M28 40V34h42v6" {...p} />
      </>
    ),
    wardrobe: (
      <>
        <rect x="20" y="10" width="40" height="52" rx="1.5" {...p} />
        <path d="M40 10v52M36 34v6M44 34v6M22 62v4M58 62v4" {...p} />
      </>
    ),
    drawers: (
      <>
        <rect x="12" y="20" width="56" height="38" rx="1.5" {...p} />
        <path d="M12 32.5h56M12 45h56M40 20v38M14 58v4M66 58v4" {...p} />
      </>
    ),
    desk: (
      <>
        <path d="M8 28h64M12 28v32M68 28v32" {...p} />
        <rect x="46" y="28" width="18" height="16" {...p} />
        <path d="M52 36h6" {...p} />
      </>
    ),
    table: (
      <>
        <path d="M8 30h64M14 30l-3 28M66 30l3 28M20 30v22M60 30v22" {...p} />
      </>
    ),
    chair: (
      <>
        <path d="M26 12v46M26 36h28v22M54 36v-4M26 24h24" {...p} />
      </>
    ),
    shelf: (
      <>
        <rect x="20" y="8" width="40" height="56" rx="1" {...p} />
        <path d="M20 22h40M20 36h40M20 50h40" {...p} />
        <path d="M26 22V14M31 22v-6M46 36v-8M51 36v-6" {...p} />
      </>
    ),
    tvbench: (
      <>
        <rect x="10" y="40" width="60" height="16" rx="1" {...p} />
        <path d="M30 40v16M50 40v16M14 56v4M66 56v4" {...p} />
        <rect x="22" y="14" width="36" height="22" rx="1.5" {...p} />
      </>
    ),
    lamp: (
      <>
        <path d="M28 12h24l6 18H22z" {...p} />
        <path d="M40 30v28M30 62h20" {...p} />
      </>
    ),
    mirror: (
      <>
        <ellipse cx="40" cy="36" rx="18" ry="26" {...p} />
        <path d="M32 22l-6 10M38 20l-10 18" {...p} strokeWidth={1.6} />
      </>
    ),
    rug: (
      <>
        <path d="M14 50l12-24h40L54 50z" {...p} />
        <path d="M22 50l-2 5M30 50l-2 5M38 50l-2 5M46 50l-2 5M54 50l-2 5" {...p} strokeWidth={1.6} />
      </>
    ),
    plant: (
      <>
        <path d="M28 44h24l-4 18H32z" {...p} />
        <path d="M40 44V24M40 32c-10-2-14-10-14-16 8 0 14 6 14 16zM40 28c8-2 12-8 12-14-7 0-12 5-12 14z" {...p} />
      </>
    ),
    door: (
      <>
        <rect x="24" y="8" width="32" height="56" rx="1" {...p} />
        <rect x="29" y="14" width="22" height="20" {...p} strokeWidth={1.6} />
        <rect x="29" y="38" width="22" height="20" {...p} strokeWidth={1.6} />
      </>
    ),
    cabinet: (
      <>
        <rect x="14" y="16" width="52" height="42" rx="1.5" {...p} />
        <path d="M40 16v42M36 34v6M44 34v6M18 58v4M62 58v4" {...p} />
      </>
    ),
    box: (
      <>
        <path d="M14 28l26-10 26 10-26 10z" {...p} />
        <path d="M14 28v24l26 10 26-10V28M40 38v24" {...p} />
      </>
    ),
    cornerSofa: (
      <>
        <path d="M8 46V30a5 5 0 0 1 5-5h34a5 5 0 0 1 5 5v8" {...p} />
        <path d="M52 38h14a6 6 0 0 1 6 6v10H8V46" {...p} />
        <path d="M8 46h44v8M12 54v5M68 54v5" {...p} />
      </>
    ),
    ottoman: (
      <>
        <rect x="16" y="30" width="48" height="22" rx="7" {...p} />
        <path d="M24 52v6M56 52v6M22 38h36" {...p} />
      </>
    ),
    bedside: (
      <>
        <rect x="22" y="24" width="36" height="30" rx="1.5" {...p} />
        <path d="M22 39h36M36 31h8M36 46h8M25 54v6M55 54v6" {...p} />
        <path d="M30 24v-6h4M30 18c0-4 10-4 10 0" {...p} strokeWidth={1.6} />
      </>
    ),
    roundTable: (
      <>
        <ellipse cx="40" cy="26" rx="28" ry="7" {...p} />
        <path d="M40 33v24M28 60c4-3 20-3 24 0" {...p} />
      </>
    ),
    officeChair: (
      <>
        <rect x="27" y="8" width="26" height="24" rx="6" {...p} />
        <path d="M22 38h36M40 32v6M40 38v12M26 58l14-8 14 8M40 50v8" {...p} />
        <path d="M22 34v8M58 34v8" {...p} />
      </>
    ),
    stool: (
      <>
        <ellipse cx="40" cy="16" rx="15" ry="4" {...p} />
        <path d="M30 20l-6 42M50 20l6 42M28 44h24" {...p} />
      </>
    ),
    barChair: (
      <>
        <path d="M50 8q7 6 4 17" {...p} />
        <path d="M22 34h27M22 34q-3 1-3 4" {...p} />
        <path d="M55 14L25 66M27 36l25 30M26 58h9" {...p} />
      </>
    ),
    trestleDesk: (
      <>
        <path d="M8 20h64v5H8z" {...p} />
        <path d="M17 25l-1 37M17 25l9 37M63 25l1 37M63 25l-9 37" {...p} />
      </>
    ),
    standingDesk: (
      <>
        <path d="M8 18h64v5H8z" {...p} />
        <path d="M19 23v39M61 23v39M10 62h18M52 62h18M17 46h4M59 46h4" {...p} />
        <path d="M40 31v20M35 36l5-5 5 5M35 46l5 5 5-5" {...p} />
      </>
    ),
    bedHigh: (
      <>
        <path d="M10 10h8v52h-8zM18 38h54v24H18zM18 34h54" {...p} />
        <path d="M20 34q0-5 5-5h45q2 0 2 5M22 29q2-6 12-4" {...p} />
      </>
    ),
    daybed: (
      <>
        <path d="M8 16v46M72 16v46M8 16h64M8 62h64" {...p} />
        <path d="M8 40q8-4 14-4h36q6 0 14 4M12 32h56" {...p} />
        <path d="M13 46h16v12H13zM32 46h16v12H32zM51 46h16v12H51z" {...p} />
      </>
    ),
    bench: (
      <>
        <path d="M8 34h64v6H8zM14 40v20M66 40v20M14 52h52" {...p} />
      </>
    ),
    generic: (
      <>
        <path d="M16 26l24-10 24 10v26l-24 10-24-10z" {...p} />
        <path d="M16 26l24 10 24-10M40 36v26" {...p} />
      </>
    ),
  };
  return (
    <svg className="product-icon" viewBox="0 0 80 72" aria-hidden>
      {shapes[kind]}
    </svg>
  );
}
