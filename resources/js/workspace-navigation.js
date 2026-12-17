const hoverDelay = 120;
const leaveDelay = 200;

export function initializeWorkspaceNavigation() {
    const nav = document.querySelector('[data-workspace-navigation]');
    const toggle = document.querySelector('[data-navigation-toggle]');
    if (!nav || !toggle) return;

    const narrow = matchMedia('(max-width: 1220px)');
    const hover = matchMedia('(hover: hover)');
    const slot = nav.closest('.workspace-nav-slot');
    const workspace = nav.closest('.workspace');
    const railToggle = slot.querySelector('[data-rail-toggle]');
    const groups = [...nav.querySelectorAll('[data-nav-group]')];
    let active = null;
    let pending = null;
    let openTimer;
    let closeTimer;
    let railCloseTimer;

    const triggerOf = group => group.querySelector('.workspace-nav-trigger');
    const isDesktopMouse = event => event.pointerType === 'mouse' && !narrow.matches && hover.matches;

    function show(group, visible) {
        triggerOf(group).setAttribute('aria-expanded', String(visible));
        const choices = group.querySelector('.workspace-nav-choices');
        choices.inert = !visible;
        choices.setAttribute('aria-hidden', String(!visible));
    }

    function cancelPending() {
        clearTimeout(openTimer);
        pending = null;
    }

    function close(restoreFocus = false) {
        clearTimeout(closeTimer);
        if (!active) return;
        if (restoreFocus) triggerOf(active).focus();
        show(active, false);
        active = null;
    }

    function open(group) {
        cancelPending();
        clearTimeout(closeTimer);
        if (active === group) return;
        close(Boolean(active?.contains(document.activeElement)));
        active = group;
        show(group, true);
    }

    function setNavigation(visible, restoreFocus = false) {
        clearTimeout(railCloseTimer);
        if (!visible) {
            cancelPending();
            close();
            if (restoreFocus) (narrow.matches ? toggle : railToggle).focus({ preventScroll: true });
        }
        slot.dataset.navigationExpanded = String(visible);
        nav.inert = !visible;
        nav.setAttribute('aria-hidden', String(!visible));
        toggle.setAttribute('aria-expanded', String(visible));
        railToggle.setAttribute('aria-expanded', String(visible));
        const label = visible ? 'Hide navigation' : 'Show navigation';
        railToggle.setAttribute('aria-label', label);
        railToggle.title = label;
    }

    railToggle.addEventListener('pointerenter', event => {
        if (isDesktopMouse(event)) setNavigation(true);
    });
    slot.addEventListener('pointerenter', () => clearTimeout(railCloseTimer));
    slot.addEventListener('pointerleave', event => {
        if (!isDesktopMouse(event) || slot.dataset.navigationExpanded !== 'true') return;
        railCloseTimer = setTimeout(() => {
            if (!document.querySelector('dialog[open]')) setNavigation(false, nav.contains(document.activeElement));
        }, leaveDelay);
    });

    for (const group of groups) {
        const trigger = triggerOf(group);
        trigger.hidden = false;
        trigger.addEventListener('click', event => {
            const togglingByMouse = event.detail > 0 && hover.matches && !narrow.matches;
            cancelPending();
            if (active === group && !togglingByMouse) close();
            else open(group);
        });
        group.addEventListener('pointerenter', event => {
            if (event.pointerType !== 'mouse' || !hover.matches || narrow.matches) return;
            cancelPending();
            if (active === group) {
                clearTimeout(closeTimer);
                return;
            }
            if (active?.contains(document.activeElement)) return;
            pending = group;
            // Leaving an open trigger starts a grace period for traveling into its menu.
            openTimer = setTimeout(() => open(group), active ? leaveDelay : hoverDelay);
        });
        group.addEventListener('pointerleave', event => {
            if (event.pointerType !== 'mouse' || narrow.matches) return;
            if (pending === group) cancelPending();
            if (active !== group) return;
            clearTimeout(closeTimer);
            closeTimer = setTimeout(() => {
                if (!group.contains(document.activeElement) && active === group) close();
            }, leaveDelay);
        });
        group.addEventListener('focusout', event => {
            if (active === group && !group.contains(event.relatedTarget)
                && (narrow.matches || !group.matches(':hover'))) close();
        });
    }

    toggle.hidden = false;
    railToggle.hidden = false;
    workspace.dataset.navigationReady = '';
    toggle.addEventListener('click', event => {
        const opening = toggle.getAttribute('aria-expanded') !== 'true';
        setNavigation(opening);
        if (opening && event.detail === 0) triggerOf(groups[0]).focus({ preventScroll: true });
    });
    railToggle.addEventListener('click', () => setNavigation(railToggle.getAttribute('aria-expanded') !== 'true'));
    narrow.addEventListener('change', () => setNavigation(false, nav.contains(document.activeElement)));
    setNavigation(false);

    document.addEventListener('pointerdown', event => {
        if (event.target.closest('dialog[open]')) return;
        if (active && !active.contains(event.target)) close();
        if (!slot.contains(event.target) && !toggle.contains(event.target)) {
            setNavigation(false, nav.contains(document.activeElement));
        }
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.target.closest('dialog[open]')) return;
        cancelPending();
        if (active) {
            event.preventDefault();
            close(true);
        } else if (slot.dataset.navigationExpanded === 'true') {
            event.preventDefault();
            setNavigation(false, true);
        }
    });
}
