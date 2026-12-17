export function initializeVoucherSelection() {
    const key = 'voucher-library.selection';
    const panel = document.querySelector('#record-management');
    const clearStorage = () => {
        try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    };
    document.querySelector('form[action$="/logout"]')?.addEventListener('submit', clearStorage);
    if (!panel) return;

    const boxes = [...document.querySelectorAll('[data-select-pdf]')];
    const selectPage = panel.querySelector('#select-page-pdfs');
    const count = panel.querySelector('#selected-pdf-count');
    const download = panel.querySelector('#download-selected');
    const clear = panel.querySelector('#clear-selection');
    const remove = panel.querySelector('#delete-selected-button');
    const period = panel.querySelector('#period-selection');
    const dialog = panel.querySelector('#voucher-review');
    const list = dialog.querySelector('ul');
    const total = dialog.querySelector('#review-total');
    const archive = dialog.querySelector('form');
    const confirm = dialog.querySelector('[data-confirm-review]');
    const warning = panel.querySelector('#selection-error');
    const owner = panel.dataset.selectionKey;
    let selected = new Set();
    let pending;
    let reviewed;

    function storageWarning() {
        warning.hidden = false;
        warning.textContent = 'Browser storage is unavailable. Selections will only last on this page.';
    }

    function render() {
        let visible = 0;
        for (const box of boxes) {
            box.checked = selected.has(Number(box.value));
            if (box.checked) visible++;
        }
        selectPage.indeterminate = visible > 0 && visible < boxes.length;
        selectPage.checked = visible > 0 && visible === boxes.length;
        count.textContent = selected.size + (selected.size === 1 ? ' PDF selected' : ' PDFs selected');
        download.disabled = clear.disabled = selected.size === 0;
        if (remove) remove.disabled = selected.size === 0;
    }

    function save() {
        render();
        try {
            sessionStorage.setItem(key, JSON.stringify({ owner, ids: [...selected], open: panel.open }));
        } catch { storageWarning(); }
    }

    function restore() {
        if (dialog.open) dialog.close();
        try {
            const saved = JSON.parse(sessionStorage.getItem(key));
            if (saved?.owner === owner && Array.isArray(saved.ids)) {
                selected = new Set(saved.ids.filter(id => Number.isSafeInteger(id) && id > 0));
                panel.open = saved.open === true;
            } else {
                clearStorage();
                selected.clear();
                panel.open = false;
            }
        } catch { storageWarning(); }
        render();
    }

    function setChecked(box, checked) {
        if (checked) selected.add(Number(box.value));
        else selected.delete(Number(box.value));
    }

    if (panel.hasAttribute('data-cleared')) clearStorage();
    restore();
    window.addEventListener('pageshow', restore);
    panel.addEventListener('toggle', save);
    selectPage.addEventListener('change', () => {
        for (const box of boxes) setChecked(box, selectPage.checked);
        save();
    });
    for (const box of boxes) {
        box.addEventListener('change', () => {
            setChecked(box, box.checked);
            save();
        });
    }
    clear.addEventListener('click', () => {
        selected.clear();
        save();
        selectPage.focus();
    });

    async function review(fields, deleting = false) {
        pending?.abort();
        const request = new AbortController();
        pending = request;
        reviewed = null;
        confirm.disabled = true;
        confirm.classList.toggle('danger', deleting);
        confirm.classList.toggle('secondary', !deleting);
        confirm.textContent = deleting ? 'Move to recycle bin' : 'Download ZIP';
        list.replaceChildren();
        list.hidden = true;
        total.textContent = 'Checking PDFs…';
        dialog.showModal();
        try {
            const response = await fetch(panel.dataset.review, {
                method: 'POST',
                signal: request.signal,
                headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-TOKEN': archive.elements._token.value },
                body: JSON.stringify(fields),
            });
            if ([401, 419].includes(response.status)) throw new Error('Your session expired. Reload the page and sign in again.');
            if (response.status === 429) throw new Error('Please wait a minute before requesting another download.');
            if (response.status === 422) throw new Error((await response.json()).message);
            if (!response.ok) throw new Error('Unable to check these PDFs. Please try again.');
            const data = await response.json();
            if (request.signal.aborted) return;
            const size = data.bytes >= 1073741824 ? (data.bytes / 1073741824).toFixed(2) + ' GB'
                : data.bytes >= 1048576 ? (data.bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(data.bytes / 1024) + ' KB';
            const summary = data.count + (data.count === 1 ? ' PDF' : ' PDFs') + ' · ' + size;
            total.textContent = deleting ? summary + '. All listed vouchers will move to the recycle bin, including those on other pages.'
                : summary + ' in one ZIP file.' + (data.bytes >= 1073741824 ? ' Large downloads can take several minutes.' : '');
            for (const record of data.records) {
                const item = document.createElement('li');
                const detail = document.createElement('span');
                detail.textContent = 'DV ' + record.dv + ' · Check / ADA ' + record.check + ' · ' + record.folder;
                item.append(record.payee, detail);
                list.append(item);
            }
            list.hidden = false;
            list.scrollTop = 0;
            reviewed = { deleting, fields: { ...fields, snapshot: data.snapshot } };
            confirm.disabled = false;
        } catch (error) {
            if (!request.signal.aborted) total.textContent = error instanceof TypeError || error instanceof SyntaxError
                ? 'Unable to check these PDFs. Check your connection and try again.' : error.message;
        }
    }

    const selection = () => ({ scope: 'selected', selection: JSON.stringify([...selected]) });
    download.addEventListener('click', () => review(selection()));
    remove?.addEventListener('click', () => review(selection(), true));
    period.addEventListener('submit', event => {
        event.preventDefault();
        review({
            scope: 'period',
            year: period.elements.download_year.value,
            month: period.elements.download_month.value,
            type: period.elements.download_type.value,
        });
    });
    dialog.querySelector('[data-dismiss-review]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        if (!dialog.open) pending?.abort();
    });
    archive.addEventListener('submit', event => {
        event.preventDefault();
        if (!reviewed) return;
        const form = reviewed.deleting ? panel.querySelector('#delete-selected-form') : archive;
        for (const input of form.querySelectorAll('input:not([name^="_"])')) {
            input.disabled = !(input.name in reviewed.fields);
            input.value = reviewed.fields[input.name] ?? '';
        }
        reviewed = null;
        confirm.disabled = true;
        dialog.close();
        form.submit();
    });
}
