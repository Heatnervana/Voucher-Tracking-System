import {
    CanvasTexture, DoubleSide, MathUtils, Mesh, MeshBasicMaterial, OrthographicCamera,
    PlaneGeometry, Scene, SRGBColorSpace, WebGLRenderer,
} from 'three';

const travelTime = 2100;
const dockTime = 420;
const returnTime = travelTime + dockTime;
const duration = returnTime + travelTime;
const ease = amount => amount * amount * (3 - 2 * amount);

export function animateCargoHarbor(harbor, context, motion) {
    const canvas = harbor.querySelector('canvas');
    const illustration = harbor.querySelector('img');
    const route = harbor.querySelector('[data-cargo-route]');
    const westPier = harbor.querySelector('.cargo-harbor-pier-west');
    const eastPier = harbor.querySelector('.cargo-harbor-pier-east');
    const viewBox = route.ownerSVGElement.viewBox.baseVal;
    const routeLength = route.getTotalLength();

    const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    const scene = new Scene();
    const camera = new OrthographicCamera(0, 1, 1, 0, .1, 200);
    camera.position.z = 100;
    // Rasterize at the SVG's intrinsic size so WebGL and the still image use the full artwork.
    const artwork = document.createElement('canvas');
    artwork.width = illustration.naturalWidth;
    artwork.height = illustration.naturalHeight;
    artwork.getContext('2d').drawImage(illustration, 0, 0, artwork.width, artwork.height);
    const texture = new CanvasTexture(artwork);
    texture.colorSpace = SRGBColorSpace;
    const ship = new Mesh(
        new PlaneGeometry(1, 1),
        new MeshBasicMaterial({ map: texture, transparent: true, side: DoubleSide }),
    );
    scene.add(ship);

    let viewportHeight, routeLeft, routeWidth, west, east, shipWidth, shipHeight;
    let elapsed = 0;
    let lastDraw, frame;
    let inView = false;
    let finished = false;

    function resize() {
        const viewport = harbor.getBoundingClientRect();
        const channel = route.ownerSVGElement.getBoundingClientRect();
        const shipSize = illustration.getBoundingClientRect();
        viewportHeight = viewport.height;
        routeLeft = channel.left - viewport.left;
        routeWidth = channel.width;
        shipWidth = shipSize.width;
        shipHeight = shipSize.height;
        const clearance = shipWidth / 2 + 3;
        west = westPier.getBoundingClientRect().right - viewport.left + clearance;
        east = Math.max(west, eastPier.getBoundingClientRect().left - viewport.left - clearance);

        camera.right = viewport.width;
        camera.top = viewportHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(viewport.width, viewportHeight, false);
        if (!canvas.hidden) draw();
    }

    const sizeObserver = new ResizeObserver(resize);
    const visibilityObserver = new IntersectionObserver(entries => {
        inView = entries[0]?.isIntersecting ?? false;
        updatePlayback();
    });

    function stop() {
        if (finished) return;
        finished = true;
        cancelAnimationFrame(frame);
        canvas.hidden = true;
        delete harbor.dataset.cargoPlaying;
        sizeObserver.disconnect();
        visibilityObserver.disconnect();
        motion.removeEventListener('change', stop);
        document.removeEventListener('visibilitychange', updatePlayback);
        window.removeEventListener('pagehide', stop);
        canvas.removeEventListener('webglcontextlost', stop);
        texture.dispose();
        ship.geometry.dispose();
        ship.material.dispose();
        renderer.dispose();
    }

    function draw() {
        const progress = elapsed < returnTime
            ? ease(Math.min(elapsed / travelTime, 1))
            : 1 - ease(Math.min((elapsed - returnTime) / travelTime, 1));
        const direction = elapsed < travelTime + dockTime / 2 ? 1 : -1;
        const x = MathUtils.lerp(west, east, progress);
        const position = MathUtils.clamp((x - routeLeft) / routeWidth, 0, 1);
        const point = route.getPointAtLength(routeLength * position);
        ship.scale.set(direction * shipWidth, shipHeight, 1);
        ship.position.set(x, viewportHeight * (1 - point.y / viewBox.height) + shipHeight / 2, 0);
        renderer.render(scene, camera);
    }

    function updatePlayback() {
        cancelAnimationFrame(frame);
        lastDraw = undefined;
        if (!finished && inView && !document.hidden) frame = requestAnimationFrame(tick);
    }

    function tick(now) {
        if (lastDraw === undefined || now - lastDraw >= 1000 / 30) {
            elapsed += lastDraw === undefined ? 0 : now - lastDraw;
            if (elapsed >= duration) {
                harbor.dataset.cargoReturned = '';
                stop();
                return;
            }
            draw();
            lastDraw = now;
            canvas.hidden = false;
            harbor.dataset.cargoPlaying = '';
        }
        frame = requestAnimationFrame(tick);
    }

    resize();
    sizeObserver.observe(harbor);
    visibilityObserver.observe(harbor);
    motion.addEventListener('change', stop, { once: true });
    document.addEventListener('visibilitychange', updatePlayback);
    window.addEventListener('pagehide', stop, { once: true });
    canvas.addEventListener('webglcontextlost', stop, { once: true });
}
