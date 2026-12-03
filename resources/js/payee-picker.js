export function initializePayeePicker() {
    const trigger = document.querySelector('[data-payee-picker-trigger]');
    const dialog = document.getElementById('payee-picker');
    if (!trigger || typeof dialog?.showModal !== 'function') return;

    const content = dialog.querySelector('[data-payee-content]');
    const status = dialog.querySelector('[data-payee-load-status]');
    const fallback = dialog.querySelector('[data-payee-fallback]');
    let pending;

    const isPlainClick = event => !event.defaultPrevented && event.button === 0
        && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

    async function loadDirectory(url, focusSelector) {
        pending?.abort();
        pending = new AbortController();
        const { signal } = pending;
        content.setAttribute('aria-busy', 'true');
        status.textContent = 'Loading payees…';
        status.hidden = false;
        fallback.hidden = true;

        try {
            const response = await fetch(url, { headers: { 'X-Payee-Picker': '1' }, signal });
            if (!response.ok || response.redirected) throw new Error('Payee directory unavailable');
            const markup = new DOMParser().parseFromString(await response.text(), 'text/html');
            const directory = markup.querySelector('[data-payee-directory]');
            if (signal.aborted) return;
            if (!directory) throw new Error('Missing payee directory');
            content.replaceChildren(directory);
            status.hidden = true;
            if (focusSelector) {
                (content.querySelector(focusSelector) ?? content.querySelector('[name="q"]'))?.focus();
            }
        } catch {
            if (signal.aborted) return;
            status.textContent = 'The payee list could not load.';
            fallback.hidden = false;
            if (!dialog.contains(document.activeElement)) fallback.focus();
        } finally {
            if (!signal.aborted) content.removeAttribute('aria-busy');
        }
    }

    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.addEventListener('click', event => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        dialog.showModal();
        content.replaceChildren();
        loadDirectory(trigger.href);
    });

    dialog.addEventListener('submit', event => {
        const form = event.target;
        if (!form.matches('.payee-search')) return;
        event.preventDefault();
        const url = new URL(form.action);
        url.search = new URLSearchParams(new FormData(form));
        loadDirectory(url, '[name="q"]');
    });

    dialog.addEventListener('click', event => {
        const link = event.target.closest('[data-payee-page]');
        if (!link || !isPlainClick(event)) return;
        event.preventDefault();
        loadDirectory(link.href, '.payee-list a');
    });

    dialog.addEventListener('close', () => {
        // A queued close event can arrive after the next opening.
        if (dialog.open) return;
        pending?.abort();
        trigger.focus({ preventScroll: true });
    });
}
