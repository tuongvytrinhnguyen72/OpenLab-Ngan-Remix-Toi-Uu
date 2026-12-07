/**
 * Test hiệu năng phòng trống / chống sập WebGL trên điện thoại.
 * Đợt sửa 07/12/2026 (Tran: vào phòng trống, xoay một chút là điện
 * thoại báo WebGL không phản hồi).
 * Chạy bằng: npx tsx kiem-thu/hieu-nang-phong-trong.test.ts
 * (File này cũng phải sạch khi `npm run lint`.)
 *
 * Nguyên nhân gốc đã tìm được:
 *  1. Governor chất lượng phản ứng quá chậm: chờ đủ 2 giây + 20 khung
 *     hình mới hạ nấc đầu tiên — khung hình điện thoại 100–300 ms thì
 *     máy chạy quá tải 4–6 giây mới được giảm tải, đủ để trình duyệt
 *     ngắt WebGL. Nay đánh giá sau 750 ms / 8 khung hình, khung hình
 *     rất chậm (> 50 ms) thì 500 ms / 4 khung hình.
 *  2. `disposeObject3D` bị chặn bởi cờ `userData.ownsTexture` mà đa số
 *     vật liệu không đặt — CanvasTexture và các khe
 *     emissive/roughness/normal/displacement/env/light không bao giờ
 *     được giải phóng khỏi GPU (JS GC không tự giải phóng bộ nhớ GPU).
 *  3. Hoạt hình trang trí kệ nguyên tử/DNA/hạt nơ-ron ép vẽ lại toàn
 *     cảnh mỗi khung hình kể cả phòng trống; khi governor đã hạ chất
 *     lượng (isDegraded) thì khung nhìn ngừng ép khung hình vì trang
 *     trí. (Phần gating nằm trong khung-nhin-phong-lab-3d.tsx, test ở
 *     đây kiểm chứng tín hiệu isDegraded mà nó dựa vào.)
 */

import * as THREE from 'three';
import { OpenLabAssetLoader } from '../src/phong-lab-3d/bo-nap-tai-san-3d';
import { createQualityGovernor } from '../src/phong-lab-3d/thich-ung-chat-luong';

let failures = 0;
let checks = 0;

function check(name: string, cond: boolean, detail?: string): void {
  checks += 1;
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function feedFrames(
  governor: ReturnType<typeof createQualityGovernor>,
  frameMs: number,
  count: number,
  startMs: number,
): ('down' | 'up' | null)[] {
  const actions: ('down' | 'up' | null)[] = [];
  for (let i = 0; i < count; i++) {
    actions.push(governor.observeFrame(frameMs, startMs + i * frameMs));
  }
  return actions;
}

function testGovernorFastReaction(): void {
  // Khung hình rất chậm 100 ms (10 FPS, kiểu điện thoại quá tải):
  // phải hạ nấc trong vòng ~600 ms đầu, không chờ 2 giây + 20 khung.
  const severe = createQualityGovernor(1.5);
  check(
    'G1. Governor điện thoại bắt đầu ở pixelRatio 1.5, chưa degraded',
    severe.currentPixelRatio() === 1.5 && !severe.isDegraded(),
  );
  const severeActions = feedFrames(severe, 100, 6, 10000);
  check(
    'G2. Khung hình 100 ms: hạ nấc trong 6 khung hình đầu (~600 ms)',
    severeActions.includes('down'),
    `actions=${JSON.stringify(severeActions)}`,
  );
  check(
    'G3. Sau khi hạ nấc: isDegraded() = true (để ngừng hoạt hình trang trí)',
    severe.isDegraded() && severe.currentPixelRatio() < 1.5,
  );

  // Khung hình chậm vừa 30 ms (~33 FPS): hạ nấc trong vòng 1 giây.
  const slow = createQualityGovernor(2);
  const slowActions = feedFrames(slow, 30, 34, 20000);
  check(
    'G4. Khung hình 30 ms: hạ nấc trong ~1 giây đầu',
    slowActions.includes('down'),
    `actions=${JSON.stringify(slowActions)}`,
  );

  // Máy khỏe 10 ms (100 FPS): không hạ, không degraded.
  const fast = createQualityGovernor(2);
  const fastActions = feedFrames(fast, 10, 200, 30000);
  check(
    'G5. Khung hình nhanh: governor đứng yên, không degraded',
    fastActions.every((a) => a === null) &&
      fast.currentPixelRatio() === 2 &&
      !fast.isDegraded(),
  );
}

function trackDispose(obj: { dispose: () => void }): { count: number } {
  const state = { count: 0 };
  const origDispose = obj.dispose.bind(obj);
  obj.dispose = () => {
    state.count += 1;
    origDispose();
  };
  return state;
}

function testDisposeGpu(): void {
  // Vật liệu KHÔNG đặt cờ ownsTexture (đa số vật liệu thủ tục):
  // mọi khe texture vẫn phải được giải phóng.
  const sharedTex = new THREE.Texture();
  const roughTex = new THREE.Texture();
  const dispTex = new THREE.Texture();
  const envTex = new THREE.Texture();
  const lightTex = new THREE.Texture();
  const sharedCount = trackDispose(sharedTex);
  const roughCount = trackDispose(roughTex);
  const dispCount = trackDispose(dispTex);
  const envCount = trackDispose(envTex);
  const lightCount = trackDispose(lightTex);

  const mat = new THREE.MeshStandardMaterial();
  mat.map = sharedTex;
  mat.emissiveMap = sharedTex; // cùng texture ở 2 khe: chỉ dispose 1 lần
  mat.roughnessMap = roughTex;
  mat.displacementMap = dispTex;
  mat.envMap = envTex;
  mat.lightMap = lightTex;
  const matCount = trackDispose(mat);

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  const geoCount = trackDispose(mesh.geometry);
  OpenLabAssetLoader.disposeObject3D(mesh);

  check(
    'D1. Texture dùng chung map+emissiveMap: dispose đúng 1 lần (dedup), không cần cờ ownsTexture',
    sharedCount.count === 1,
    `count=${sharedCount.count}`,
  );
  check(
    'D2. roughnessMap/displacementMap/envMap/lightMap đều được giải phóng',
    roughCount.count === 1 &&
      dispCount.count === 1 &&
      envCount.count === 1 &&
      lightCount.count === 1,
  );
  check(
    'D3. Geometry + material của mesh được dispose',
    geoCount.count === 1 && matCount.count === 1,
  );

  // THREE.Points (tia lửa phản ứng): geometry + material phải được dọn.
  const pointsGeo = new THREE.BufferGeometry();
  pointsGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3),
  );
  const pointsMat = new THREE.PointsMaterial();
  const pointsTex = new THREE.Texture();
  pointsMat.map = pointsTex;
  const pGeoCount = trackDispose(pointsGeo);
  const pMatCount = trackDispose(pointsMat);
  const pTexCount = trackDispose(pointsTex);
  const points = new THREE.Points(pointsGeo, pointsMat);
  OpenLabAssetLoader.disposeObject3D(points);
  check(
    'D4. THREE.Points: geometry, material và texture đều được dispose',
    pGeoCount.count === 1 && pMatCount.count === 1 && pTexCount.count === 1,
  );

  // Sprite (nhãn): material + texture phải được dọn.
  const spriteTex = new THREE.Texture();
  const spriteMat = new THREE.SpriteMaterial({ map: spriteTex });
  const sTexCount = trackDispose(spriteTex);
  const sMatCount = trackDispose(spriteMat);
  const sprite = new THREE.Sprite(spriteMat);
  OpenLabAssetLoader.disposeObject3D(sprite);
  check(
    'D5. Sprite: material và texture được dispose',
    sMatCount.count === 1 && sTexCount.count === 1,
  );
}

testGovernorFastReaction();
testDisposeGpu();

console.log(`\n${checks - failures}/${checks} kiểm tra đạt`);
if (failures > 0) {
  process.exit(1);
}
