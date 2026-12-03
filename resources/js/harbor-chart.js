import { DoubleSide, Mesh, MeshBasicMaterial, OrthographicCamera, Scene, Shape, ShapeGeometry, WebGLRenderer } from 'three';

const markerPosition = { vouchers: 26, years: 72 };

export function animateHarborMarker(chart, previous, current, context) {
    const canvas = chart.querySelector('canvas');
    const width = 116;
    const height = 40;
    const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);

    const camera = new OrthographicCamera(0, width, height, 0, 0.1, 10);
    camera.position.z = 1;
    const point = new Shape();
    point.moveTo(0, 6);
    point.lineTo(17, 0);
    point.lineTo(0, -6);
    point.lineTo(3, 0);
    point.closePath();
    const marker = new Mesh(new ShapeGeometry(point), new MeshBasicMaterial({ color: 0x466775, side: DoubleSide }));
    const scene = new Scene();
    scene.add(marker);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const start = markerPosition[previous];
    const finish = markerPosition[current];
    let frame;
    let firstFrame;

    function settle() {
        cancelAnimationFrame(frame);
        canvas.hidden = true;
        delete chart.dataset.harborAnimating;
        marker.geometry.dispose();
        marker.material.dispose();
        renderer.dispose();
        motion.removeEventListener('change', settle);
        window.removeEventListener('pagehide', settle);
    }

    function render() {
        const progress = firstFrame === undefined ? 0 : Math.min((performance.now() - firstFrame) / 220, 1);
        if (progress === 1) {
            settle();
            return;
        }
        marker.position.set(start + (finish - start) * (1 - (1 - progress) ** 3), height - 27, 0);
        renderer.render(scene, camera);
        if (canvas.hidden) {
            canvas.hidden = false;
            chart.dataset.harborAnimating = '';
            firstFrame = performance.now();
        }
        frame = requestAnimationFrame(render);
    }

    motion.addEventListener('change', settle, { once: true });
    window.addEventListener('pagehide', settle, { once: true });
    frame = requestAnimationFrame(render);
}
