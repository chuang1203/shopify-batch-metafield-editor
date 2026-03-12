#!/usr/bin/env node
const fs = require('fs');
const { chromium } = require('playwright');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const part = argv[i];
    if (!part.startsWith('--')) {
      continue;
    }
    const key = part.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
      continue;
    }
    args[key] = next;
    i += 1;
  }
  return args;
}

function normalizeTitle(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function requireArg(args, name) {
  if (!args[name]) {
    throw new Error(`Missing required argument --${name}`);
  }
  return args[name];
}

async function collectProductLinks(page, listUrl, dataByTitle, maxPages) {
  const found = new Map();
  await page.goto(listUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);

  for (let pageNo = 1; pageNo <= maxPages; pageNo += 1) {
    const productLinks = await page.evaluate(() =>
      Array.from(document.querySelectorAll('a[href*="/products/"]'))
        .map((a) => ({ text: (a.innerText || '').trim(), href: a.href }))
        .filter((item) => item.text && /\/products\/\d+$/.test(item.href))
    );

    for (const link of productLinks) {
      const key = normalizeTitle(link.text);
      if (dataByTitle.has(key) && !found.has(key)) {
        found.set(key, { title: link.text, url: link.href });
      }
    }

    console.log(`COLLECT ${found.size}/${dataByTitle.size} after list page ${pageNo}`);
    if (found.size >= dataByTitle.size) {
      break;
    }

    const nextButton = page.getByRole('button', { name: 'Next' }).last();
    const canNext =
      (await nextButton.isVisible().catch(() => false)) &&
      (await nextButton.isEnabled().catch(() => false));
    if (!canNext) {
      break;
    }

    const beforeHref = productLinks[0] ? productLinks[0].href : '';
    await nextButton.click();
    await page.waitForTimeout(2500);
    for (let i = 0; i < 20; i += 1) {
      const afterHref = await page.evaluate(() => {
        const first = document.querySelector('a[href*="/products/"]');
        return first ? first.href : '';
      });
      if (afterHref && afterHref !== beforeHref) {
        break;
      }
      await page.waitForTimeout(500);
    }
  }

  return [...found.values()];
}

async function setFocusedMetafield(page, buttonName, text) {
  if (!text) {
    return;
  }
  const button = page.getByRole('button', { name: buttonName }).first();
  const exists = await button.isVisible().catch(() => false);
  if (!exists) {
    throw new Error(`Missing metafield button: ${buttonName}`);
  }
  await button.evaluate((el) => el.click());
  await page.waitForTimeout(700);
  await page.keyboard.press('Meta+A').catch(() => {});
  await page.keyboard.press('Control+A').catch(() => {});
  await page.keyboard.insertText(text);
  await page.waitForTimeout(500);
}

async function setSizeChart(page, options) {
  if (!options.sizeChart) {
    return;
  }
  const button = page.getByRole('button', { name: options.sizeChartButtonLabel }).first();
  if (!(await button.isVisible().catch(() => false))) {
    throw new Error(`Missing Size Chart metafield button: ${options.sizeChartButtonLabel}`);
  }
  await button.evaluate((el) => el.click());
  await page.waitForTimeout(500);
  const trigger = page
    .getByRole('button', { name: new RegExp(`Select page|${options.sizeChart}`, 'i') })
    .first();
  await trigger.evaluate((el) => el.click());
  await page.waitForTimeout(500);
  const option = page.getByRole('option', { name: options.sizeChart }).first();
  if (await option.isVisible().catch(() => false)) {
    await option.evaluate((el) => el.click());
  } else {
    throw new Error(`Missing Size Chart option: ${options.sizeChart}`);
  }
  await page.waitForTimeout(500);
}

async function setThemeTemplate(page, options) {
  if (!options.themeTemplate) {
    return;
  }
  const changed = await page.evaluate(
    ({ value, label }) => {
      const select = document.querySelector(`s-internal-select[label="${label}"]`);
      if (!select) {
        return false;
      }
      select.value = value;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    { value: options.themeTemplate, label: options.themeTemplateLabel }
  );
  if (!changed) {
    throw new Error(`Missing Theme template select: ${options.themeTemplateLabel}`);
  }
  await page.waitForTimeout(400);
}

async function saveProduct(page) {
  const saveButton = page.locator('button[aria-label="Save"]').first();
  const canSave =
    (await saveButton.isVisible().catch(() => false)) &&
    (await saveButton.isEnabled().catch(() => false));
  if (!canSave) {
    return;
  }
  await saveButton.evaluate((el) => el.click());
  await page.waitForTimeout(1200);
  const modalSave = page.getByRole('button', { name: /Save product/i }).first();
  if (await modalSave.isVisible().catch(() => false)) {
    await modalSave.evaluate((el) => el.click());
  }
  await page.waitForTimeout(4500);
}

async function updateProduct(page, product, index, total, options, dataByTitle) {
  const data = dataByTitle.get(normalizeTitle(product.title));
  if (!data) {
    console.log(`SKIP ${index}/${total} ${product.title} (no local data)`);
    return;
  }

  console.log(`START ${index}/${total} ${product.title}`);
  await page.goto(product.url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  await setFocusedMetafield(page, options.careButtonLabel, options.careText);
  await setSizeChart(page, options);
  await setFocusedMetafield(page, options.modelFitButtonLabel, options.modelFit);
  await setFocusedMetafield(page, options.detailButtonLabel, data.detail_hightlights);
  if (data.clothing_fit) {
    await setFocusedMetafield(page, options.fitButtonLabel, data.clothing_fit);
  }
  await setThemeTemplate(page, options);
  await saveProduct(page);
  console.log(`DONE ${index}/${total} ${product.title}`);
}

async function main() {
  const args = parseArgs(process.argv);
  const profileDir = requireArg(args, 'profile-dir');
  const listUrl = requireArg(args, 'list-url');
  const mapPath = requireArg(args, 'map');
  const maxPages = Number(args['max-pages'] || 20);
  const headless = String(args.headless || 'false') === 'true';

  const mapItems = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const dataByTitle = new Map(mapItems.map((item) => [normalizeTitle(item.title), item]));

  const options = {
    careText: args['care-text'] || '',
    sizeChart: args['size-chart'] || '',
    modelFit: args['model-fit'] || '',
    themeTemplate: args['theme-template'] || '',
    careButtonLabel: args['care-button-label'] || 'Edit Care Instruction metafield',
    sizeChartButtonLabel: args['size-chart-button-label'] || 'Edit Size Chart metafield',
    modelFitButtonLabel: args['model-fit-button-label'] || 'Edit Model fit metafield',
    detailButtonLabel: args['detail-button-label'] || 'Edit Detail Hightlights metafield',
    fitButtonLabel: args['fit-button-label'] || 'Edit Clothing Fit metafield',
    themeTemplateLabel: args['theme-template-label'] || 'Theme template',
  };

  const context = await chromium.launchPersistentContext(profileDir, {
    headless,
    viewport: { width: 1440, height: 1100 },
  });

  try {
    const page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(25000);

    const links = await collectProductLinks(page, listUrl, dataByTitle, maxPages);
    const foundKeys = new Set(links.map((link) => normalizeTitle(link.title)));
    const missing = mapItems
      .filter((item) => !foundKeys.has(normalizeTitle(item.title)))
      .map((item) => item.title);

    for (const title of missing) {
      console.log(`MISSING ${title}`);
    }

    const failures = [];
    for (let i = 0; i < links.length; i += 1) {
      try {
        await updateProduct(page, links[i], i + 1, links.length, options, dataByTitle);
      } catch (error) {
        console.log(`FAIL ${i + 1}/${links.length} ${links[i].title}: ${error.message}`);
        failures.push({ title: links[i].title, url: links[i].url, error: error.message });
      }
    }

    console.log(
      `COMPLETE success=${links.length - failures.length} failed=${failures.length} missing=${missing.length}`
    );
    if (failures.length) {
      console.log(JSON.stringify(failures, null, 2));
    }
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
