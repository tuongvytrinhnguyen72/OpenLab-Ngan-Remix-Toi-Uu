import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AssetDefinition } from '../nghiep-vu/kieu-du-lieu';
import { htmlEquipmentModuleRegistry } from './so-dang-ky-mo-dun-dung-cu';
import { isLaserOrOpticArchetype } from './quang-hoc-laser-3d';
import { isLabSupportToolArchetype } from './dung-cu-ho-tro-phong-lab-3d';
import { isHoachatBottleArchetype } from './hoa-chat/du-lieu';
import { buildProceduralEquipmentGroup } from './mo-hinh-dung-cu-3d';

export interface AssetLoadResult {
  assetId: string;
  assetVersion: string;
  root: THREE.Group;
  sourceMode: 'glb-loaded' | 'procedural-pbr';
  warnings: string[];
}

export interface AssetValidationReport {
  isValid: boolean;
  hasValidAnchor: boolean;
  hasValidScale: boolean;
  namedNodesFound: string[];
  warnings: string[];
}

/**
 * OPENLAB 3D — ASSET LOADER & PROTOTYPE CACHE
 * Đảm bảo mỗi phiên bản tài sản (`assetId@assetVersion`) chỉ được khởi tạo/tải một lần
 * và tạo bản sao độc lập (instance clone) cho từng đối tượng trong cảnh 3D.
 */
export class OpenLabAssetLoader {
  private prototypeCache = new Map<string, AssetLoadResult>();
  private gltfLoader = new GLTFLoader();
  private isSoftwareGl = false;

  setSoftwareGlMode(isSoftwareGl: boolean): void {
    this.isSoftwareGl = isSoftwareGl;
  }

  private getCacheKey(assetId: string, assetVersion: string): string {
    return `${assetId}@${assetVersion}`;
  }

  async loadInstanceMesh(asset: AssetDefinition): Promise<AssetLoadResult> {
    const customHtmlMod = htmlEquipmentModuleRegistry.getModule(asset.assetId);
    if (
      (customHtmlMod && customHtmlMod.buildEquipmentGroup) ||
      asset.geometry.proceduralArchetype === 'bohr-atomic-model' ||
      asset.geometry.proceduralArchetype === 'magnetic-spectrum-bar' ||
      asset.geometry.proceduralArchetype === 'bar-magnet-3d' ||
      asset.geometry.proceduralArchetype === 'compass-needle-stand' ||
      asset.geometry.proceduralArchetype === 'acoustic-fork-rack' ||
      asset.geometry.proceduralArchetype === 'acoustic-resonance-box' ||
      asset.geometry.proceduralArchetype === 'acoustic-rubber-mallet' ||
      asset.geometry.proceduralArchetype === 'acoustic-microphone' ||
      asset.geometry.proceduralArchetype === 'acoustic-mic-stand' ||
      asset.geometry.proceduralArchetype === 'acoustic-oscilloscope' ||
      asset.geometry.proceduralArchetype === 'acoustic-bnc-cable' ||
      asset.geometry.proceduralArchetype === 'friction-wood-block' ||
      asset.geometry.proceduralArchetype === 'rolls-royce-phantom' ||
      asset.geometry.proceduralArchetype === 'roberval-balance' ||
      asset.geometry.proceduralArchetype === 'roberval-weight-box' ||
      asset.geometry.proceduralArchetype === 'roberval-eraser' ||
      asset.geometry.proceduralArchetype === 'roberval-chalk-box' ||
      asset.geometry.proceduralArchetype === 'roberval-wood-block' ||
      asset.geometry.proceduralArchetype === 'roberval-mystery-weight' ||
      asset.geometry.proceduralArchetype === 'digital-timer-mc964' ||
      asset.geometry.proceduralArchetype === 'ac-power-strip-220v' ||
      asset.geometry.proceduralArchetype === 'stopwatch' ||
      asset.geometry.proceduralArchetype === 'optical-beam-lamp' ||
      asset.geometry.proceduralArchetype === 'narrow-wide-beam-kit' ||
      asset.geometry.proceduralArchetype === 'spring-dynamometer-stb-1n' ||
      asset.geometry.proceduralArchetype === 'spring-dynamometer-stb-2-5n' ||
      asset.geometry.proceduralArchetype === 'spring-dynamometer-stb-5n' ||
      asset.geometry.proceduralArchetype === 'spring-dynamometer-stb-stand' ||
      isLaserOrOpticArchetype(asset.geometry.proceduralArchetype) ||
      isLabSupportToolArchetype(asset.geometry.proceduralArchetype) ||
      isHoachatBottleArchetype(asset.geometry.proceduralArchetype) ||
      asset.geometry.proceduralArchetype === 'chemical-lab-spoon' ||
      asset.geometry.proceduralArchetype === 'moment-torque-stand' ||
      asset.geometry.proceduralArchetype === 'moment-hooked-weight-box' ||
      // Bộ xương người: buildSkeletonModel gắn SkeletonRuntime (Group/Map/Set
      // sống + tham chiếu vòng) vào userData — Object3D.clone() JSON hóa
      // userData nên clone sẽ ném "Converting circular structure to JSON"
      // và KHÔNG có nhóm nào được thêm vào scene (xương vô hình, tháo rời
      // không chạy, đồng thời làm đứt vòng đồng bộ khiến các món đặt sau
      // xương cũng không bao giờ được dựng). Dựng mới từng phiên bản.
      asset.geometry.proceduralArchetype === 'skeleton'
    ) {
      // Với dụng cụ tùy chỉnh / AI hoặc hệ quang học có Canvas màn hứng quang phổ & rig động trong userData,
      // khởi tạo trực tiếp từng phiên bản để bảo toàn nguyên vẹn HTMLCanvasElement & THREE.CanvasTexture.
      const freshRoot = buildProceduralEquipmentGroup(asset, this.isSoftwareGl);
      return {
        assetId: asset.assetId,
        assetVersion: asset.assetVersion,
        root: freshRoot,
        sourceMode: 'procedural-pbr',
        warnings: [],
      };
    }

    const key = this.getCacheKey(asset.assetId, asset.assetVersion);
    let cached = this.prototypeCache.get(key);

    if (!cached) {
      const warnings: string[] = [];
      let prototypeGroup: THREE.Group;
      let sourceMode: 'glb-loaded' | 'procedural-pbr' = 'procedural-pbr';

      // Nếu URL bắt đầu bằng http/https hoặc blob: (tệp GLB thực tế), thử tải qua GLTFLoader
      if (
        asset.geometry.modelUri.startsWith('http://') ||
        asset.geometry.modelUri.startsWith('https://') ||
        asset.geometry.modelUri.startsWith('blob:')
      ) {
        try {
          const gltf = await this.gltfLoader.loadAsync(asset.geometry.modelUri);
          prototypeGroup = gltf.scene;
          sourceMode = 'glb-loaded';
        } catch {
          warnings.push(
            `Không thể tải tệp GLB từ "${asset.geometry.modelUri}". Đã chuyển sang mô hình PBR đa thành phần chuẩn hóa.`,
          );
          prototypeGroup = buildProceduralEquipmentGroup(asset, this.isSoftwareGl);
        }
      } else {
        // Trong giai đoạn Prototype, dựng trực tiếp mô hình 3D PBR đa thành phần theo quy ước không gian mét (m)
        prototypeGroup = buildProceduralEquipmentGroup(asset, this.isSoftwareGl);
      }

      cached = {
        assetId: asset.assetId,
        assetVersion: asset.assetVersion,
        root: prototypeGroup,
        sourceMode,
        warnings,
      };
      this.prototypeCache.set(key, cached);
    }

    // Sao chép (clone) độc lập cả Geometry và Material cho từng SceneInstance để khi xóa hoặc cập nhật
    // một thiết bị trên bàn không bao giờ giải phóng nhầm bộ nhớ GPU của nguyên mẫu trong cache.
    const clonedRoot = cached.root.clone(true);
    const clonedMaterialMap = new Map<THREE.Material, THREE.Material>();
    clonedRoot.traverse((child) => {
      if (
        child instanceof THREE.Mesh ||
        child instanceof THREE.LineSegments ||
        child instanceof THREE.Line ||
        child instanceof THREE.Points
      ) {
        if (child.geometry) {
          child.geometry = child.geometry.clone();
        }
        if (Array.isArray(child.material)) {
          child.material = child.material.map((origMat: THREE.Material) => {
            const cachedMat = clonedMaterialMap.get(origMat);
            if (cachedMat) return cachedMat;
            const freshMat = origMat.clone();
            clonedMaterialMap.set(origMat, freshMat);
            return freshMat;
          });
        } else if (child.material) {
          const origMat = child.material as THREE.Material;
          let nextMat = clonedMaterialMap.get(origMat);
          if (!nextMat) {
            nextMat = origMat.clone();
            clonedMaterialMap.set(origMat, nextMat);
          }
          child.material = nextMat;
        }
      }
    });

    return {
      assetId: cached.assetId,
      assetVersion: cached.assetVersion,
      root: clonedRoot,
      sourceMode: cached.sourceMode,
      warnings: [...cached.warnings],
    };
  }

  validateAssetGeometry(asset: AssetDefinition, group: THREE.Object3D): AssetValidationReport {
    const namedNodesFound: string[] = [];
    group.traverse((obj) => {
      if (obj.name) {
        namedNodesFound.push(obj.name);
      }
    });

    const warnings: string[] = [];
    if (asset.geometry.scaleValidation === 'not-verified') {
      warnings.push('Tỷ lệ kích thước chưa được đối chiếu thực nghiệm.');
    }

    return {
      isValid: true,
      hasValidAnchor: asset.geometry.anchor === 'base-center',
      hasValidScale: asset.geometry.upAxis === 'Y',
      namedNodesFound,
      warnings,
    };
  }

  /**
   * Các khe texture trên vật liệu Three.js. GPU chỉ giải phóng texture
   * khi gọi dispose() tường minh — JS GC KHÔNG tự giải phóng bộ nhớ GPU.
   * Trước đây dispose bị chặn bởi cờ `userData.ownsTexture` mà đa số vật
   * liệu thủ tục không đặt, nên CanvasTexture (nhãn, mặt đồng hồ, gỗ,
   * màn LED) và các khe emissive/roughness/normal không bao giờ được
   * giải phóng: dùng càng lâu bộ nhớ GPU càng phình, trên điện thoại
   * góp phần làm trình duyệt ngắt WebGL. Nay dọn mọi khe, không chờ cờ.
   *
   * An toàn khi texture còn được nguyên mẫu trong cache (hoặc món khác)
   * dùng chung: Three.js tự tải lại (re-upload) texture đã dispose ở
   * khung hình sau — chỉ tốn một lần tải lại, không hỏng hình.
   */
  private static readonly TEXTURE_SLOTS = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'alphaMap',
    'bumpMap',
    'displacementMap',
    'envMap',
    'lightMap',
  ] as const;

  private static disposeMaterialWithTextures(mat: THREE.Material): void {
    const seen = new Set<THREE.Texture>();
    for (const slot of OpenLabAssetLoader.TEXTURE_SLOTS) {
      const tex = (mat as unknown as Record<string, unknown>)[slot];
      if (tex instanceof THREE.Texture && !seen.has(tex)) {
        seen.add(tex);
        tex.dispose();
      }
    }
    mat.dispose();
  }

  static disposeObject3D(
    object: THREE.Object3D,
    // Tham số cũ giữ để tương thích các chỗ gọi hiện có; nay luôn dọn
    // mọi texture nên giá trị này không còn tác dụng.
    _disposeAllTextures = false,
  ): void {
    void _disposeAllTextures;
    object.traverse((child) => {
      if (
        child instanceof THREE.Mesh ||
        child instanceof THREE.LineSegments ||
        child instanceof THREE.Line ||
        // Tia lửa phản ứng là THREE.Points — phải dọn như Mesh, nếu
        // không mỗi lần dọn món khỏi bàn là rò một BufferGeometry +
        // PointsMaterial.
        child instanceof THREE.Points
      ) {
        if (child.geometry) {
          child.geometry.dispose();
        }
        const mats = Array.isArray(child.material)
          ? child.material
          : [child.material];
        for (const m of mats) {
          if (m) OpenLabAssetLoader.disposeMaterialWithTextures(m);
        }
      } else if (child instanceof THREE.Sprite) {
        const smat = child.material;
        if (smat) {
          OpenLabAssetLoader.disposeMaterialWithTextures(smat);
        }
      }
    });
  }

  invalidateAssetCache(assetId: string): void {
    for (const [key, entry] of this.prototypeCache.entries()) {
      if (entry.assetId === assetId || key.startsWith(`${assetId}@`)) {
        OpenLabAssetLoader.disposeObject3D(entry.root);
        this.prototypeCache.delete(key);
      }
    }
  }

  clearAllCache(): void {
    this.disposeAll();
  }

  disposeAll(): void {
    for (const entry of this.prototypeCache.values()) {
      OpenLabAssetLoader.disposeObject3D(entry.root);
    }
    this.prototypeCache.clear();
  }
}

export const openLabAssetLoader = new OpenLabAssetLoader();
