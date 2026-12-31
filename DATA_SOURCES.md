# Card data and image sources

## Runtime source

RiftList ships a normalized snapshot at `public/data/cards.json` and optimized WebP thumbnails under `public/images/`. The deployed app makes no card-data API calls. This is intentional: GitHub Pages remains fully static, matching is fast, and a previously loaded app can work without a network connection.

## Upstream data

The snapshot is extracted directly from Riot’s public [Riftbound card gallery](https://playriftbound.com/en-us/card-gallery/). `scripts/fetch_cards.py` reads the card records embedded in the gallery’s Next.js page data and writes a temporary local `scripts/cards.json`; it is based on the approach published by [slimtreble/Riftbound-card-data](https://github.com/slimtreble/Riftbound-card-data). The sync script keeps only the fields needed for matching, display, and export. Legends are named by title only, so their champion is stored separately, taken from the last gallery tag.

The repository’s `scripts/sync-card-data.mjs` script:

1. Reads the `cards.json` snapshot generated from the official gallery.
2. Validates and normalizes the records used by RiftList.
3. Requests 320-pixel WebP renditions from the public Riot/Sanity asset source.
4. Writes a self-contained catalog whose cards point at those local thumbnails.

Local thumbnails are required for reliable client-side PNG export. The original Riot CDN images can be displayed cross-origin, but their response headers do not permit a static site to read them back through an HTML canvas. Bundling small renditions avoids a proxy or backend and reduces the image payload from roughly 1 GB of originals to about 21 MB for the current full catalog.

## Supplemental printings

The upstream snapshot can briefly lag newly released special printings. RiftList keeps narrowly scoped supplements in `src/catalog.ts` when a verified printing is missing, and automatically stops adding one when upstream begins supplying it.

The current supplement is Vendetta `VEN-192*/166`, **Nasus, Curator of the Sands (Signed Showcase)**. Its printing metadata is corroborated by the public [Rift Atlas entry](https://riftatlas.com/card/VEN-192S), and its bundled preview comes from the public [TCGplayer image](https://tcgplayer-cdn.tcgplayer.com/product/709304_in_1000x1000.jpg). The ordinary `VEN-192/166` artwork remains sourced through the normal Riot gallery pipeline.

`src/special-cards.ts` holds the other printings that the gallery leaves out. Codes were checked against the numbers printed on the card images. A printing is skipped automatically once the gallery supplies the same ID or code.

- **K/DA Couture Collection** (`KDA`), **signed Radiance cards**, and **alternate and promo runes**: listed by the public [RiftHunt API](https://rifthunt.com/api/), with images from RiftHunt and TCGplayer. RiftHunt lists the runes from the Gift of the Rift bundle as `GRFT`, but the cards print `RAD R01c` to `RAD R06c`, so RiftList uses the printed code.
- **T1 Signature Edition** (`T1S`) and **T1 Player Bundle** (`T1A`): listed by [RiftCompare](https://riftcompare.com/guides/riftbound-t1-cards) and [OpenRift](https://openrift.app/sets/T1S), with images from RiftCompare. Only the signed Galio has its own signed image. The other four signed T1 cards show the unsigned image, which has the same artwork.
- **`SFD-119a/221`**, Jax, Unrelenting: dropped out of the gallery in December 2026, so it is kept here.

The promo runes `UNL-R03b`, `UNL-R04b`, and `UNL-R06b` show the matching Spiritforged image, because no Unleashed scan was available. To add a printing, put a 320-pixel WebP in `public/images/`, add an entry to `src/special-cards.ts`, and run `pnpm test`.

## Cards missing from the gallery

`scripts/sync-missing.mjs` compares the gallery with the public [RiftHunt API](https://rifthunt.com/api/) and writes the cards Riot does not show (yet) to `src/filled-cards.json`. This covers previews of a new set and cards the gallery leaves out. Riot's version always wins: RiftList ignores a filled card as soon as the gallery has it, and the next update removes it.

- Only sets that Riot itself lists are filled, and the card number must fit Riot's size of that set.
- The type, rarity, domains, and image must be valid. A reprint takes its details from the gallery.
- Plain runes, promo runes, and double-sided tokens are left out, because RiftHunt files some of them under another set than the one printed on the card. Cards with unusual numbers, such as `RAD-SP2/005`, are skipped with a warning.

Rejected cards, an outage, or a large drop never block the gallery update; the current cards stay in place.

## Promo cards

`scripts/sync-promos.mjs` imports organized play, judge, launch, and bundle promos from the public [RiftHunt API](https://rifthunt.com/api/) into `src/promo-cards.json`, with RiftHunt's 480-pixel WebP images. Promos print the same number as the regular card, so RiftList adds a label such as `Metal promo` and only selects one when a line asks for it.

RiftHunt is a community source, so each promo is checked before it is added:

- Its number and name must belong to the same card in the official gallery. The Secret Garden cards have their own numbers and are checked by name.
- Its image must be a valid WebP from RiftHunt's image host.
- Duplicates are rejected.

Rejected promos are listed as warnings in the workflow run. When RiftHunt is unavailable, or the number of promos drops by more than five percent, the current promos stay in place. If the new promos fail a test, the workflow restores the previous ones and continues with the gallery update. The script also warns about a new RiftHunt set it does not import.

## Refresh policy

The **Update Riftbound card data** GitHub Actions workflow runs every Tuesday at 04:23 UTC and can also be started manually. It synchronizes the catalog, filled cards, and promos, runs the tests and production build, commits only changed catalog assets, and deploys the refreshed Pages site. Existing thumbnails are reused when their image hash is unchanged.

The gallery sometimes lists one card twice and leaves another one out. The fetch script then loads the gallery again, up to six times, and combines the cards it found.

The sync is deterministic: an unchanged catalog preserves its generation timestamp and produces no commit. It rejects duplicate card IDs, catalog reductions above five percent, and updates containing more than 500 previously unseen card IDs. These limits make unexpectedly broad gallery changes fail for manual review instead of publishing automatically.

For local maintenance, run `python scripts/fetch_cards.py`, then `pnpm run data:sync`; review the resulting catalog and card count, and run `pnpm test` plus `pnpm run build` before committing changed assets.

## Offline behavior

`public/service-worker.js` caches the application shell and catalog during installation. Same-origin thumbnails are cached as the browser requests them, so cards that have been viewed remain available offline. A first visit and never-viewed card art still require a network connection.

## Rights and attribution

The RiftList [MIT License](./LICENSE) covers RiftList's original source code only. The dataset pipeline code is published by its author under its repository terms. Card names, rules data, artwork, and trademarks remain Riot Games property and are not relicensed by RiftList. RiftList is an unofficial, non-commercial fan project and is not endorsed by Riot Games.
