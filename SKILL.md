---
name: shopify-batch-metafield-editor
description: Batch-update existing Shopify products directly in Shopify Admin using browser automation. Use when CSV import did not populate metafields correctly, when products already exist in Shopify and need in-place edits, or when Codex needs to fill fields like Care Instruction, Size Chart, Model fit, Detail Hightlights, Clothing Fit, or Theme template from a local Shopify CSV or product sheet.
---

# Shopify Batch Metafield Editor

Use this skill to fix or populate Shopify product metafields for products that already exist in Shopify. Prefer a reusable Playwright profile when it already works, but in this store the most reliable fallback is native Chrome plus Admin GraphQL from the logged-in Shopify tab. When the user is actively browsing in Chrome, do not trust the frontmost tab: first locate the Shopify admin tab by URL, then run the GraphQL work there.

## Resources

- `scripts/build_metafield_map.py`
  Build a compact JSON map from a Shopify CSV. Use this as the source of truth for title-matched values such as `Detail Hightlights` and `Clothing Fit`.
- `scripts/bulk_update_shopify.js`
  Launch a persistent Playwright browser, collect matching product edit pages from the Shopify admin list, update requested metafields, and save each product.

## Best-practice path for this store

1. Use the local Shopify CSV as the source of truth for product `handle` and Shopify `Title`.
2. If the user provides an `.xlsx` workbook, join workbook rows to Shopify products by SKU prefix from the CSV, then write by exact `handle`.
3. In native Chrome fallback, update one product at a time with:
   - one `metafieldsSet` call for all metafields
   - one `productUpdate` call for `templateSuffix`
4. Persist one short JSON status blob per product into `localStorage`, then read that value back from the shell.
5. Never assume the active Chrome tab is Shopify Admin. Search all Chrome windows/tabs for `admin.shopify.com/store/<store>` first.

## Recommended execution order

1. Reuse a logged-in Playwright profile and run the UI updater.
2. If that fails because Shopify redirects to login, check whether the user's native Chrome is already logged in.
3. If native Chrome is logged in, locate the Shopify admin tab with AppleScript, inject small JavaScript payloads there, and call Admin GraphQL from page context using the page's CSRF token.

## Data preparation

- Prefer matching products by exact Shopify `handle`.
- Use normalized `Title` only as a fallback when the source does not contain a stable handle.
- If the source is an `.xlsx` workbook instead of a Shopify CSV, build a compact JSON array with only the fields you need, for example:
  - `title`
  - `handle`
  - `detail_hightlights`
  - `fabric_focus`
  - `clothing_fit`
- For Poco Blush seasonal workbooks, use the workbook as the source of truth for product-specific text and the Shopify CSV as the source of truth for:
  - `handle`
  - Shopify product `Title`
  - variant SKU prefixes used to join workbook rows to Shopify products
- If the workbook contains extra seasons or not-yet-imported SKUs, filter the map down to the products that actually exist in the target Shopify batch.

## Workflow

1. Confirm the store product list URL, for example `https://admin.shopify.com/store/<store>/products?selectedView=all`.
2. Confirm you have a logged-in browser profile to reuse. If the current Chrome session is not attachable, copy a previously logged-in Playwright profile and use that copy.
3. Build the local map from the Shopify CSV:

```bash
python3 ~/.codex/skills/shopify-batch-metafield-editor/scripts/build_metafield_map.py \
  --csv shopify_products_25ss.csv \
  --output /tmp/shopify_products_map.json
```

4. Run the browser updater if Playwright login reuse is already known-good:

```bash
node ~/.codex/skills/shopify-batch-metafield-editor/scripts/bulk_update_shopify.js \
  --profile-dir /tmp/shopify-playwright-profile-copy \
  --list-url 'https://admin.shopify.com/store/sckbrg-qt/products?selectedView=all' \
  --map /tmp/shopify_products_map.json \
  --care-text $'Handwash\nNot dryer safe\nNo chemical wash\nDo not iron hot\nDo not bleach' \
  --size-chart 'Clothing Size Guide' \
  --model-fit 'The model is 128cm tall, 24kg weight and is wearing size 130cm.' \
  --theme-template 'cloth'
```

5. If Playwright lands on Shopify login or Cloudflare instead of the product list, switch immediately to native Chrome fallback.
6. Read the result summary:
   - `DONE ...` means the product page saved successfully.
   - `MISSING ...` means the title did not exist in the Shopify product list.
   - `FAIL ...` means the product page was found but update or save failed.

## Native Chrome fallback

Use this when Playwright cannot inherit the Shopify login but the user's normal Chrome window is already logged in. This is the most reliable path for the `sckbrg-qt` store.

1. Find the Shopify Admin tab first instead of assuming the frontmost tab is correct:

```bash
osascript <<'APPLESCRIPT'
tell application "Google Chrome"
  set foundIt to false
  repeat with w in windows
    set tabIndex to 0
    repeat with t in tabs of w
      set tabIndex to tabIndex + 1
      set u to URL of t
      if u contains "admin.shopify.com/store/sckbrg-qt" then
        set active tab index of w to tabIndex
        set index of w to 1
        set foundIt to true
        exit repeat
      end if
    end repeat
    if foundIt then exit repeat
  end repeat
  if foundIt then get URL of active tab of front window
end tell
APPLESCRIPT
```

2. Read the CSRF token from the current Shopify Admin page:

```bash
osascript -e 'tell application "Google Chrome" to execute active tab of front window javascript "JSON.parse(document.querySelector(\"script[data-serialized-id=\\\"server-data\\\"]\")?.textContent || \"{}\").csrfToken || \"\""'
```

3. From page context, call Admin GraphQL at:
   - `/store/<store>/admin/api/2025-10/graphql.json`
4. Always send:
   - `credentials: 'include'`
   - header `X-CSRF-Token: <token from server-data>`
5. Keep each injected script small. Avoid giant all-batch payloads; they are less reliable in native Chrome injection.
6. Persist progress and results in `localStorage` so you can poll one product or one small batch from the shell.
7. When updating many products, prefer:
   - one short script per product
   - `metafieldsSet` with all metafields for that product
   - one separate `productUpdate` for `templateSuffix`

## Store-specific schema notes

Do not assume the CSV column names match the store's live metafield definitions. Query `metafieldDefinitions` first when there is any doubt.

Example product definitions seen in this store:

- `custom.detail_hightlights`: `rich_text_field`
- `custom.care_instruction`: `rich_text_field`
- `custom.model_fit`: `rich_text_field`
- `custom.fabric_focus`: `multi_line_text_field`
- `custom.clothing_features`: `rich_text_field`
- `custom.size_chart`: `page_reference`
- `Theme template`: product `templateSuffix`, not a metafield

Important:

- Some stores may still contain legacy data in `custom.clothing_fit` even when the active definition is `custom.clothing_features`.
- If both exist, prefer updating the live defined field and only mirror the legacy field when the store is already using it.
- For non-apparel accessory items such as socks, check `product.category` before updating constrained metafields. In this store, changing the product category to `Apparel & Accessories > Clothing Accessories` (`gid://shopify/TaxonomyCategory/aa-2`) allowed `custom.care_instruction`, `custom.model_fit`, `custom.clothing_features`, `custom.size_chart`, and `custom.detail_hightlights` to be written successfully.

Rich text values must be written as Shopify rich text JSON, not plain strings.

For simple one-paragraph content:

```json
{"type":"root","children":[{"type":"paragraph","children":[{"type":"text","value":"Example"}]}]}
```

For multi-line care instructions, write one paragraph per line.

For this store, the validated Care Instruction value used in native Chrome fallback is:

```text
Handwash
Not dryer safe
No chemical wash
Do not iron hot
Do not bleach
```

Page reference values must use the referenced page GID, for example the `Clothing Size Guide` page.

Theme template updates should use `productUpdate` with:

```json
{"templateSuffix":"cloth"}
```

Category fixes should also use `productUpdate` when needed:

```json
{"category":"gid://shopify/TaxonomyCategory/aa-2"}
```

## Rules

- Prefer exact Shopify `handle` over title matching whenever the CSV contains it.
- Treat the local Shopify CSV as the source of truth for `handle`, Shopify `Title`, and variant SKU joins.
- Treat the workbook or product sheet as the source of truth for product-specific text fields.
- Use Admin GraphQL for native Chrome fallback instead of manual DOM typing when the page is already logged in.
- In Chrome fallback, write progress after every product so long runs can be resumed or audited.
- Treat `MISSING` products as an inventory/import problem first, not a browser problem.
- If Shopify uses different button labels in a store, pass custom label arguments to the updater instead of editing the script.

## Field mapping defaults

- `Care Instruction`: button label `Edit Care Instruction metafield`
- `Size Chart`: button label `Edit Size Chart metafield`
- `Model fit`: button label `Edit Model fit metafield`
- `Detail Hightlights`: button label `Edit Detail Hightlights metafield`
- `Clothing Fit`: button label `Edit Clothing Fit metafield`
- `Theme template`: select label `Theme template`

Override any of these with CLI arguments if the store uses different labels:

```bash
--care-button-label
--size-chart-button-label
--model-fit-button-label
--detail-button-label
--fit-button-label
--theme-template-label
```

## Verification

- Check the final `success`, `failed`, and `missing` counts.
- Spot-check one updated product in Shopify Admin.
- Spot-check that `Care Instruction` was saved as five rich-text paragraphs, not one combined line.
- Spot-check that `Size chart` references the intended page GID or page title.
- If a few products failed, rerun them individually or inspect the field labels on one product page.
- If using GraphQL fallback, query one updated product afterward and verify the saved value shape, especially for `rich_text_field` and `page_reference`.

## Caveats

- This workflow updates products already present in Shopify. It does not create missing products.
- Product list pagination can hide products that were never imported successfully.
- The updater assumes Shopify admin DOM patterns similar to the current Shopify product edit UI.
- Native Chrome fallback can fail silently if the frontmost tab is not Shopify Admin; always reselect the correct tab before injection.
- Long AppleScript JavaScript payloads can fail with `missing value` or quoting errors. Prefer short scripts and per-product execution.
- Product subtype constraints may reject some metafield definitions. If that happens on non-apparel accessory items, try correcting `product.category` first before treating it as a hard blocker.
- In this store, socks products initially rejected `custom.care_instruction`, `custom.model_fit`, `custom.clothing_features`, `custom.size_chart`, and `custom.detail_hightlights` with `Owner subtype does not match the metafield definition's constraints.` Rewriting the category to `Clothing Accessories` and retrying resolved the issue.
