import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.skip(Boolean(process.env.BASE_URL), 'This suite uses the disposable workspace fixture.');

const sessionCookiesByRole = new Map();

async function signIn(page, admin = false) {
    const role = admin ? 'admin' : 'staff';
    if (sessionCookiesByRole.has(role)) {
        await page.context().addCookies(sessionCookiesByRole.get(role));
        await page.goto('/vouchers');
        await expect(page.getByRole('heading', { name: 'Voucher library' })).toBeVisible();
        return;
    }
    await page.goto('/login');
    await page.getByLabel('Username').fill(admin ? 'browser-tester' : 'browser-employee');
    await page.getByLabel('Password').fill(admin ? 'TemporaryBrowser123!' : 'BrowserEmployee123!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Voucher library' })).toBeVisible();
    sessionCookiesByRole.set(role, await page.context().cookies());
}

const yearTrigger = page => page.getByRole('button', { name: 'Years', exact: true });
const yearChoice = page => page.locator('#years-nav-choices').getByRole('link', { name: '2025', exact: true });
const firstPreview = page => page.getByRole('button', { name: 'Preview DV 75000001', exact: true });
const hoverNavIcon = { position: { x: 22, y: 22 } };
const railTab = page => page.locator('[data-rail-toggle]');

test('admins create years from Years without a duplicate in Manage records', async ({ page, isMobile }) => {
    await signIn(page, true);
    const activate = locator => isMobile ? locator.tap() : locator.click();
    const management = page.locator('#record-management');
    await activate(management.locator('summary'));
    await expect(management.getByRole('button', { name: 'Download selected' })).toBeVisible();
    await expect(management.locator('a[href$="/years/create"]')).toHaveCount(0);

    if (isMobile) await page.getByRole('button', { name: 'Navigation' }).tap();
    else await railTab(page).press('Enter');
    await activate(yearTrigger(page));
    await activate(page.getByRole('link', { name: 'Browse all years' }));
    await activate(page.getByRole('link', { name: 'New year', exact: true }));
    await expect(page.getByRole('heading', { name: 'New year folder' })).toBeVisible();
});

test('cargo ship fits the original Voucher Library header', async ({ page, isMobile }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, true);
    const header = page.locator('.voucher-library-heading');
    const chart = header.locator('.harbor-chart');
    const heading = header.getByRole('heading', { name: 'Voucher library' });
    const upload = header.getByRole('link', { name: 'Upload vouchers' });
    const layout = async () => Promise.all([
        header.boundingBox(), heading.boundingBox(), upload.boundingBox(),
        page.locator('.library-filters').boundingBox(), page.locator('.library-table').boundingBox(),
    ]);
    const initialLayout = await layout();
    const { width, height } = await chart.boundingBox();
    expect([width, height]).toEqual(isMobile ? [87, 30] : [116, 40]);

    const harbor = chart.locator('[data-cargo-harbor]');
    const ship = harbor.locator('img');
    let releaseScript;
    const delayScript = new Promise(resolve => { releaseScript = resolve; });
    await page.route('**/build/assets/app-*.js', async route => {
        await delayScript;
        await route.continue();
    });

    try {
        await page.reload({ waitUntil: 'commit' });
        await expect(harbor).toHaveCSS('height', `${height}px`);
        await expect(harbor).toHaveCSS('visibility', 'hidden');
        await expect(ship).toBeHidden();
        if (process.env.WORKSPACE_CAPTURE === '1') {
            await header.screenshot({ path: testInfo.outputPath('cargo-before-script.png') });
        }
    } finally {
        releaseScript();
    }
    await page.waitForLoadState('load');

    await expect(harbor).toBeVisible();
    await expect(harbor.locator('canvas')).toBeHidden();
    await expect(ship).toBeVisible();
    const harborBounds = await harbor.boundingBox();
    const headerBounds = await header.boundingBox();
    const uploadBounds = await upload.boundingBox();
    const shipBounds = await ship.boundingBox();
    expect(harborBounds.height).toBe(height);
    expect(shipBounds.y).toBeGreaterThanOrEqual(harborBounds.y);
    expect(harborBounds.x + harborBounds.width).toBeLessThanOrEqual(headerBounds.x + headerBounds.width);
    if (harborBounds.y + harborBounds.height > uploadBounds.y && uploadBounds.y + uploadBounds.height > harborBounds.y) {
        expect(harborBounds.x + harborBounds.width).toBeLessThan(uploadBounds.x);
        expect(harborBounds.x + harborBounds.width).toBeGreaterThan(uploadBounds.x - 24);
    }
    if (process.env.WORKSPACE_CAPTURE === '1') {
        await header.screenshot({ path: testInfo.outputPath('cargo-header.png') });
    }
    await harbor.evaluate(element => { element.style.display = 'none'; });
    expect(await layout()).toEqual(initialLayout);
});

test('cargo ship stays the same size and finishes its round trip at the pier', async ({ page }, testInfo) => {
    await signIn(page);
    await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, options) {
            return getContext.call(this, type, type === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options);
        };
    });
    const clockStart = new Date('2026-11-27T01:00:00Z');
    await page.clock.install({ time: clockStart });
    await page.clock.pauseAt(new Date(clockStart.getTime() + 1000));
    await page.reload();

    const supportsWebGL = await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')));
    test.skip(!supportsWebGL, 'WebGL2 is unavailable.');
    const harbor = page.locator('[data-cargo-harbor]');
    const canvas = harbor.locator('canvas');
    await expect.poll(async () => {
        await page.clock.runFor(16);
        return canvas.isVisible();
    }).toBe(true);
    await expect(harbor.locator('img')).toBeHidden();

    async function paintedShip() {
        return canvas.evaluate(source => {
            const copy = document.createElement('canvas');
            copy.width = source.clientWidth;
            copy.height = source.clientHeight;
            const context = copy.getContext('2d');
            context.drawImage(source, 0, 0, copy.width, copy.height);
            const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
            let left = copy.width;
            let right = -1;
            for (let index = 3; index < pixels.length; index += 4) {
                if (pixels[index] < 220) continue;
                const x = ((index - 3) / 4) % copy.width;
                left = Math.min(left, x);
                right = Math.max(right, x);
            }
            return { left, right, width: Math.max(0, right - left + 1) };
        });
    }

    const harborBounds = await harbor.boundingBox();
    const westPier = await harbor.locator('.cargo-harbor-pier-west').boundingBox();
    const eastPier = await harbor.locator('.cargo-harbor-pier-east').boundingBox();
    const westEdge = westPier.x + westPier.width - harborBounds.x;
    const eastEdge = eastPier.x - harborBounds.x;
    const firstFrame = await paintedShip();
    const shipWidth = (await harbor.locator('img').boundingBox()).width;
    expect.soft(firstFrame.width).toBeGreaterThanOrEqual(shipWidth - 4);
    if (process.env.WORKSPACE_CAPTURE === '1') {
        await harbor.screenshot({ path: testInfo.outputPath('cargo-moving.png') });
    }

    const samples = [firstFrame];
    let elapsed = 0;
    for (const time of [650, 1100, 1220, 1340, 1820, 2130, 2260, 2400, 2990, 3530, 3650, 4300]) {
        await page.clock.runFor(time - elapsed);
        elapsed = time;
        const sample = await paintedShip();
        samples.push(sample);
        if (time === 650) {
            await page.evaluate(() => {
                Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                document.dispatchEvent(new Event('visibilitychange'));
            });
            await page.clock.runFor(900);
            await expect(canvas).toBeVisible();
            expect(await paintedShip()).toEqual(sample);
            await page.evaluate(() => {
                Reflect.deleteProperty(document, 'hidden');
                document.dispatchEvent(new Event('visibilitychange'));
            });
        }
    }
    const widths = samples.map(sample => sample.width);
    expect.soft(Math.min(...widths), `Painted widths across the trip: ${widths.join(', ')}`).toBeGreaterThanOrEqual(firstFrame.width - 3);
    expect.soft(Math.max(...widths)).toBeLessThanOrEqual(firstFrame.width + 3);
    expect.soft(Math.min(...samples.map(sample => sample.left))).toBeLessThan(westEdge + 12);
    expect.soft(Math.max(...samples.map(sample => sample.right))).toBeGreaterThan(eastEdge - 12);

    await page.clock.runFor(600);
    await expect(canvas).toBeHidden();
    await expect(harbor.locator('img')).toBeVisible();
    const finalFrame = await harbor.locator('img').boundingBox();
    expect(finalFrame.width).toBe(shipWidth);
    expect(finalFrame.x - harborBounds.x - westEdge).toBeLessThan(12);
});

test('desktop sidebar is hidden until hovering the left tab and reveals icons only', async ({ page, isMobile }, testInfo) => {
    test.skip(isMobile, 'Desktop mouse interaction.');
    await page.setViewportSize({ width: 1920, height: 960 });
    await signIn(page);
    const rail = page.getByRole('navigation', { name: 'Main navigation' });
    const frame = page.locator('.workspace-nav-frame');
    const table = page.getByRole('table');
    const tableStart = await table.boundingBox();
    const tab = railTab(page);
    expect((await tab.boundingBox()).x).toBe(0);
    await expect(tab).toHaveAttribute('aria-expanded', 'false');
    await expect(rail).toHaveCount(0);
    await expect(frame).toHaveCSS('visibility', 'hidden');

    await tab.hover();
    await expect(tab).toHaveAttribute('aria-expanded', 'true');
    await expect(rail).toBeVisible();
    await expect.poll(async () => (await rail.boundingBox()).x).toBe(0);
    expect((await rail.boundingBox()).width).toBe(60);
    expect((await table.boundingBox()).x).toBe(tableStart.x);
    await expect(rail.locator('.workspace-nav-label').first()).toHaveCSS('opacity', '0');
    await rail.getByRole('link', { name: 'Payees' }).hover(hoverNavIcon);
    await expect(tab).toHaveAttribute('aria-expanded', 'true');
    if (process.env.WORKSPACE_CAPTURE === '1') {
        await page.screenshot({ path: testInfo.outputPath('desktop-compact-rail.png') });
    }

    await page.mouse.move(tableStart.x + 200, tableStart.y + 30);
    await expect(tab).toHaveAttribute('aria-expanded', 'false');
    await expect(rail).toHaveCount(0);
    await expect(frame).toHaveCSS('visibility', 'hidden');
    expect((await table.boundingBox()).x).toBe(tableStart.x);
});

test('hamburger opens a left overlay without shifting the voucher library', async ({ page, isMobile }, testInfo) => {
    if (!isMobile) await page.setViewportSize({ width: 1048, height: 627 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, true);
    const hamburger = page.getByRole('button', { name: 'Navigation' });
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const heading = page.getByRole('heading', { name: 'Voucher library' });
    const before = await heading.boundingBox();
    const toggleBounds = await hamburger.boundingBox();

    if (isMobile) await hamburger.tap();
    else await hamburger.press('Enter');

    await expect(hamburger).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toBeVisible();
    const panel = await nav.boundingBox();
    expect(panel.x).toBeCloseTo(toggleBounds.x, 0);
    expect(panel.y).toBeGreaterThan(toggleBounds.y + toggleBounds.height);
    expect(panel.width).toBeLessThan(page.viewportSize().width - panel.x * 2);
    expect(await heading.boundingBox()).toEqual(before);
    if (process.env.WORKSPACE_CAPTURE === '1') {
        await page.screenshot({ path: testInfo.outputPath('hamburger-left-overlay.png') });
    }

    if (isMobile) await page.locator('.brand-copy').tap();
    else {
        await expect(nav.getByRole('button', { name: 'Vouchers' })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(hamburger).toBeFocused();
    }
    await expect(hamburger).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toHaveCount(0);
    expect(await heading.boundingBox()).toEqual(before);
});

test('staff can toggle the navigation and use the Payees picker', async ({ page, isMobile }, testInfo) => {
    await signIn(page);
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const payees = nav.getByRole('link', { name: 'Payees', exact: true });

    if (isMobile) {
        const hamburger = page.getByRole('button', { name: 'Navigation' });
        await expect(payees).toHaveCount(0);
        await page.locator('.workspace-nav-slot').evaluate(slot => {
            slot.addEventListener('transitionrun', event => {
                if (event.propertyName === 'transform') slot.dataset.testTransition = 'running';
            });
        });
        await hamburger.tap();
        await expect(payees).toBeVisible();
        await expect(page.locator('.workspace-nav-slot')).toHaveAttribute('data-test-transition', 'running');
        await hamburger.tap();
        await expect(payees).toHaveCount(0);
        await hamburger.tap();
        await payees.tap();
    } else {
        const tab = page.getByRole('button', { name: 'Show navigation' });
        await tab.press('Space');
        await expect(payees).toBeVisible();
        await payees.focus();
        await page.keyboard.press('Escape');
        await expect(tab).toBeFocused();
        await expect(payees).toHaveCount(0);
        await tab.press('Enter');
        await payees.press('Enter');
    }

    const directory = page.getByRole('dialog', { name: 'Payees' });
    const search = directory.getByRole('searchbox', { name: 'Search payees' });
    const payeeName = 'Harbor Records and Equipment Supplier 11';
    const result = directory.getByRole('link', { name: payeeName + ' 1 voucher', exact: true });
    await expect(result).toBeVisible();
    if (process.env.WORKSPACE_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('payee-picker.png'), animations: 'disabled' });
    if (isMobile) await directory.getByRole('button', { name: 'Close payees' }).tap();
    else await page.keyboard.press('Escape');
    await expect(directory).toBeHidden();
    await expect(payees).toBeFocused();

    if (isMobile) await payees.tap();
    else await payees.press('Enter');
    await search.fill('Supplier 11');
    await directory.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(directory.getByRole('list', { name: 'Payees and voucher counts' }).getByRole('link')).toHaveCount(1);
    await result.click();
    await expect.poll(() => new URL(page.url()).searchParams.get('payee')).toBe(payeeName);
    await expect(page.getByRole('link', { name: /Remove Payee.+Supplier 11/ })).toBeVisible();
    await expect(page.locator('.voucher-record')).toHaveCount(1);
    await expect(page.locator('.voucher-record')).toContainText(payeeName);
});

test('reopening Payees before the previous close event still loads the search field', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Desktop keyboard interaction.');
    await signIn(page);
    await railTab(page).press('Enter');
    const payees = page.getByRole('link', { name: 'Payees', exact: true });
    await payees.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Payees' });
    const search = dialog.getByRole('searchbox', { name: 'Search payees' });
    await expect(search).toBeVisible();

    // Deliver the reopened directory only after the native close event has fired.
    let releaseResponse;
    const gate = new Promise(resolve => { releaseResponse = resolve; });
    await page.route('**/vouchers/payees', async route => {
        await gate;
        await route.continue();
    });
    try {
        await dialog.evaluate(async element => {
            const closed = new Promise(resolve => element.addEventListener('close', resolve, { once: true }));
            element.close();
            document.querySelector('[data-payee-picker-trigger]').click();
            await closed;
        });
    } finally {
        releaseResponse();
    }
    await expect(search).toBeVisible();
    await search.fill('Supplier 7');
    await search.press('Enter');
    await expect(dialog.getByRole('list', { name: 'Payees and voucher counts' }).getByRole('link')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Close payees' }).press('Enter');
    await expect(payees).toBeFocused();
});

async function openPdf(link, page, touch = false) {
    const href = await link.getAttribute('href');
    const context = page.context();
    const existingPages = new Set(context.pages());
    const response = context.waitForEvent('response', { predicate: response => response.url() === href
        && [200, 206].includes(response.status()) && response.headers()['content-type'] === 'application/pdf', timeout: 12000 });
    const download = page.waitForEvent('download', { timeout: 12000 }).then(async file => {
        expect(file.url()).toBe(href);
        expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe('%PDF-');
    });
    await Promise.all([
        Promise.any([response, download]),
        touch ? link.tap() : link.press('Enter'),
    ]);
    for (const tab of context.pages().filter(tab => !existingPages.has(tab))) await tab.close();
}

test('desktop hover, filters, selected voucher and PDF preserve the working position', async ({ page, isMobile }, testInfo) => {
    test.skip(isMobile, 'Desktop hover flow.');
    await signIn(page, true);
    const logo = await page.locator('.topbar .ppa-logo').evaluate(image => ({
        source: new URL(image.src).pathname,
        intrinsic: image.naturalWidth / image.naturalHeight,
        rendered: image.getBoundingClientRect().width / image.getBoundingClientRect().height,
    }));
    expect(logo.source).toBe('/images/ppa-logo.png');
    expect(logo.rendered).toBeCloseTo(logo.intrinsic, 2);
    const filters = page.getByRole('search').getByRole('combobox');
    await expect(filters).toHaveCount(5);
    const filterTops = await filters.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().top));
    expect(new Set(filterTops).size).toBe(1);
    const columns = await page.locator('.voucher-table thead th:visible').evaluateAll(headers => headers.map(header =>
        [header.textContent.trim(), header.getBoundingClientRect().width]));
    expect(Object.fromEntries(columns).Payee).toBe(Math.max(...columns.map(([, width]) => width)));
    const status = await page.request.get('/vouchers/amount-status');
    await railTab(page).hover();
    await page.getByRole('button', { name: 'Vouchers', exact: true }).hover(hoverNavIcon);
    await expect(page.locator('#vouchers-nav-choices [data-nav-category-count]')).toHaveText(String((await status.json()).category_manual_count));
    await page.mouse.move(4, 4);

    const trigger = yearTrigger(page);
    await railTab(page).hover();
    await trigger.hover(hoverNavIcon);
    await expect(yearChoice(page)).toBeVisible();
    const names = page.locator('#years-nav-choices .workspace-nav-years a');
    await expect(names).toHaveText(['2026', '2025']);
    const triggerBox = await trigger.boundingBox();
    const yearBox = await yearChoice(page).boundingBox();
    await page.mouse.move(triggerBox.x + triggerBox.width - 3, triggerBox.y + 15);
    await page.mouse.move(yearBox.x + 18, yearBox.y + 20, { steps: 6 });
    await expect(yearChoice(page)).toBeVisible();
    await yearChoice(page).click();
    await expect(page.getByRole('combobox', { name: 'Year', exact: true })).toHaveValue('2025');
    await railTab(page).hover();
    await trigger.hover(hoverNavIcon);
    await expect(yearChoice(page)).toHaveAttribute('aria-current', 'true');
    await page.getByRole('textbox', { name: 'Search vouchers' }).fill('Harbor Records');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Remove Year · 2025' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Remove Search · Harbor Records' })).toBeVisible();

    await page.getByRole('combobox', { name: 'Folder', exact: true }).selectOption('CHECK');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Remove Folder · CHECK' })).toBeVisible();
    await page.getByRole('link', { name: 'Remove Folder · CHECK' }).click();
    await expect(page.getByRole('link', { name: 'Remove Folder · CHECK' })).toHaveCount(0);

    const previewButton = page.getByRole('button', { name: 'Preview DV 75000007', exact: true });
    const panel = page.getByRole('complementary', { name: 'Selected voucher' });
    await expect(panel).toHaveCount(0);
    await previewButton.scrollIntoViewIfNeeded();
    const initialScroll = await page.evaluate(() => window.scrollY);
    await previewButton.click();
    await expect(panel).toContainText('75000007');
    await panel.getByRole('button', { name: 'Close voucher details' }).click();
    await expect(previewButton).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(initialScroll);

    await previewButton.click();
    await panel.getByRole('link', { name: 'Open PDF', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'DV 75000007' })).toBeVisible();
    await expect(page.locator('iframe[title="Voucher PDF"]')).toBeVisible();
    await openPdf(page.getByRole('link', { name: /Open PDF/ }), page);
    await page.getByRole('link', { name: /Voucher library/ }).click();
    await expect(page.getByRole('combobox', { name: 'Year', exact: true })).toHaveValue('2025');
    await expect(page.getByRole('textbox', { name: 'Search vouchers' })).toHaveValue('Harbor Records');
    await panel.getByRole('button', { name: 'Close voucher details' }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    if (process.env.WORKSPACE_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('vouchers-desktop.png') });
});

test('keyboard disclosure, year directory and row PDF work for staff', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Desktop keyboard flow.');
    await page.addInitScript(() => {
        window.harborTimes = [];
        new MutationObserver(changes => {
            for (const change of changes) {
                window.harborTimes.push({ active: change.target.hasAttribute('data-harbor-animating'), time: performance.now() });
            }
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-harbor-animating'] });
    });
    await signIn(page);
    await expect(page.getByRole('search').getByRole('combobox')).toHaveCount(4);
    await railTab(page).press('Enter');
    const trigger = yearTrigger(page);
    await trigger.focus();
    await trigger.press('Space');
    await expect(yearChoice(page)).toBeVisible();
    await trigger.press('Tab');
    await expect(page.locator('#years-nav-choices').getByRole('link', { name: '2026', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.press('Enter');
    const browse = page.getByRole('link', { name: 'Browse all years' });
    await browse.press('Enter');
    await expect(page.getByRole('heading', { name: 'Years', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New year' })).toHaveCount(0);
    const canDraw = await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')));
    if (canDraw) {
        await expect.poll(() => page.evaluate(() => window.harborTimes.map(mark => mark.active))).toEqual([true, false]);
        const duration = await page.evaluate(() => window.harborTimes[1].time - window.harborTimes[0].time);
        expect(duration).toBeGreaterThanOrEqual(205);
    }
    await expect(page.locator('.harbor-chart canvas')).toBeHidden();
    await page.getByRole('link', { name: /2025 View vouchers/ }).press('Enter');
    await expect(page.getByRole('combobox', { name: 'Year', exact: true })).toHaveValue('2025');
    await firstPreview(page).press('Enter');
    const panel = page.getByRole('complementary', { name: 'Selected voucher' });
    await expect(panel.getByRole('heading')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(firstPreview(page)).toBeFocused();
    await page.getByRole('link', { name: 'Open PDF for DV 75000001' }).press('Enter');
    await expect(page.getByRole('heading', { name: 'DV 75000001' })).toBeVisible();
    await openPdf(page.getByRole('link', { name: /Open PDF/ }), page);
    await page.getByRole('link', { name: /Voucher library/ }).press('Enter');
    await expect(page.getByRole('combobox', { name: 'Year', exact: true })).toHaveValue('2025');
});

test('phone navigation and voucher PDF work by touch with reduced motion', async ({ page, isMobile }, testInfo) => {
    test.skip(!isMobile, 'Phone touch flow.');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, true);
    const hamburger = page.getByRole('button', { name: 'Navigation' });
    await expect(yearTrigger(page)).toHaveCount(0);
    await hamburger.tap();
    await yearTrigger(page).tap();
    await page.getByRole('link', { name: 'Browse all years' }).tap();
    await expect(page.getByRole('heading', { name: 'Years', exact: true })).toBeVisible();
    await expect(page.locator('.harbor-chart canvas')).toBeHidden();
    await page.getByRole('link', { name: /2025 View vouchers/ }).tap();
    await expect(page.getByRole('combobox', { name: 'Year', exact: true })).toHaveValue('2025');
    await expect(page.locator('.harbor-chart canvas')).toBeHidden();
    await firstPreview(page).tap();
    const panel = page.getByRole('complementary', { name: 'Selected voucher' });
    await expect(panel).toContainText('75000001');
    await panel.getByRole('button', { name: 'Close voucher details' }).tap();
    const pdfRequests = [];
    page.context().on('request', request => {
        if (request.method() === 'GET' && /\/vouchers\/\d+\/pdf$/.test(new URL(request.url()).pathname)) {
            pdfRequests.push(request);
        }
    });
    await page.getByRole('link', { name: 'Open PDF for DV 75000001' }).tap();
    await expect(page.getByRole('heading', { name: 'DV 75000001' })).toBeVisible();
    await expect(page.locator('iframe[title="Voucher PDF"]')).toHaveCount(0);
    expect(pdfRequests).toHaveLength(0);
    await openPdf(page.getByRole('link', { name: /Open PDF/ }), page, true);
    expect(pdfRequests.length).toBeGreaterThan(0);
    expect(pdfRequests.filter(request => !request.headers().range).length).toBeLessThanOrEqual(1);
    await page.getByRole('link', { name: /Voucher library/ }).tap();
    await expect(page.getByRole('combobox', { name: 'Year', exact: true })).toHaveValue('2025');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => innerWidth));
    await page.evaluate(() => window.scrollTo(0, 0));
    if (process.env.WORKSPACE_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('vouchers-phone.png') });
});

async function contrast(locator) {
    return locator.evaluate(element => {
        const rgb = value => value.match(/[\d.]+/g).map(Number);
        const luminance = value => {
            const channels = rgb(value).slice(0, 3).map(value => {
                const channel = value / 255;
                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
        };
        let background = 'rgb(255, 255, 255)';
        for (let parent = element; parent; parent = parent.parentElement) {
            const candidate = getComputedStyle(parent).backgroundColor;
            if (rgb(candidate)[3] !== 0) {
                background = candidate;
                break;
            }
        }
        const colors = [luminance(getComputedStyle(element).color), luminance(background)].sort((a, b) => b - a);
        return (colors[0] + 0.05) / (colors[1] + 0.05);
    });
}

test('default, hovered and selected text meet 4.5 to 1 contrast', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Hover contrast uses a mouse.');
    await signIn(page, true);
    const row = page.locator('.voucher-record', { hasText: '75000001' });
    const amount = row.locator('td.amount');
    const month = row.locator('.voucher-month');
    for (const text of [page.getByRole('link', { name: 'Upload vouchers' }), page.getByText('Check / ADA', { exact: true }).first(), amount, month]) {
        expect(await contrast(text)).toBeGreaterThanOrEqual(4.5);
    }
    await row.hover();
    for (const text of [amount, month]) expect(await contrast(text)).toBeGreaterThanOrEqual(4.5);
    await firstPreview(page).click();
    expect(await contrast(amount)).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(month)).toBeGreaterThanOrEqual(4.5);
    await railTab(page).hover();
    await yearTrigger(page).hover(hoverNavIcon);
    await expect(yearChoice(page)).toBeVisible();
    await yearChoice(page).hover();
    expect(await contrast(yearChoice(page))).toBeGreaterThanOrEqual(4.5);
    await yearChoice(page).click();
    await railTab(page).hover();
    await yearTrigger(page).hover(hoverNavIcon);
    expect(await contrast(yearChoice(page))).toBeGreaterThanOrEqual(4.5);
});

for (const admin of [true, false]) {
    test((admin ? 'Admin' : 'Staff') + ' can download across pages and by period', async ({ page, isMobile }) => {
        await signIn(page, admin);
        await page.goto('/vouchers?q=Harbor');
        const panel = page.locator('#record-management');
        const selected = page.locator('[data-select-pdf]');
        const count = page.locator('#selected-pdf-count');
        const dialog = page.getByRole('dialog', { name: 'Review vouchers' });
        const activate = async locator => isMobile ? locator.tap() : locator.click();
        await activate(panel.locator('summary'));
        await expect(page.locator('#delete-selected-button')).toHaveCount(admin ? 1 : 0);
        await activate(selected.first());
        await expect(count).toHaveText('1 PDF selected');
        await activate(page.getByRole('link', { name: 'Page 2', exact: true }));
        await expect(selected.first()).toBeVisible();
        await expect(selected.first()).not.toBeChecked();
        await activate(page.locator('#select-page-pdfs'));
        await expect(count).toHaveText('4 PDFs selected');
        await activate(page.locator('#select-page-pdfs'));
        await expect(count).toHaveText('1 PDF selected');
        await activate(selected.first());
        await activate(page.getByRole('link', { name: 'Previous' }));
        await expect(selected.first()).toBeChecked();
        await expect(count).toHaveText('2 PDFs selected');
        await page.reload();
        await expect(selected.first()).toBeChecked();
        await activate(panel.locator('summary'));
        await activate(panel.locator('summary'));
        await expect(selected.first()).toBeChecked();
        await page.getByRole('search').getByPlaceholder('Search vouchers').fill('75000022');
        await activate(page.getByRole('search').getByRole('button', { name: 'Search', exact: true }));
        await expect(count).toHaveText('2 PDFs selected');
        await expect(selected.first()).not.toBeChecked();
        await activate(panel.getByRole('button', { name: 'Download selected' }));
        await expect(dialog.getByRole('listitem')).toHaveCount(2);
        await expect(dialog).toContainText('75000001');
        await expect(dialog).toContainText('75000021');
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const download = page.waitForEvent('download');
        await activate(dialog.getByRole('button', { name: 'Download ZIP' }));
        const zip = await download;
        expect(zip.suggestedFilename()).toBe('Vouchers-selected.zip');
        const bytes = await readFile(await zip.path());
        expect(bytes.includes('workspace-1.pdf')).toBe(true);
        expect(bytes.includes('workspace-21.pdf')).toBe(true);
        expect(bytes.includes('workspace-22.pdf')).toBe(false);
        await activate(panel.getByRole('button', { name: 'Clear selection' }));
        await expect(count).toHaveText('0 PDFs selected');
        await panel.getByLabel('Download year').selectOption('2026');
        await panel.getByLabel('Download month').selectOption('3');
        await panel.getByLabel('Download folder').selectOption('CHECK');
        await activate(panel.getByRole('button', { name: 'Review period' }));
        await expect(dialog.getByRole('listitem')).toHaveCount(1);
        await expect(dialog).toContainText('75000012');
        const period = page.waitForEvent('download');
        await activate(dialog.getByRole('button', { name: 'Download ZIP' }));
        expect((await period).suggestedFilename()).toBe('Vouchers-2026-03-CHECK.zip');
        await page.reload();
        await expect(selected.first()).not.toBeChecked();
    });
}

test('keyboard review can be cancelled and selections are private to this login', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Desktop keyboard interaction.');
    await signIn(page, true);
    await page.goto('/vouchers?q=Harbor');
    const summary = page.locator('#record-management summary');
    const boxes = page.locator('[data-select-pdf]');
    await summary.press('Enter');
    await boxes.first().press('Space');
    await page.getByRole('link', { name: 'Page 2', exact: true }).press('Enter');
    await boxes.first().press('Space');
    await page.locator('#delete-selected-button').press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Review vouchers' });
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(dialog.getByRole('button', { name: 'Move to recycle bin' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(boxes.first()).toBeChecked();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Username')).toBeVisible();
    sessionCookiesByRole.delete('admin');
    await signIn(page);
    await summary.press('Enter');
    await expect(page.locator('#selected-pdf-count')).toHaveText('0 PDFs selected');
    await expect(page.locator('[data-select-pdf]:checked')).toHaveCount(0);
});

test('admin confirms a two-page selection and can restore just those records', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The desktop and mobile forms use the same recycle endpoint.');
    await signIn(page, true);
    await page.goto('/vouchers?q=Harbor');
    const first = page.locator('[data-select-pdf]').first();
    const ids = [];
    await page.locator('#record-management summary').click();
    ids.push(Number(await first.getAttribute('value')));
    await first.check();
    await page.getByRole('link', { name: 'Page 2', exact: true }).click();
    ids.push(Number(await first.getAttribute('value')));
    await first.check();
    await page.locator('#delete-selected-button').click();
    const review = page.getByRole('dialog', { name: 'Review vouchers' });
    await expect(review.getByRole('listitem')).toHaveCount(2);
    await expect(review).toContainText('75000001');
    await expect(review).toContainText('75000021');
    await review.getByRole('button', { name: 'Move to recycle bin' }).click();
    await expect(page.getByText(/2 voucher\(s\) and PDF\(s\) moved to the recycle bin from your selection/)).toBeVisible();
    await page.locator('#record-management summary').click();
    await expect(page.locator('#selected-pdf-count')).toHaveText('0 PDFs selected');
    const token = await page.locator('#delete-selected-form [name=_token]').inputValue();
    const response = await page.request.post('/recycle-bin/restore-selected', {
        data: { voucher_ids: ids, _token: token }, maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    await page.goto('/vouchers?q=Harbor');
    await expect(page.locator('.voucher-pagination')).toContainText('23 vouchers');
});
