# Catalogue review

[Audit and methods](REPORT.md) · [Raw original meshes](before/models.json) · [Raw revised meshes](after/models.json)

Each sheet shows the original WebP on the left and the new WebP on the right. Open the sheet at full size for visual review. Measurements are for the unedited default model. Dimensions are width × depth × height in cm. Δ is the largest absolute change in a rendered bounding-box face in mm. It includes rotated local boxes and trim. Plan and collision dimensions come from the unchanged catalogue.

Triangles and draws show original → revised. Draws count visible mesh material groups before instancing, excluding helpers. Map slots count material uses with a colour, normal or roughness map, including procedural textures. They do not measure texture resolution. Named finishes omit generic Three.js class names. Full names, bounds and colour are in the raw files.

Review flags are heuristics. “Simple” marks under 150 triangles, “thin” a dimension less than one tenth the longest, “extent” a visible axis more than 5% larger than the catalogue dimension, “budget” a soft limit exceeded, “low contrast” a luminance range below 40 levels. Small details can deliberately protrude. A dash means no flag. Each image was decoded at native size. These checks do not certify artistic quality.

| Group and sheet | Items | Total triangles | Soft triangles / draws per item | Over budget |
|---|---:|---:|---:|---|
| [Sofas](sheets/fSofa.jpg) | 18 | 97776 → 97004 | 12000 / 6 | — |
| [Beds](sheets/fBed.jpg) | 16 | 71212 → 70292 | 8000 / 8 | — |
| [Desks & chairs](sheets/fChair.jpg) | 17 | 28720 → 28132 | 5000 / 6 | — |
| [Storage](sheets/fStorage.jpg) | 35 | 65322 → 74058 | 8500 / 16 | wicker-drawers |
| [Kitchen](sheets/kitchen.jpg) | 22 | 57880 → 59968 | 8500 / 18 | coffee-machine, capsule-coffee |
| [Dining](sheets/fTable.jpg) | 17 | 25520 → 25272 | 5000 / 8 | — |
| [Bath](sheets/fBath.jpg) | 10 | 15182 → 16814 | 4000 / 14 | — |
| [Decor](sheets/fDecor.jpg) | 12 | 113726 → 60582 | 8000 / 16 | christmas-tree |
| [Plants](sheets/plants.jpg) | 7 | 100336 → 57748 | 16000 / 12 | bonsai, areca-palm |
| [Wall decor](sheets/wallDecor.jpg) | 9 | 8560 → 10576 | 4000 / 16 | wall-spot-3 |
| [Entertainment](sheets/fFun.jpg) | 8 | 30460 → 28484 | 10000 / 8 | — |
| [Pets](sheets/fPet.jpg) | 6 | 19276 → 18092 | 5000 / 8 | — |
| [Office electronics](sheets/office.jpg) | 3 | 6100 → 6388 | 6500 / 12 | — |
| [Living room electronics](sheets/living.jpg) | 4 | 4212 → 4404 | 4500 / 14 | smart-speaker |
| [Climate](sheets/climate.jpg) | 6 | 10206 → 10494 | 6000 / 12 | — |
| [Laundry](sheets/laundry.jpg) | 3 | 1006 → 2062 | 1200 / 10 | — |

## Sofas

[See all pairs](sheets/fSofa.jpg) · Inspect seat roll, piping, back seams and the gap under the frame.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| sofa-3 · 3-seat sofa | 214 × 92 × 82 | 0.65 | 10760 → 10520 | 4 → 4 | 4 → 4 | sofa fabric linen, sofa piping linen, sofa accent linen, wood oak | 8.4 | — |
| sofa-2 · 2-seat sofa | 166 × 90 × 82 | 0.66 | 7864 → 7680 | 4 → 4 | 4 → 4 | sofa fabric melange, sofa piping melange, sofa accent melange, wood oak | 17.7 | — |
| sofa-bed · Click-clack sofa bed | 195 × 92 × 85 | 6.09 | 4096 → 4096 | 3 → 3 | 2 → 3 | sofa fabric melange, metal brushed, sofa fabric linen | 13.1 | — |
| corner-sofa · Corner sofa-bed (storage chaise) | 240 × 151 × 85 | 0.61 | 10396 → 10076 | 4 → 4 | 3 → 3 | sofa fabric wool, sofa piping wool, sofa accent wool, sofa plinth | 8.7 | — |
| sofa-u · U-shaped sectional sofa | 310 × 156 × 84 | 1.06 | 9504 → 9636 | 3 → 3 | 3 → 3 | sofa fabric linen, sofa accent linen, wood oak | 7.0 | — |
| modular-sofa · Modular cloud sofa (3-seat) | 225 × 98 × 74 | 2.94 | 9392 → 9392 | 3 → 3 | 2 → 2 | sofa fabric boucle, sofa accent boucle, sofa plinth | 8.4 | extent |
| armchair · Armchair | 84 × 82 × 84 | 0.96 | 5464 → 5400 | 4 → 4 | 4 → 4 | sofa fabric boucle, sofa piping boucle, sofa accent boucle, wood oak | 22.4 | — |
| swivel-chair · Swivel barrel armchair | 78 × 78 × 76 | 2.05 | 5048 → 5048 | 3 → 3 | 2 → 3 | sofa fabric boucle, sofa accent boucle, metal brass | 22.0 | — |
| hanging-chair · Hanging egg chair | 105 × 105 × 195 | 0.00 | 8644 → 8644 | 3 → 3 | 2 → 3 | wood ash, sofa fabric boucle, metal powder | 9.5 | — |
| recliner · Recliner armchair | 92 × 94 × 100 | 1.06 | 6048 → 5968 | 4 → 4 | 2 → 3 | sofa fabric linen, sofa piping linen, sofa plinth, metal brushed | 9.5 | extent |
| rocking-chair · Rocking chair | 68 × 88 × 96 | 0.68 | 3544 → 3524 | 3 → 3 | 3 → 3 | wood oak, sofa fabric boucle, sofa accent boucle | 19.5 | — |
| ottoman · Footstool (square, upholstered) | 62 × 62 × 42 | 0.20 | 2192 → 2208 | 3 → 3 | 3 → 3 | sofa fabric linen, sofa piping linen, wood oak | 9.8 | — |
| storage-ottoman · Storage ottoman bench | 90 × 42 × 46 | 1.49 | 1712 → 1788 | 4 → 4 | 4 → 4 | sofa fabric linen, sofa piping linen, wood oak | 7.0 | extent |
| pouffe-round · Round knit pouffe | 48 × 48 × 38 | 0.00 | 2024 → 2024 | 3 → 3 | 3 → 3 | sofa fabric boucle, sofa piping boucle, wood oak | 24.5 | — |
| lounge-chair · Lounge chair (oak frame) | 74 × 84 × 78 | 0.74 | 2568 → 2448 | 3 → 3 | 3 → 3 | sofa fabric boucle, sofa piping boucle, wood oak | 19.0 | — |
| beanbag · Beanbag chair | 85 × 85 × 68 | 0.00 | 2504 → 2504 | 2 → 2 | 2 → 2 | sofa fabric boucle, sofa piping boucle | 18.1 | — |
| chaise-lounge · Chaise longue | 165 × 78 × 78 | 2.73 | 3272 → 3328 | 3 → 3 | 3 → 3 | sofa fabric linen, sofa accent linen, wood oak | 7.0 | — |
| bench-upholstered · Upholstered bench | 130 × 44 × 46 | 1.43 | 2744 → 2720 | 3 → 3 | 3 → 3 | sofa fabric linen, sofa piping linen, wood walnut | 13.6 | — |

## Beds

[See all pairs](sheets/fBed.jpg) · Check pillow tucks, headboard edge, duvet overhang and folded runner where fitted.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| bed-double · Double bed 160x200 | 170 × 212 × 98 | 4.23 | 4940 → 6152 | 5 → 5 | 5 → 5 | wood walnut, sofa fabric linen, sofa fabric wool | 12.8 | — |
| tatami · Tatami platform (drawers) | 200 × 200 × 40 | 0.00 | 2464 → 1960 | 6 → 6 | 4 → 5 | wood oak, sofa fabric linen, metal powder, sofa plinth | 12.6 | extent |
| bed-king-soft · King bed 180x200 (upholstered) | 192 × 216 × 108 | 0.65 | 6532 → 6628 | 7 → 7 | 7 → 7 | sofa fabric linen, wood walnut, sofa accent wool, sofa accent boucle | 7.9 | — |
| canopy-bed · Four-poster canopy bed | 190 × 212 × 210 | 0.00 | 4880 → 4620 | 4 → 4 | 3 → 4 | metal powder, sofa fabric linen | 13.2 | — |
| bed-single · Single bed 90x200 | 98 × 208 × 88 | 4.23 | 4220 → 5432 | 5 → 5 | 5 → 5 | wood ash, sofa fabric linen, sofa fabric wool | 8.7 | — |
| trundle-bed · Trundle guest bed 90x200 | 142 × 208 × 88 | 0.00 | 4888 → 4508 | 3 → 3 | 3 → 3 | wood ash, sofa fabric linen | 9.3 | — |
| storage-bed · Storage bed 150x200 (side drawers) | 156 × 213 × 105 | 1.08 | 5576 → 5476 | 7 → 7 | 5 → 6 | sofa fabric linen, metal brass, sofa plinth | 8.9 | — |
| bunk-bed · Bunk bed 90x200 | 102 × 208 × 172 | 0.00 | 7072 → 6592 | 4 → 4 | 4 → 4 | wood ash, sofa fabric linen, sofa fabric melange | 16.3 | — |
| loft-bed · Loft bed (with desk) | 208 × 104 × 192 | 0.00 | 6112 → 5412 | 4 → 4 | 4 → 4 | wood ash, wood oak, sofa fabric linen | 16.8 | extent |
| crib · Baby crib (slatted) | 126 × 66 × 92 | 0.00 | 4456 → 4276 | 3 → 3 | 3 → 3 | wood ash, sofa fabric linen | 13.7 | — |
| playpen · Baby playpen | 125 × 125 × 68 | 0.14 | 4224 → 3984 | 3 → 3 | 3 → 3 | wood ash, sofa fabric linen, sofa fabric boucle | 10.8 | — |
| changing-table · Baby changing table | 82 × 54 × 98 | 0.07 | 3992 → 3828 | 4 → 4 | 4 → 4 | wood ash, wood oak, sofa fabric linen, sofa fabric boucle | 11.6 | extent |
| daybed · Daybed (3 drawers) | 208 × 92 × 84 | 0.00 | 6808 → 6248 | 4 → 4 | 2 → 4 | painted matte, metal powder, sofa fabric linen, sofa fabric melange | 7.6 | — |
| bedside · Bedside table (2 drawers) | 45 × 40 × 52 | 0.08 | 864 → 976 | 3 → 3 | 2 → 3 | wood walnut, metal brushed | 13.5 | — |
| dressing-table · Dressing table (with mirror) | 100 × 44 × 134 | 0.09 | 2240 → 2256 | 4 → 4 | 2 → 3 | wood ash, metal brass, mirror glass | 9.3 | — |
| vanity-stool · Vanity stool (brass legs) | 40 × 40 × 45 | 0.00 | 1944 → 1944 | 3 → 3 | 2 → 3 | sofa fabric boucle, sofa piping boucle, metal brass | 14.5 | — |

## Desks & chairs

[See all pairs](sheets/fChair.jpg) · Check narrow legs, cushion contacts and the bevel under the top.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| desk · Desk (with drawers) | 140 × 70 × 75 | 0.05 | 1296 → 1464 | 3 → 3 | 2 → 3 | wood ash, metal brushed | 8.7 | — |
| corner-desk · L-shaped corner desk | 150 × 120 × 75 | 0.00 | 1048 → 928 | 3 → 3 | 2 → 3 | wood walnut, metal powder | 9.5 | — |
| study-desk-hutch · Study desk (with hutch) | 110 × 62 × 132 | 1.00 | 2376 → 2172 | 4 → 4 | 1 → 4 | wood ash, metal brass, painted matte, ceramic | 12.0 | — |
| trestle-desk · Work desk (trestle legs) | 120 × 60 × 73 | 0.00 | 608 → 548 | 2 → 2 | 1 → 2 | wood ash, metal powder | 6.6 | — |
| standing-desk · Standing desk (electric) | 120 × 60 × 74 | 0.00 | 1408 → 1188 | 2 → 2 | 1 → 2 | wood ash, metal powder | 5.5 | — |
| dining-chair · Dining chair (solid wood) | 45 × 52 × 86 | 0.05 | 1120 → 1168 | 1 → 1 | 1 → 1 | wood walnut | 12.5 | — |
| dining-chair-upholstered · Upholstered dining chair | 52 × 54 × 80 | 1.59 | 2576 → 2632 | 2 → 2 | 2 → 2 | sofa fabric linen, wood oak | 9.7 | — |
| high-chair · Baby high chair (with tray) | 52 × 56 × 84 | 0.00 | 1544 → 1444 | 3 → 3 | 2 → 3 | wood oak, painted matte, sofa fabric linen | 11.6 | — |
| kids-table-set · Kids activity table & 2 chairs | 78 × 72 × 54 | 0.05 | 2240 → 2428 | 4 → 4 | 1 → 4 | wood ash, painted matte, ceramic | 10.9 | extent |
| office-chair · Office chair (swivel) | 62 × 62 × 104 | 1.04 | 2456 → 2416 | 3 → 3 | 1 → 3 | sofa fabric melange, metal powder, metal brushed | 11.2 | — |
| gaming-chair · Ergonomic gaming chair | 68 × 68 × 126 | 2.86 | 4648 → 4588 | 3 → 3 | 2 → 3 | sofa fabric linen, metal powder | 10.3 | — |
| bar-stool · Bar stool | 40 × 40 × 75 | 0.00 | 960 → 960 | 2 → 2 | 1 → 2 | wood walnut, metal powder | 9.7 | — |
| bar-chair · Bar chair (folding) | 44 × 52 × 95 | 0.21 | 1024 → 1024 | 2 → 2 | 0 → 2 | painted matte, metal brushed | 10.7 | — |
| stool-round · Round wooden stool | 36 × 36 × 45 | 0.00 | 2056 → 2056 | 1 → 1 | 1 → 1 | wood walnut | 9.6 | — |
| folding-chair · Folding chair | 44 × 50 × 80 | 0.00 | 1568 → 1448 | 3 → 3 | 1 → 2 | wood walnut, metal powder, sofa plinth | 14.2 | — |
| step-stool · Two-step stool | 42 × 44 × 50 | 0.00 | 1280 → 1080 | 2 → 2 | 1 → 1 | wood ash, sofa plinth | 10.2 | — |
| bench · Bench (solid wood) | 120 × 36 × 45 | 0.09 | 512 → 588 | 1 → 1 | 1 → 1 | wood walnut | 10.6 | — |

## Storage

[See all pairs](sheets/fStorage.jpg) · Check grain direction, rail returns, door reveals and shelf spacing.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| wall-cabinet-glass · Wall cabinet (frosted glass doors) | 80 × 35 × 70 | 0.00 | 228 → 1668 | 4 → 4 | 0 → 3 | door satin, brushed metal, frosted glass | 5.2 | extent |
| base-cabinet · Base cabinet (drawer + door) | 60 × 62 × 90 | 0.00 | 84 → 564 | 5 → 5 | 2 → 5 | door satin, cabinet wood oak, brushed metal, kitchen countertop stone | 13.3 | — |
| wall-shelves · Wall shelving | 80 × 38 × 180 | 0.00 | 168 → 744 | 2 → 2 | 0 → 2 | standard | 3.4 | — |
| sliding-wardrobe · Built-in wardrobe (sliding doors) | 240 × 65 × 248 | 0.00 | 144 → 1008 | 6 → 6 | 3 → 6 | standard | 18.6 | — |
| shaker-cabinet · 4-door storage cabinet | 80 × 40 × 140 | 0.00 | 468 → 3060 | 5 → 5 | 0 → 5 | standard | 4.5 | — |
| hall-tree · Hall tree (with mirror) | 100 × 40 × 183 | 0.00 | 408 → 2424 | 4 → 4 | 0 → 4 | standard | 9.1 | — |
| open-wardrobe · Open wardrobe (2 hanging rails) | 240 × 50 × 200 | 0.00 | 2720 → 2320 | 3 → 3 | 1 → 3 | wood ash, painted matte, metal brushed | 13.0 | — |
| garment-rack · Standing garment rack | 110 × 44 × 162 | 0.00 | 2080 → 2060 | 4 → 4 | 3 → 4 | metal powder, wood oak, sofa fabric linen | 14.0 | — |
| wardrobe-2 · Wardrobe (2 doors) | 100 × 60 × 200 | 0.00 | 576 → 516 | 4 → 4 | 2 → 3 | wood ash, metal brushed, sofa plinth | 5.9 | — |
| wardrobe-3 · Wardrobe (3 doors) | 150 × 60 × 220 | 0.00 | 784 → 704 | 4 → 4 | 2 → 3 | wood ash, metal brushed, sofa plinth | 6.3 | — |
| drawers · Chest of 5 drawers | 80 × 45 × 110 | 0.08 | 1344 → 1540 | 3 → 3 | 2 → 3 | wood ash, metal brushed | 11.7 | — |
| sideboard · Sideboard | 160 × 45 × 78 | 0.09 | 2944 → 2784 | 3 → 3 | 2 → 3 | wood walnut, metal brass | 12.9 | extent |
| record-cabinet · Vinyl record console | 110 × 42 × 76 | 0.10 | 3516 → 3232 | 5 → 5 | 1 → 4 | wood walnut, sofa plinth, metal brass, painted matte | 16.0 | — |
| pantry-cabinet · Tall pantry hutch cabinet | 90 × 42 × 195 | 0.00 | 5408 → 4988 | 5 → 5 | 2 → 4 | wood ash, wood oak, glass, ceramic, metal brass | 7.7 | extent |
| entry-bench-rack · Entryway shoe bench (baskets) | 105 × 36 × 48 | 0.00 | 1952 → 1896 | 4 → 4 | 3 → 4 | wood walnut, sofa fabric linen, sofa fabric boucle, metal brass | 15.1 | — |
| tv-bench · TV bench (low) | 180 × 40 × 48 | 0.09 | 1440 → 1568 | 4 → 4 | 2 → 3 | wood walnut, sofa plinth, metal powder | 9.8 | — |
| tv-bench-shelf · TV bench (open shelf) | 90 × 26 × 45 | 0.00 | 768 → 648 | 1 → 1 | 1 → 1 | wood ash | 6.8 | — |
| tv-wall-unit · TV wall unit | 260 × 42 × 200 | 0.00 | 2888 → 2488 | 6 → 6 | 3 → 5 | wood oak, glass, metal brass, wood walnut, ceramic | 19.0 | extent |
| ironing-board · Ironing board (with iron) | 130 × 38 × 90 | 0.00 | 1176 → 1176 | 3 → 3 | 1 → 3 | sofa fabric linen, metal brushed, painted matte | 11.5 | extent |
| bookcase · Bookcase (open) | 80 × 30 × 200 | 0.00 | 3232 → 7668 | 2 → 2 | 1 → 2 | wood ash, painted matte | 10.4 | — |
| bookcase-cube · Cube shelving (2x4) | 78 × 39 × 147 | 0.00 | 1728 → 1564 | 4 → 4 | 2 → 4 | wood ash, sofa fabric boucle, metal brass, painted matte | 8.9 | — |
| ladder-shelf · Ladder bookshelf (5-tier) | 64 × 38 × 178 | 0.00 | 2160 → 1880 | 4 → 4 | 2 → 4 | wood walnut, sofa fabric boucle, painted matte, ceramic | 11.4 | — |
| corner-shelf · Corner shelf (5 tiers) | 42 × 42 × 160 | 0.00 | 2464 → 2384 | 5 → 5 | 1 → 5 | wood walnut, metal powder, painted matte, ceramic | 7.9 | — |
| file-cabinet · Rolling file cabinet (3-drawer) | 42 × 50 × 60 | 0.00 | 1232 → 1152 | 3 → 3 | 0 → 2 | painted matte, metal brushed, sofa plinth | 7.1 | — |
| laundry-hamper · Double laundry hamper | 66 × 38 × 64 | 0.00 | 1536 → 1316 | 3 → 3 | 2 → 3 | sofa fabric boucle, wood oak, metal brass | 26.8 | extent |
| toy-storage · Kids toy storage organizer | 92 × 34 × 88 | 2.05 | 1856 → 1596 | 5 → 5 | 1 → 5 | wood ash, metal brushed, painted matte | 11.5 | — |
| shoe-cabinet · Slim shoe cabinet (3-tier) | 80 × 26 × 112 | 0.07 | 1024 → 1164 | 4 → 4 | 3 → 4 | wood ash, wood oak, metal brass | 10.4 | extent |
| shoe-rack · Open shoe rack (4 tiers) | 80 × 30 × 80 | 0.00 | 5760 → 5700 | 3 → 3 | 3 → 3 | wood walnut, sofa fabric wool, sofa fabric linen | 18.8 | — |
| drying-rack · Clothes drying rack (wings) | 170 × 56 × 105 | 0.00 | 2912 → 2912 | 4 → 4 | 2 → 3 | metal brushed, sofa plinth, sofa fabric boucle | 18.9 | — |
| kitchen-island · Kitchen island | 130 × 75 × 90 | 0.00 | 1704 → 1464 | 3 → 3 | 1 → 3 | wood oak, painted matte, metal brass | 15.6 | — |
| display-cabinet · Glass-door display cabinet | 80 × 40 × 180 | 0.00 | 1748 → 1588 | 4 → 4 | 0 → 3 | metal powder, glass, metal brass, ceramic | 7.0 | — |
| rolling-cart · Rolling utility cart (3-tier) | 45 × 35 × 78 | 0.00 | 3328 → 3028 | 2 → 2 | 0 → 1 | metal powder, sofa plinth | 12.3 | — |
| wine-cabinet · Bar & coffee cabinet | 90 × 42 × 145 | 0.09 | 3648 → 3264 | 4 → 4 | 2 → 4 | wood walnut, metal brass, ceramic | 13.3 | extent |
| wicker-drawers · Wicker drawer tower (3 baskets) | 27 × 20 × 36 | 0.00 | 486 → 582 | 21 → 21 | 4 → 21 | standard | 23.4 | budget |
| coat-rack · Standing coat rack (oak) | 46 × 46 × 176 | 0.00 | 1408 → 1408 | 1 → 1 | 1 → 1 | wood walnut | 5.3 | — |

## Kitchen

[See all pairs](sheets/kitchen.jpg) · Check casing edges, metal trim, door splits and stone counters.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| fridge · Fridge (top/bottom doors) | 60 × 66 × 186 | 0.00 | 38 → 974 | 3 → 5 | 0 → 5 | door satin, brushed metal | 2.6 | extent |
| fridge-sxs · Side-by-side fridge | 91 × 72 × 178 | 0.00 | 40 → 328 | 4 → 4 | 0 → 4 | standard | 3.4 | extent |
| dishwasher · Dishwasher | 60 × 60 × 85 | 0.00 | 30 → 222 | 5 → 5 | 0 → 5 | standard | 3.8 | extent |
| oven · Oven (freestanding cooker) | 60 × 60 × 85 | 0.00 | 550 → 838 | 6 → 6 | 0 → 5 | standard | 9.1 | extent |
| cooktop · Induction hob | 59 × 52 × 5 | 0.00 | 268 → 364 | 2 → 2 | 0 → 1 | tv glass | 9.5 | thin |
| microwave · Microwave | 46 × 36 × 26 | 0.00 | 16 → 112 | 3 → 3 | 0 → 3 | standard | 5.8 | simple |
| hood · Extractor hood | 90 × 50 × 70 | 0.00 | 26 → 218 | 3 → 3 | 0 → 3 | brushed metal | 6.2 | — |
| coffee-machine · Espresso coffee machine | 30 × 32 × 38 | 0.00 | 5960 → 5960 | 22 → 22 | 0 → 21 | glass | 11.3 | extent, budget |
| capsule-coffee · Capsule coffee machine | 21 × 36 × 33 | 0.00 | 6810 → 6810 | 25 → 25 | 0 → 25 | brushed metal | 16.9 | extent, budget |
| electric-kettle · Electric kettle | 22 × 16 × 25 | 0.00 | 1508 → 1508 | 8 → 8 | 0 → 8 | standard | 7.3 | extent |
| toaster · 2-slice toaster | 28 × 18 × 20 | 0.00 | 7184 → 7184 | 12 → 12 | 0 → 12 | standard | 12.9 | extent |
| rice-cooker · Smart rice cooker | 28 × 33 × 23 | 0.00 | 5808 → 5808 | 10 → 10 | 0 → 10 | standard | 9.7 | — |
| air-fryer · Air fryer | 29 × 34 × 33 | 0.00 | 5536 → 5536 | 9 → 9 | 0 → 9 | standard | 11.8 | extent |
| blender · Countertop blender | 20 × 22 × 44 | 0.00 | 3048 → 3048 | 12 → 12 | 0 → 10 | glass | 9.1 | extent |
| water-dispenser · Hot water dispenser | 22 × 34 × 36 | 0.00 | 7740 → 7740 | 11 → 11 | 0 → 9 | glass | 7.6 | — |
| kitchen-sink · Kitchen sink (single bowl) | 60 × 45 × 3 | 0.00 | 1004 → 1004 | 6 → 6 | 0 → 6 | brushed metal | 8.5 | thin |
| kitchen-sink-double · Kitchen sink (double bowl) | 86 × 48 × 3 | 0.00 | 1578 → 1578 | 8 → 8 | 0 → 8 | brushed metal | 8.5 | thin |
| kitchen-faucet · Kitchen faucet (pull-down) | 12 × 24 × 40 | 0.00 | 2032 → 2032 | 7 → 7 | 0 → 7 | brushed metal | 6.7 | extent |
| soap-dispenser · Soap dispenser | 8 × 8 × 18 | 0.00 | 660 → 660 | 6 → 6 | 0 → 6 | standard | 3.8 | — |
| dish-rack · Dish drying rack | 45 × 32 × 22 | 0.00 | 2740 → 2740 | 9 → 9 | 0 → 9 | standard | 11.7 | — |
| pedal-bin · Pedal bin (stainless steel, 30 L) | 31 × 37 × 65 | 0.00 | 2236 → 2236 | 8 → 8 | 0 → 8 | brushed metal | 5.4 | — |
| sorting-bin · Recycling bin (2 compartments) | 52 × 32 × 62 | 0.00 | 3068 → 3068 | 11 → 11 | 0 → 11 | standard | 8.0 | — |

## Dining

[See all pairs](sheets/fTable.jpg) · Check rim highlights, leg spacing and support thickness.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| bar-counter · Bar counter | 150 × 60 × 95 | 0.00 | 48 → 432 | 4 → 4 | 2 → 4 | door satin, cabinet wood oak, kitchen countertop stone | 8.9 | — |
| gateleg-cabinet · Gateleg table cabinet (2 drop leaves) | 89 × 26 × 74 | 0.00 | 144 → 624 | 6 → 6 | 3 → 6 | standard | 11.0 | — |
| dining-table-4 · Dining table (4 seats) | 125 × 75 × 75 | 0.07 | 1040 → 924 | 1 → 1 | 1 → 1 | wood ash | 7.1 | — |
| extendable-table · Extendable dining table (6-8) | 200 × 95 × 75 | 0.11 | 1440 → 1356 | 2 → 2 | 1 → 2 | wood walnut, metal brushed | 9.0 | — |
| oval-table · Oval dining table (6 seats) | 180 × 95 × 75 | 0.00 | 3112 → 3092 | 1 → 1 | 1 → 1 | wood walnut | 10.5 | — |
| round-table · Round dining table | 110 × 110 × 75 | 0.00 | 872 → 872 | 2 → 2 | 2 → 2 | wood ash | 5.1 | — |
| bistro-table · Bistro coffee table | 70 × 70 × 73 | 0.00 | 1512 → 1512 | 3 → 3 | 1 → 3 | wood ash, metal powder, metal brass | 5.7 | — |
| coffee-table · Coffee table | 110 × 60 × 42 | 0.09 | 656 → 600 | 1 → 1 | 1 → 1 | wood walnut | 10.9 | — |
| marble-coffee-table · Round marble coffee table | 90 × 90 × 38 | 0.00 | 2464 → 2444 | 4 → 4 | 1 → 4 | ceramic, wood walnut, metal brass, painted matte | 9.4 | extent |
| glass-coffee-table · Glass coffee table (walnut) | 120 × 65 × 40 | 2.00 | 736 → 656 | 2 → 2 | 1 → 1 | wood walnut, glass | 10.3 | — |
| bar-cart · Brass & glass bar cart | 76 × 42 × 82 | 0.00 | 1512 → 1472 | 4 → 4 | 0 → 2 | metal brass, glass, sofa plinth, ceramic | 21.3 | extent |
| tea-table · Tea table (with tea tray) | 160 × 80 × 66 | 0.00 | 3832 → 3432 | 4 → 4 | 1 → 4 | wood walnut, painted matte, ceramic, metal brass | 14.5 | extent |
| banquette · Dining banquette (storage) | 140 × 56 × 90 | 0.00 | 4544 → 4164 | 3 → 3 | 2 → 2 | wood oak, sofa fabric melange, sofa plinth | 25.3 | — |
| nesting-tables · Nesting coffee tables (set of 2) | 94 × 74 × 44 | 0.08 | 1440 → 1584 | 2 → 2 | 2 → 2 | wood walnut, wood oak | 11.5 | — |
| side-table · Side table (round) | 45 × 45 × 55 | 0.00 | 1008 → 1008 | 1 → 1 | 0 → 1 | metal powder | 5.3 | — |
| c-side-table · C-shaped sofa table | 45 × 32 × 62 | 0.00 | 520 → 500 | 2 → 2 | 1 → 2 | wood walnut, metal powder | 10.4 | — |
| console-table · Console table | 120 × 34 × 78 | 0.00 | 640 → 600 | 2 → 2 | 1 → 2 | wood walnut, metal powder | 12.9 | — |

## Bath

[See all pairs](sheets/fBath.jpg) · Check ceramic highlights, taps, glaze and painted faces.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| bathtub · Bathtub (built-in, tiled panel) | 170 × 70 × 56 | 0.00 | 764 → 1052 | 6 → 6 | 1 → 6 | standard | 5.0 | — |
| vanity · Vanity (basin + 2 drawers) | 60 × 46 × 85 | 0.00 | 1012 → 1588 | 11 → 11 | 0 → 11 | standard | 4.0 | extent |
| shower · Shower (glass enclosure) | 90 × 90 × 200 | 0.00 | 1344 → 1344 | 11 → 11 | 0 → 11 | standard | 3.0 | — |
| shower-rail · Shower slide rail (hand shower) | 26 × 14 × 90 | 0.00 | 2730 → 2730 | 14 → 14 | 0 → 14 | standard | 3.8 | — |
| toilet · Toilet (close-coupled) | 37 × 66 × 80 | 0.00 | 2772 → 2772 | 8 → 8 | 0 → 8 | standard | 4.2 | — |
| bathroom-bin · Bathroom bin (push-top lid) | 24 × 17 × 31 | 0.00 | 3396 → 3396 | 4 → 4 | 0 → 4 | brushed metal | 5.4 | — |
| bath-mirror-round · Round bathroom mirror (LED backlit) | 60 × 3.5 × 60 | 0.00 | 575 → 575 | 3 → 3 | 1 → 3 | standard | 5.8 | thin |
| bath-mirror-led · LED anti-fog bathroom mirror | 80 × 3.5 × 60 | 0.00 | 390 → 486 | 5 → 5 | 1 → 5 | standard | 4.9 | thin |
| bath-mirror-arch · Arched bathroom mirror (black frame) | 50 × 3 × 90 | 0.00 | 2085 → 2085 | 3 → 3 | 1 → 3 | standard | 4.9 | thin, extent |
| mirror-cabinet · Bathroom mirror cabinet (2 doors) | 70 × 15 × 70 | 0.00 | 114 → 786 | 7 → 7 | 2 → 6 | standard | 4.9 | — |

## Decor

[See all pairs](sheets/fDecor.jpg) · Check small trims, fine strands and silhouette complexity.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| floor-lamp · Floor lamp (fabric shade) | 40 × 40 × 158 | 0.00 | 688 → 688 | 2 → 2 | 1 → 2 | metal powder, lamp shade | 2.6 | — |
| arc-lamp · Arc floor lamp | 118 × 36 × 192 | 0.00 | 1336 → 1336 | 3 → 3 | 1 → 3 | ceramic, metal powder, lamp shade | 4.6 | — |
| table-lamp · Table lamp (ceramic) | 28 × 28 × 44 | 0.00 | 400 → 400 | 3 → 3 | 1 → 3 | ceramic, metal brass, lamp shade | 4.4 | — |
| desk-lamp · Architect desk lamp | 18 × 44 × 52 | 0.00 | 1348 → 1348 | 3 → 3 | 1 → 3 | metal powder, metal brass, lamp shade | 9.9 | — |
| pendant-lamp · Pendant lamp (dome) | 42 × 42 × 110 | 0.00 | 3112 → 3112 | 4 → 4 | 1 → 4 | painted matte, metal powder, metal brass, lamp shade | 2.5 | — |
| wastebasket · Mesh wastebasket | 28 × 28 × 33 | 0.00 | 4592 → 4592 | 13 → 13 | 0 → 13 | standard | 38.9 | extent |
| christmas-tree · Christmas tree (decorated) | 130 × 130 × 210 | 1.39 | 91394 → 39394 | 19 → 19 | 0 → 19 | standard | 29.5 | budget |
| floor-mirror · Floor mirror (wooden frame) | 55 × 40 × 170 | 1.04 | 584 → 580 | 2 → 2 | 1 → 1 | wood walnut, mirror glass | 6.6 | — |
| room-divider · Folding room divider (4-panel) | 168 × 32 × 178 | 0.00 | 5312 → 4512 | 3 → 3 | 2 → 3 | wood walnut, sofa fabric linen, metal brass | 11.0 | — |
| fireplace-mantel · Decorative fireplace mantel | 120 × 34 × 104 | 0.00 | 2944 → 2624 | 4 → 4 | 2 → 3 | wood ash, sofa plinth, wood walnut, painted matte | 11.8 | extent |
| rug · Rug 160x230 | 160 × 230 × 1.2 | 0.16 | 784 → 764 | 2 → 2 | 2 → 2 | sofa fabric wool, sofa fabric linen | 4.0 | thin, extent |
| round-rug · Round rug 200 cm | 200 × 200 × 1.2 | 0.00 | 1232 → 1232 | 2 → 2 | 2 → 2 | sofa fabric wool, sofa fabric linen | 4.3 | thin, extent |

## Plants

[See all pairs](sheets/plants.jpg) · Check curled margins, overlapping leaves and the pot rim.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| bonsai · Potted plant (ficus bonsai) | 38 × 32 × 45 | 1.23 | 32596 → 16684 | 12 → 12 | 0 → 12 | standard | 21.5 | budget |
| monstera · Potted plant (monstera) | 75 × 70 × 95 | 2.33 | 2828 → 3212 | 8 → 9 | 0 → 9 | standard | 19.2 | extent |
| snake-plant · Potted plant (snake plant) | 36 × 36 × 80 | 8.48 | 1124 → 1508 | 7 → 8 | 0 → 8 | standard | 9.3 | — |
| fiddle-fig · Potted plant (fiddle-leaf fig, floor) | 60 × 55 × 165 | 0.56 | 3360 → 3744 | 9 → 10 | 0 → 10 | standard | 11.2 | — |
| areca-palm · Potted plant (areca palm) | 90 × 90 × 150 | 0.30 | 47016 → 19248 | 8 → 9 | 0 → 9 | standard | 29.6 | extent, budget |
| plant-stand · Ladder plant stand (3 tiers) | 62 × 40 × 92 | 0.00 | 6344 → 6284 | 3 → 3 | 1 → 3 | wood walnut, ceramic, painted matte | 18.9 | — |
| wall-plant · Wall planter (trailing) | 40 × 20 × 70 | 0.00 | 7068 → 7068 | 10 → 10 | 0 → 10 | standard | 16.7 | extent |

## Wall decor

[See all pairs](sheets/wallDecor.jpg) · Check frame overlap, inset art and grazing reflections.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| picture-frame · Picture frame (canvas) | 60 × 3 × 90 | 0.00 | 14 → 110 | 2 → 2 | 1 → 2 | standard | 51.3 | simple, thin |
| wall-mirror · Wall mirror (frameless, tiled) | 50 × 2.5 × 100 | 0.00 | 68 → 260 | 8 → 8 | 2 → 8 | standard | 3.1 | thin |
| wall-clock · Wall clock (round) | 30 × 4.5 × 30 | 0.00 | 304 → 304 | 7 → 7 | 0 → 2 | standard | 12.4 | extent |
| wall-lamp · Wall lamp (fabric shade) | 22 × 25 × 30 | 0.00 | 1592 → 1592 | 7 → 7 | 0 → 6 | standard | 8.0 | — |
| wall-spot-3 · Wall spotlight (3 heads) | 50 × 18 × 50 | 0.00 | 3288 → 3288 | 20 → 20 | 0 → 17 | standard | 6.2 | budget |
| gallery-frames · Gallery wall (3 frames) | 120 × 3 × 50 | 0.00 | 162 → 1314 | 5 → 5 | 3 → 5 | standard | 7.1 | thin |
| decor-shelf · Decor shelf (with ornaments) | 80 × 20 × 32 | 0.00 | 1510 → 2086 | 16 → 16 | 1 → 16 | standard | 7.5 | — |
| macrame · Macrame wall hanging | 50 × 3 × 80 | 0.00 | 218 → 218 | 3 → 3 | 1 → 3 | standard | 10.7 | thin |
| wall-baskets · Rattan wall baskets (set of 3) | 90 × 5 × 60 | 0.00 | 1404 → 1404 | 9 → 9 | 3 → 9 | standard | 26.3 | thin |

## Entertainment

[See all pairs](sheets/fFun.jpg) · Check cabinet edges, cloth, wood and small controls.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| upright-piano · Upright piano (with bench) | 148 × 62 × 118 | 1.13 | 8600 → 7524 | 4 → 4 | 0 → 4 | painted matte, metal brass | 15.3 | extent |
| pool-table · Pool table | 254 × 142 × 80 | 0.00 | 9144 → 8824 | 7 → 7 | 3 → 6 | wood walnut, sofa fabric wool, sofa plinth, painted matte, wood ash | 11.6 | — |
| rocking-horse · Rocking horse | 88 × 34 × 66 | 0.00 | 3452 → 3452 | 4 → 4 | 3 → 4 | wood ash, sofa fabric wool, metal powder | 13.3 | — |
| easel-stand · Wooden art easel (with canvas) | 62 × 68 × 165 | 0.00 | 864 → 764 | 4 → 4 | 2 → 4 | wood walnut, sofa fabric linen, painted matte | 7.5 | — |
| treadmill · Folding treadmill | 76 × 156 × 126 | 0.00 | 1816 → 1616 | 5 → 5 | 0 → 4 | metal powder, sofa plinth, metal brushed, painted matte | 11.4 | — |
| play-tent · Kids play tent | 120 × 120 × 165 | 0.00 | 1480 → 1480 | 4 → 4 | 4 → 4 | sofa fabric linen, wood ash, sofa fabric boucle | 7.7 | — |
| exercise-bike · Indoor exercise bike | 54 × 110 × 116 | 0.00 | 2408 → 2308 | 3 → 3 | 0 → 3 | metal powder, metal brushed, painted matte | 11.4 | — |
| mahjong-table · Automatic mahjong table | 96 × 96 × 76 | 0.00 | 2696 → 2516 | 3 → 3 | 1 → 3 | painted matte, sofa fabric linen, metal brushed | 10.3 | — |

## Pets

[See all pairs](sheets/fPet.jpg) · Check soft inserts, enclosure joints and thin bars.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| cat-tree · Cat tree tower | 60 × 52 × 148 | 0.00 | 3800 → 3620 | 3 → 3 | 2 → 2 | sofa fabric boucle, sofa fabric linen, sofa plinth | 6.8 | — |
| pet-bed · Round pet bed | 70 × 70 × 22 | 0.00 | 2604 → 2604 | 3 → 3 | 2 → 3 | sofa fabric boucle, painted matte | 14.8 | — |
| dog-crate · Wooden dog crate | 92 × 62 × 70 | 0.00 | 5368 → 4668 | 3 → 3 | 2 → 3 | wood walnut, metal powder, sofa fabric boucle | 18.6 | — |
| litter-cabinet · Litter box cabinet | 90 × 50 × 68 | 0.00 | 1792 → 1708 | 4 → 4 | 2 → 3 | wood ash, metal brass, sofa plinth | 8.7 | extent |
| pet-feeder · Raised pet feeder (2 bowls) | 46 × 24 × 15 | 0.00 | 3344 → 3284 | 4 → 4 | 1 → 3 | wood walnut, metal brushed, painted matte, glass | 10.9 | extent |
| aquarium-stand · Aquarium tank on cabinet | 90 × 42 × 132 | 2.00 | 2368 → 2208 | 6 → 6 | 1 → 5 | metal powder, sofa fabric linen, painted matte, metal brushed, glass | 8.2 | — |

## Office electronics

[See all pairs](sheets/office.jpg) · Check the screen bezel and body edge reflections.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| monitor-27 · Monitor 27" | 62 × 20 × 46 | 0.00 | 38 → 230 | 4 → 4 | 0 → 4 | brushed metal, tv glass | 6.2 | — |
| laptop · Laptop (open) | 31 × 22 × 21 | 0.00 | 50 → 146 | 5 → 5 | 0 → 5 | brushed metal, tv glass | 8.4 | simple, extent |
| printer · Wireless printer | 43 × 34 × 18 | 0.00 | 6012 → 6012 | 10 → 10 | 0 → 10 | standard | 8.6 | — |

## Living room electronics

[See all pairs](sheets/living.jpg) · Check dark glass separation and grille detail.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| tv-55 · TV 55" | 123 × 25 × 77 | 0.00 | 50 → 146 | 5 → 5 | 0 → 5 | brushed metal, tv glass | 5.8 | simple |
| tv-wall-75 · Wall-mounted TV 75" | 168 × 6 × 96 | 0.00 | 26 → 122 | 3 → 3 | 0 → 3 | brushed metal, tv glass | 3.0 | simple, thin |
| smart-speaker · Bluetooth speaker | 30 × 18 × 19 | 0.00 | 3928 → 3928 | 16 → 16 | 0 → 16 | standard | 11.5 | extent, budget |
| robot · Robot vacuum | 35 × 35 × 10 | 0.00 | 208 → 208 | 2 → 2 | 0 → 2 | standard | 5.6 | extent |

## Climate

[See all pairs](sheets/climate.jpg) · Check vents, casings and rounded control edges.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| ac · Wall AC unit | 85 × 22 × 29 | 0.00 | 26 → 218 | 3 → 3 | 0 → 3 | standard | 3.1 | — |
| ac-tower · Floor AC unit | 50 × 35 × 180 | 0.00 | 16 → 112 | 3 → 3 | 0 → 3 | standard | 2.4 | simple |
| air-purifier · Air purifier | 26 × 26 × 56 | 0.00 | 5612 → 5612 | 11 → 11 | 0 → 11 | standard | 9.2 | — |
| humidifier · Floor humidifier | 24 × 24 × 46 | 0.00 | 2040 → 2040 | 7 → 7 | 0 → 6 | glass | 4.8 | — |
| tower-fan · Bladeless tower fan | 28 × 28 × 104 | 0.00 | 2332 → 2332 | 5 → 5 | 0 → 5 | standard | 5.4 | — |
| radiator · Radiator | 80 × 10 × 60 | 0.00 | 180 → 180 | 1 → 1 | 0 → 1 | standard | 3.8 | — |

## Laundry

[See all pairs](sheets/laundry.jpg) · Check drum, trim and panel separation.

| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |
|---|---|---:|---:|---:|---:|---|---:|---|
| washer · Front-load washer | 60 × 60 × 85 | 0.00 | 336 → 816 | 6 → 7 | 0 → 7 | brushed metal | 6.3 | — |
| dryer · Tumble dryer | 60 × 64 × 85 | 0.00 | 338 → 818 | 7 → 8 | 0 → 8 | brushed metal | 6.5 | — |
| water-heater · Water heater 200 L | 57 × 57 × 160 | 0.00 | 332 → 428 | 3 → 3 | 0 → 3 | standard | 2.2 | — |
